/**
 * @file Keeps a default `Dotfiles` space open in `herdr-app` for this machine
 * and each connected dotfiles host (`desktop`, `laptop`, `station`), creating
 * one on startup and relaunching it whenever a host's last space closes.
 */

import {
  Clock,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Schedule,
  Stream,
} from "effect";
import { hcList, herdrAppDo, herdrAppList } from "../lib/hc.js";
import { HOME_DIR } from "../lib/paths.js";
import { CommandExecutor } from "../services/CommandExecutor.js";

const DOTFILES_MACHINES = new Set(["desktop", "laptop", "station"]);

const ENSURE_COOLDOWN_MS = 5_000;

const resolveDotfilesFolder = Effect.fn("Daemon.HerdrDefaultSpaces.folder")(
  function* (machine: string, cache: Map<string, string>) {
    if (machine === "") return `${HOME_DIR}/.config/dotfiles`;

    const cached = cache.get(machine);

    if (cached) return cached;

    const executor = yield* CommandExecutor;

    const resolved = (yield* executor
      .run("hc", [
        "exec",
        "--on",
        machine,
        "--",
        "sh",
        "-c",
        'printf %s "$HOME/.config/dotfiles"',
      ])
      .pipe(
        Effect.timeout("5 seconds"),
        Effect.orElseSucceed(() => ""),
      )).trim();

    if (!resolved.startsWith("/")) return undefined;

    cache.set(machine, resolved);

    return resolved;
  },
);

/**
 * Ensure this machine and every connected dotfiles machine (`desktop`,
 * `laptop`, `station`) has at least one space in the open `herdr-app` window,
 * opening a `Dotfiles` space (`$HOME/.config/dotfiles`) when one has none.
 */
export const ensureDefaultHerdrSpaces = (
  lastAttempt: Map<string, number>,
  folders: Map<string, string>,
) =>
  Effect.gen(function* () {
    if (Bun.which("herdr-app") === null || Bun.which("hc") === null) return;

    const app = yield* herdrAppList("2 seconds").pipe(Effect.option);

    if (Option.isNone(app)) return;

    const core = yield* hcList("2 seconds").pipe(Effect.option);

    const targets = new Set<string>([""]);

    if (Option.isSome(core)) {
      for (const machine of core.value.machines ?? []) {
        if (
          machine.state === "connected" &&
          DOTFILES_MACHINES.has(machine.name)
        )
          targets.add(machine.name);
      }
    }

    const now = yield* Clock.currentTimeMillis;

    for (const key of targets) {
      const hasSpace = app.value.spaces.some(
        (space) => (space.machine ?? "") === key,
      );

      if (hasSpace) {
        lastAttempt.delete(key);
        continue;
      }

      const previous = lastAttempt.get(key) ?? 0;

      if (now - previous < ENSURE_COOLDOWN_MS) continue;

      const folder = yield* resolveDotfilesFolder(key, folders);

      if (!folder) continue;

      lastAttempt.set(key, now);

      yield* herdrAppDo("space.new", {
        name: "Dotfiles",
        folder,
        machine: key,
        focus: key === "",
      }).pipe(Effect.ignore);
    }
  }).pipe(Effect.withSpan("Daemon.HerdrDefaultSpaces.ensure"));

/** Background daemon layer that watches `hc events` and keeps default `Dotfiles` spaces open. */
export const HerdrDefaultSpaces = Layer.effectDiscard(
  Effect.gen(function* () {
    if (Bun.which("herdr-app") === null || Bun.which("hc") === null) return;

    const executor = yield* CommandExecutor;
    const lastAttempt = new Map<string, number>();
    const folders = new Map<string, string>();
    const pending = yield* Queue.sliding<void>(1);
    const trigger = Queue.offer(pending, undefined).pipe(Effect.asVoid);

    const events = executor.stream("hc", ["events"]).pipe(
      Stream.runForEach(() => trigger),
      Effect.retry(
        Schedule.exponential("1 second").pipe(
          Schedule.modifyDelay(({ duration }) =>
            Effect.succeed(Duration.min(duration, Duration.seconds(30))),
          ),
        ),
      ),
    );

    const worker = Stream.fromQueue(pending).pipe(
      Stream.debounce("300 millis"),
      Stream.runForEach(() =>
        ensureDefaultHerdrSpaces(lastAttempt, folders).pipe(Effect.ignore),
      ),
    );

    const periodic = trigger.pipe(Effect.repeat(Schedule.spaced("10 seconds")));

    yield* Effect.forkScoped(events);
    yield* Effect.forkScoped(worker);
    yield* Effect.forkScoped(periodic);
    yield* trigger;
  }),
);

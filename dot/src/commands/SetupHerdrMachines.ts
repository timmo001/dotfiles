import { hostname } from "node:os";
import { join } from "node:path";
import { Data, Effect, FileSystem, Option, Predicate, Schema } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { OutputLog } from "../services/OutputLog.js";
import { writeFileAtomic } from "../lib/atomicWrite.js";
import { CONFIG_DIR, displayPath } from "../lib/paths.js";
import { plural } from "../lib/runSummary.js";
import { SSH_DIR, syncSshAuthorizedKeys } from "../lib/sshAuthorizedKeys.js";
import { notable, skip, warn } from "../lib/updateSummary.js";
import type { RecapEntry } from "../lib/updateSummary.js";

/** The saved SSH machines every device should have, stowed from the private overlay. */
export const HERDR_MACHINES_CONFIG_PATH = join(
  CONFIG_DIR,
  "dot",
  "herdr-machines.yml",
);

/** Profile IDs kept in the private machine list. */
const ProfileId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/));

const ConfiguredMachine = Schema.Struct({
  id: ProfileId,
  label: Schema.String,
  target: Schema.String,
  session: Schema.optionalKey(Schema.String),
  /** Legacy field retained in YAML compatibility. */
  enabled: Schema.optionalKey(Schema.Boolean),
  /** The machine's own hostname, where it isn't saved so a device never lists itself. */
  host: Schema.optionalKey(Schema.String),
});

const HerdrMachinesConfig = Schema.Struct({
  machines: Schema.Array(ConfiguredMachine),
});

interface HerdrMachinesConfig extends Schema.Schema.Type<
  typeof HerdrMachinesConfig
> {}

const HcMachineList = Schema.fromJsonString(
  Schema.Struct({
    machines: Schema.Array(
      Schema.Struct({ name: Schema.String, target: Schema.String }),
    ),
  }),
);

const HcFailure = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.Struct({ kind: Schema.String, message: Schema.String }),
  }),
);

/** Failure to read the machine list or sync `hc` machines. */
class SetupHerdrMachinesError extends Schema.TaggedError<SetupHerdrMachinesError>()(
  "SetupHerdrMachinesError",
  { message: Schema.String },
) {}

const failWith = (path: string) =>
  Effect.mapError(
    (cause: { readonly message: string }) =>
      new SetupHerdrMachinesError({
        message: `read ${displayPath(path)}: ${cause.message}`,
      }),
  );

/** The private machine list, or null when this device has none. */
const readMachineList = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  if (!(yield* fs.exists(HERDR_MACHINES_CONFIG_PATH))) return null;

  const config: HerdrMachinesConfig = yield* fs
    .readFileString(HERDR_MACHINES_CONFIG_PATH)
    .pipe(
      Effect.flatMap((text) => Effect.try(() => Bun.YAML.parse(text))),
      Effect.flatMap(Schema.decodeUnknownEffect(HerdrMachinesConfig)),
      failWith(HERDR_MACHINES_CONFIG_PATH),
    );

  return config;
});

/** hc's machine names: 1-32 of a-z, 0-9, -, _ and . ("[HA] SSH" is ha-ssh). */
const hcName = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);

/**
 * How hc reaches a listed target. hc's install can't take a port on the
 * target, so an ssh:// URL with one goes through --via, the form hc lists.
 */
const hcTarget = (
  target: string,
): readonly [string] | readonly ["--via", string] => {
  const url = /^ssh:\/\/(?:([^@/]+)@)?([^:/]+)(?::(\d+))?\/?$/.exec(target);

  if (url === null) return [target];

  const [, user, host, port] = url;
  const destination = user ? `${user}@${host}` : `${host}`;

  return port ? ["--via", `ssh -p ${port} ${destination}`] : [destination];
};

const OFFLINE_PATTERN =
  /Could not resolve hostname|timed out|No route to host|Connection refused/;

type HcAdd = "added" | "offline" | "failed";

type HcOutcome = Data.TaggedEnum<{
  Skipped: { readonly reason: string };
  Synced: {
    readonly added: readonly string[];
    readonly offline: readonly string[];
    readonly failed: readonly string[];
  };
}>;

const HcOutcome = Data.taggedEnum<HcOutcome>();

/**
 * Add the listed machines hc doesn't have yet, by name or target, installing
 * hc on them where it's missing or too old. A machine that can't be reached
 * now, such as a sleeping laptop, is tried again next time.
 */
const applyHcMachines = Effect.gen(function* () {
  if (Bun.which("hc") === null) return HcOutcome.Skipped({ reason: "no hc" });

  const config = yield* readMachineList;

  if (config === null) return HcOutcome.Skipped({ reason: "no list" });

  const executor = yield* CommandExecutor;

  const known = yield* executor.run("hc", ["machine", "ls", "--json"]).pipe(
    Effect.flatMap(Schema.decodeEffect(HcMachineList)),
    Effect.mapError(
      (cause) =>
        new SetupHerdrMachinesError({
          message: `hc machine ls: ${Predicate.isTagged(cause, "CommandError") ? cause.stderr : cause.message}`,
        }),
    ),
  );

  const localHost = hostname();

  const pending = config.machines
    .filter((machine) => machine.host !== localHost)
    .map((machine) => ({
      name: hcName(machine.label),
      reach: hcTarget(machine.target),
      session: machine.session,
    }))
    .filter(
      ({ name, reach }) =>
        !known.machines.some(
          (entry) => entry.name === name || entry.target === reach.at(-1),
        ),
    );

  const results = yield* Effect.forEach(pending, ({ name, reach, session }) =>
    executor
      .run("hc", [
        "machine",
        "add",
        ...reach,
        "--name",
        name,
        ...(session === undefined ? [] : ["--session", session]),
        "--install",
        "--json",
      ])
      .pipe(
        Effect.as<HcAdd>("added"),
        Effect.timeoutOrElse({
          duration: "2 minutes",
          orElse: () => Effect.succeed<HcAdd>("offline"),
        }),
        Effect.catchTag("CommandError", (error) =>
          Effect.succeed(
            Option.match(Schema.decodeOption(HcFailure)(error.stderr), {
              onNone: (): HcAdd => "failed",
              onSome: ({ error: failure }): HcAdd =>
                failure.kind === "unreachable" ||
                OFFLINE_PATTERN.test(failure.message)
                  ? "offline"
                  : "failed",
            }),
          ),
        ),
        Effect.map((result) => ({ name, result })),
      ),
  );

  const named = (result: HcAdd) =>
    results.filter((entry) => entry.result === result).map(({ name }) => name);

  return HcOutcome.Synced({
    added: named("added"),
    offline: named("offline"),
    failed: named("failed"),
  });
}).pipe(Effect.withSpan("SetupHerdrMachines.applyHc"));

const hcMessages = ({
  added,
  offline,
  failed,
}: {
  readonly added: readonly string[];
  readonly offline: readonly string[];
  readonly failed: readonly string[];
}) => ({
  added:
    added.length > 0
      ? `Added ${plural(added.length, "hc machine")}: ${added.join(", ")}`
      : null,
  offline:
    offline.length > 0
      ? `Not reachable now, tried again next time: ${offline.join(", ")}`
      : null,
  failed:
    failed.length > 0
      ? `hc couldn't add ${failed.join(", ")}; run hc machine add for the reason`
      : null,
});

/** Log the hc outcome; `quiet` leaves out what needs no attention, for dot update. */
const reportHcMachines = (outcome: HcOutcome, quiet: boolean) =>
  Effect.gen(function* () {
    const log = yield* OutputLog;

    return yield* HcOutcome.$match(outcome, {
      Skipped: ({ reason }) =>
        Effect.gen(function* () {
          if (!quiet) yield* log.info(`hc machines skipped (${reason})`);

          return skip(`hc machines skipped (${reason})`);
        }),
      Synced: (counts) =>
        Effect.gen(function* () {
          const messages = hcMessages(counts);

          if (messages.added === null && messages.failed === null) {
            if (!quiet) {
              yield* log.info("hc already has every machine it can reach");

              if (messages.offline !== null) yield* log.info(messages.offline);
            }

            return skip("hc machines already up to date");
          }

          if (quiet) yield* log.section("hc Machines");

          if (messages.added !== null) yield* log.success(messages.added);

          if (messages.offline !== null) yield* log.info(messages.offline);

          if (messages.failed !== null) {
            yield* log.warn(messages.failed);

            return warn("hc machines not all added");
          }

          return notable(messages.added ?? "hc machines added");
        }),
    });
  });

/** `host` and `port` from a saved target: `user@host` or `ssh://user@host:port`. */
export const targetHostPort = (
  target: string,
): { readonly host: string; readonly port: number } | null => {
  const url = /^ssh:\/\/(?:[^@/]+@)?([^:/]+)(?::(\d+))?\/?$/.exec(target);

  if (url?.[1] !== undefined)
    return { host: url[1], port: url[2] === undefined ? 22 : Number(url[2]) };

  const plain = /^(?:[^@/\s]+@)?([^:/\s]+)$/.exec(target);

  return plain?.[1] === undefined ? null : { host: plain[1], port: 22 };
};

/**
 * Add the host keys of the listed machines to `~/.ssh/known_hosts` when
 * missing, so the first connection needs no prompt. A machine that can't be
 * reached now, such as a sleeping laptop, is skipped quietly and tried again
 * next time.
 */
export const syncHerdrKnownHosts = Effect.gen(function* () {
  const config = yield* readMachineList;

  if (config === null) return skip("Host keys skipped (no list)");

  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const knownHostsPath = join(SSH_DIR, "known_hosts");
  const localHost = hostname();

  const endpoints = config.machines
    .filter((machine) => machine.host !== localHost)
    .flatMap((machine) => targetHostPort(machine.target) ?? []);

  const scanned = yield* Effect.forEach(
    endpoints.filter(
      ({ host, port }, index) =>
        endpoints.findIndex(
          (other) => other.host === host && other.port === port,
        ) === index,
    ),
    ({ host, port }) =>
      Effect.gen(function* () {
        const known =
          (yield* executor.exitCode("ssh-keygen", [
            "-F",
            port === 22 ? host : `[${host}]:${port}`,
          ])) === 0;

        if (known) return [];

        const output = yield* executor
          .run("ssh-keyscan", [
            "-T",
            "3",
            ...(port === 22 ? [] : ["-p", String(port)]),
            host,
          ])
          .pipe(Effect.orElseSucceed(() => ""));

        return output
          .split("\n")
          .filter((line) => line.trim() !== "" && !line.startsWith("#"));
      }),
  );

  const lines = scanned.flat();

  if (lines.length === 0) return skip("Host keys already up to date");

  const existing = (yield* fs.exists(knownHostsPath))
    ? yield* fs.readFileString(knownHostsPath)
    : "";

  const separator = existing === "" || existing.endsWith("\n") ? "" : "\n";

  yield* fs.makeDirectory(SSH_DIR, { recursive: true, mode: 0o700 });
  yield* Effect.try(() =>
    writeFileAtomic(
      knownHostsPath,
      `${existing}${separator}${lines.join("\n")}\n`,
      { mode: 0o600 },
    ),
  );

  return notable(`Added ${plural(lines.length, "host key")} to known_hosts`);
}).pipe(
  Effect.catch((error) =>
    Effect.succeed<RecapEntry>(warn(`Host keys not synced: ${error.message}`)),
  ),
  Effect.withSpan("SetupHerdrMachines.syncKnownHosts"),
);

/** `dot setup herdr machines`, which syncs SSH keys and `hc` machines. */
export const setupHerdrMachines = Effect.gen(function* () {
  const log = yield* OutputLog;

  yield* log.section("SSH Access");

  for (const recap of [
    yield* syncSshAuthorizedKeys,
    yield* syncHerdrKnownHosts,
  ])
    yield* log.info(recap.message);

  yield* log.section("hc Machines");
  yield* reportHcMachines(yield* applyHcMachines, false);
}).pipe(Effect.withSpan("SetupHerdrMachines"));

/**
 * The `dot update` step for the Herdr app's core: it only shows up when it
 * adds machines or one fails, and a failure becomes a warning.
 */
export const syncHcMachines = applyHcMachines.pipe(
  Effect.flatMap((outcome) => reportHcMachines(outcome, true)),
  Effect.catch((error) =>
    Effect.gen(function* () {
      const log = yield* OutputLog;

      yield* log.section("hc Machines");
      yield* log.warn(`hc machines not added: ${error.message}`);

      return warn("hc machines not added");
    }),
  ),
  Effect.withSpan("SetupHerdrMachines.syncHc"),
);

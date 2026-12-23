import { Effect, FileSystem, Layer } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { createConnection } from "node:net";
import { basename, join } from "node:path";
import { ENV, envString, setEnv } from "./env.js";

/** Commands that talk to Hyprland or its Wayland display. */
const HYPRLAND_COMMAND =
  /^(?:hyprctl|grim|popup-loading|xdg-open|uwsm(?:-app)?|omarchy(?:-shell|-menu-.+|-launch-.+)?)$/;

/** Whether an instance is still listening, as its files outlive a crash. */
const isListening = (runtimeDir: string, signature: string) =>
  Effect.callback<boolean>((resume) => {
    const socket = createConnection(
      join(runtimeDir, "hypr", signature, ".socket2.sock"),
    );

    socket.once("connect", () => {
      socket.destroy();
      resume(Effect.succeed(true));
    });
    socket.once("error", () => resume(Effect.succeed(false)));

    return Effect.sync(() => socket.destroy());
  });

let lookedUpDisplay: string | undefined;

/** Whether WAYLAND_DISPLAY was looked up here rather than given to dot. */
export const displayLookedUp = () =>
  lookedUpDisplay !== undefined &&
  envString(ENV.WAYLAND_DISPLAY) === lookedUpDisplay;

/**
 * Take Hyprland's variables from the systemd user manager when this process has
 * none or a dead instance's. OpenCode's login unit starts before uwsm exports
 * them, and a process that outlives a Hyprland crash keeps the old signature.
 * OMARCHY_PATH, which omarchy-shell won't run without, comes the same way when
 * unset.
 */
export const useLiveHyprland = Effect.gen(function* () {
  const runtimeDir = envString(ENV.XDG_RUNTIME_DIR);

  if (!runtimeDir) return;

  const fs = yield* FileSystem.FileSystem;

  // No Hyprland on this machine, so there is nothing to ask systemd for
  if (
    !(yield* fs
      .exists(join(runtimeDir, "hypr"))
      .pipe(Effect.orElseSucceed(() => false)))
  )
    return;

  const signature = envString(ENV.HYPRLAND_INSTANCE_SIGNATURE);
  const live = !!signature && (yield* isListening(runtimeDir, signature));

  if (live && envString(ENV.OMARCHY_PATH)) return;

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const manager = new Map(
    (yield* spawner
      .lines(ChildProcess.make("systemctl", ["--user", "show-environment"]))
      .pipe(Effect.orElseSucceed((): string[] => []))).map((line) => {
      const [name, ...value] = line.split("=");

      return [name, value.join("=")];
    }),
  );

  const omarchyPath = manager.get(ENV.OMARCHY_PATH);

  if (omarchyPath && !envString(ENV.OMARCHY_PATH))
    setEnv(ENV.OMARCHY_PATH, omarchyPath);

  if (live) return;

  const next = manager.get(ENV.HYPRLAND_INSTANCE_SIGNATURE);

  if (!next || !(yield* isListening(runtimeDir, next))) return;

  setEnv(ENV.HYPRLAND_INSTANCE_SIGNATURE, next);

  const display = manager.get(ENV.WAYLAND_DISPLAY);
  const current = envString(ENV.WAYLAND_DISPLAY);

  // A replaced signature takes its display with it
  if (display && (signature || !current)) {
    setEnv(ENV.WAYLAND_DISPLAY, display);

    if (!current) lookedUpDisplay = display;
  }
});

/**
 * Runs {@link useLiveHyprland} before any command that needs Hyprland, however
 * it is spawned, and leaves every other command alone.
 */
export const hyprlandSpawnerLayer = Layer.effect(
  ChildProcessSpawner.ChildProcessSpawner,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fs = yield* FileSystem.FileSystem;

    return ChildProcessSpawner.make((command) =>
      ChildProcess.isStandardCommand(command) &&
      HYPRLAND_COMMAND.test(basename(command.command))
        ? useLiveHyprland.pipe(
            Effect.provideService(
              ChildProcessSpawner.ChildProcessSpawner,
              spawner,
            ),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.andThen(spawner.spawn(command)),
          )
        : spawner.spawn(command),
    );
  }),
);

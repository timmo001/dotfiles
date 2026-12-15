import { Effect, FileSystem } from "effect";
import { basename, join } from "path";
import { acquireFileLock } from "./fileLock.js";
import { STATE_DIR } from "./paths.js";

/** Shared workspace mutation lock path. */
export const WORKSPACE_MUTATION_LOCK_PATH = join(
  STATE_DIR,
  "dot",
  "workspace-mutation.lock",
);

/**
 * Whether `args` is a `dot workspace` command, from `/proc/<pid>/cmdline`.
 *
 * Setup and relayout are `dot workspace setup` and `dot workspace relayout`.
 * The subcommand is the word `workspace`, followed by the action. A
 * `workspace-` prefix never appears in the command line, so matching that
 * leaves a menu stuck on a restarted shell holding the lock.
 */
export function isWorkspaceMutationHolder(args: readonly string[]): boolean {
  const [command = "", ...rest] = args;

  if (basename(command) !== "dot") return false;

  const words = rest.filter((arg) => !arg.startsWith("-"));

  return words[0] === "workspace" && words[1] !== undefined;
}

/**
 * Hold the shared lock for commands that mutate Hyprland workspaces until the
 * surrounding scope closes, failing with `failure` when another command holds
 * it.
 *
 * The lock is a kernel `flock` (see {@link acquireFileLock}), so it goes away
 * with its holder and a crash never leaves it stale. Once held, the file holds
 * the holder's PID so `dot reload` can stop a stuck holder. Never remove the
 * file: a new one is a different lock.
 */
export const acquireWorkspaceMutationLock = Effect.fn(
  "workspaceMutationLock.acquire",
)(function* <E>(
  failure: (message: string) => E,
  path = WORKSPACE_MUTATION_LOCK_PATH,
) {
  const fs = yield* FileSystem.FileSystem;

  yield* acquireFileLock(path).pipe(
    Effect.mapError((error) =>
      failure(
        error.reason === "busy"
          ? "Another workspace mutation is already running"
          : `Could not acquire workspace mutation lock: ${error.message}`,
      ),
    ),
  );

  yield* fs
    .writeFileString(path, String(process.pid))
    .pipe(
      Effect.mapError((error) =>
        failure(
          `Could not record the workspace mutation lock holder: ${error.message}`,
        ),
      ),
    );
});

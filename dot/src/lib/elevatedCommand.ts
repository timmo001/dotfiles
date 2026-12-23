import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { ENV, envString } from "./env.js";
import { displayLookedUp, useLiveHyprland } from "./hyprlandEnv.js";

let sudoKeepAliveActive = false;

let unattendedElevation = false;

/**
 * Make every later elevated command run as `sudo -n`, so a stage with no
 * terminal fails fast instead of opening a polkit prompt or asking for a
 * password. The stage checks `sudo -n true` first.
 */
export function requireUnattendedElevation(): void {
  unattendedElevation = true;
}

function isRoot(): boolean {
  return process.getuid?.() === 0;
}

/**
 * Whether dot was started in a graphical session that can drive a polkit
 * prompt. A display an earlier command looked up doesn't count, as its screen
 * may not be the one in front of the user, such as over ssh.
 */
function hasGraphicalSession(): boolean {
  return (
    (!!envString(ENV.WAYLAND_DISPLAY) && !displayLookedUp()) ||
    !!envString(ENV.DISPLAY)
  );
}

/** Escalation binary chosen for a privileged, non-root command. */
export type ElevationBinary = "pkexec" | "sudo";

/** Inputs that determine which escalation binary to use. */
export interface ElevationInputs {
  /** Whether `pkexec` is available on PATH. */
  readonly hasPkexec: boolean;
  /** Whether `sudo` is available on PATH. */
  readonly hasSudo: boolean;
  /** Whether a graphical session can drive a polkit prompt. */
  readonly hasGraphicalSession: boolean;
  /** Whether this process has established a sudo credential cache. */
  readonly preferSudo?: boolean;
}

/**
 * Choose the escalation binary for a privileged command.
 *
 * Prefers `pkexec` when it is installed and a graphical session can drive its
 * polkit prompt, which is the case that works headlessly under an agent with no
 * controlling tty. Falls back to `sudo` for tty-only hosts (including a headless
 * box that has `pkexec` installed but no polkit agent), and uses `pkexec` as a
 * last resort when `sudo` is absent.
 */
export function chooseElevationBinary(
  inputs: ElevationInputs,
): ElevationBinary {
  if (inputs.preferSudo && inputs.hasSudo) return "sudo";

  if (inputs.hasPkexec && inputs.hasGraphicalSession) return "pkexec";

  if (inputs.hasSudo) return "sudo";

  return "pkexec";
}

/** Prompt once for sudo and keep the credential alive for the scoped effect. */
export function withSudoKeepAlive<E, R>(
  effect: Effect.Effect<void, E, R>,
): Effect.Effect<
  void,
  E,
  R | CommandExecutor | ChildProcessSpawner.ChildProcessSpawner
> {
  if (isRoot()) return effect;

  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    if ((yield* executor.exitCode("which", ["sudo"])) !== 0)
      return yield* effect;

    const exitCode = yield* executor.inherit("sudo", ["-v"]);

    if (exitCode !== 0) return yield* effect;

    return yield* Effect.scoped(
      Effect.gen(function* () {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            sudoKeepAliveActive = true;
          }),
          () =>
            Effect.sync(() => {
              sudoKeepAliveActive = false;
            }),
        );

        yield* spawner
          .spawn(
            ChildProcess.make(
              "sh",
              ["-c", "while true; do sudo -n true; sleep 60; done"],
              { stdin: "ignore", stdout: "ignore", stderr: "ignore" },
            ),
          )
          .pipe(Effect.orDie);

        return yield* effect;
      }),
    );
  });
}

/** Resolve a command through pkexec/sudo when the current process is not root. */
export function elevatedCommand(
  command: string,
  args: readonly string[],
): Effect.Effect<readonly [string, readonly string[]], never, CommandExecutor> {
  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    if (isRoot()) return [command, args] as const;

    if (unattendedElevation) return ["sudo", ["-n", command, ...args]] as const;

    const hasPkexec = (yield* executor.exitCode("which", ["pkexec"])) === 0;
    const hasSudo = (yield* executor.exitCode("which", ["sudo"])) === 0;

    let graphical = hasGraphicalSession();

    // Look for a desktop only when sudo couldn't prompt: a terminal keeps its
    // sudo, and passwordless sudo never raises a polkit prompt on screen
    if (
      hasPkexec &&
      hasSudo &&
      !sudoKeepAliveActive &&
      !graphical &&
      !process.stdin.isTTY &&
      (yield* executor.exitCode("sudo", ["-n", "true"])) !== 0
    ) {
      // Provided here so no caller has to carry the platform services
      yield* useLiveHyprland.pipe(Effect.provide(NodeServices.layer));
      graphical = !!envString(ENV.WAYLAND_DISPLAY);
    }

    const binary = chooseElevationBinary({
      hasPkexec,
      hasSudo,
      hasGraphicalSession: graphical,
      preferSudo: sudoKeepAliveActive,
    });

    return [binary, [command, ...args]] as const;
  });
}

/** Run a command with inherited stdio, escalating through pkexec/sudo if needed. */
export function runElevated(
  command: string,
  args: readonly string[],
): Effect.Effect<number, never, CommandExecutor> {
  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;
    const [elevated, elevatedArgs] = yield* elevatedCommand(command, args);

    return yield* executor.inherit(elevated, elevatedArgs);
  });
}

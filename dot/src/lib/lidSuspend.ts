/**
 * @file The laptop's lid-suspend drop-in: a root-owned logind setting that
 * suspends on lid close while on external power, overriding Omarchy's drop-in
 * that ignores the lid then. A docked laptop with an active external display
 * still stays awake.
 */

import { Effect, FileSystem } from "effect";
import { join } from "path";
import { runElevated } from "./elevatedCommand.js";
import { resolvedOmarchyHost } from "./omarchyHost.js";
import { Config } from "../services/Config.js";

/** The logind drop-in's name. */
const CONF = "90-dot-lid-suspend-on-power.conf";

/** Where the drop-in is installed. */
const ROOT_CONF = `/etc/systemd/logind.conf.d/${CONF}`;

/** The only `OMARCHY_HOST` the drop-in is installed on. */
const LID_SUSPEND_HOST = "laptop";

/** Whether the installed drop-in matches the dotfiles. */
export const lidSuspendCurrent = Effect.fn("LidSuspend.current")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* Config;

  return yield* Effect.all([
    fs.readFileString(join(config.publicDotfiles, "lid-suspend", CONF)),
    fs.readFileString(ROOT_CONF),
  ]).pipe(
    Effect.map(([left, right]) => left === right),
    Effect.orElseSucceed(() => false),
  );
});

/**
 * Install the drop-in root-owned and reload logind, on the laptop only. Runs
 * when it differs from the dotfiles. Reloads rather than restarts, since
 * restarting logind tears down the session. Returns whether it changed, or
 * null when the install failed.
 */
export const syncRootLidSuspend = Effect.fn("LidSuspend.syncRoot")(
  function* () {
    const config = yield* Config;

    if ((yield* resolvedOmarchyHost(config)) !== LID_SUSPEND_HOST) return false;

    if (yield* lidSuspendCurrent()) return false;

    const exitCode = yield* runElevated("sh", [
      "-c",
      `set -e
install -Dm644 "$1" ${ROOT_CONF}
systemctl reload systemd-logind`,
      "sh",
      join(config.publicDotfiles, "lid-suspend", CONF),
    ]);

    return exitCode === 0 ? true : null;
  },
);

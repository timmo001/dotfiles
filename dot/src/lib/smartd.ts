/**
 * @file SMART monitoring: smartd watches every drive's health, temperature and
 * failing sectors and runs self-tests. Its alerts go to the journal at error
 * priority under the dot-smartd tag, with no mail, where Triage and
 * `dot up health` read them.
 */

import { Effect, FileSystem } from "effect";
import { join } from "path";
import { query } from "./boundedQuery.js";
import { runElevated } from "./elevatedCommand.js";
import { Config } from "../services/Config.js";

/** smartd's unit, as the distro names it. */
export const SMARTD_UNIT = "smartmontools.service";

/** The journal tag smartd's alerts are logged under. */
export const SMARTD_TAG = "dot-smartd";

/** smartd, where smartmontools installs it. */
const SMARTD_BIN = "/usr/sbin/smartd";

/** Files copied from the dotfiles' smartd folder, and where they're installed. */
const FILES = [
  ["smartd.conf", "/etc/smartd.conf"],
  ["dot-smartd-alert", "/usr/local/bin/dot-smartd-alert"],
] as const;

/** Seconds a systemctl query may take. */
const QUERY_TIMEOUT = 10;

const source = (publicDotfiles: string, name: string) =>
  join(publicDotfiles, "smartd", name);

/** Whether smartmontools is installed. */
export const smartdInstalled = Effect.fn("Smartd.installed")(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.exists(SMARTD_BIN).pipe(Effect.orElseSucceed(() => false));
});

/** Whether the config and alert script match the dotfiles and smartd runs. */
export const smartdCurrent = Effect.fn("Smartd.current")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* Config;

  for (const [name, installed] of FILES) {
    const same = yield* Effect.all([
      fs.readFileString(source(config.publicDotfiles, name)),
      fs.readFileString(installed),
    ]).pipe(
      Effect.map(([left, right]) => left === right),
      Effect.orElseSucceed(() => false),
    );

    if (!same) return false;
  }

  const [enabled, active] = yield* Effect.all([
    query("systemctl", ["is-enabled", "--quiet", SMARTD_UNIT], QUERY_TIMEOUT),
    query("systemctl", ["is-active", "--quiet", SMARTD_UNIT], QUERY_TIMEOUT),
  ]);

  return enabled.code === 0 && active.code === 0;
});

/**
 * Install the config and alert script root-owned, then enable and restart
 * smartd, keeping the distro's config as `/etc/smartd.conf.orig`. Skips
 * machines without smartmontools. Returns whether it changed, or null when the
 * install failed.
 */
export const syncRootSmartd = Effect.fn("Smartd.syncRoot")(function* () {
  const config = yield* Config;

  if (!(yield* smartdInstalled())) return false;

  if (yield* smartdCurrent()) return false;

  const exitCode = yield* runElevated("sh", [
    "-c",
    `set -e
[ -e /etc/smartd.conf.orig ] || [ ! -e /etc/smartd.conf ] || cp -p /etc/smartd.conf /etc/smartd.conf.orig
install -Dm644 "$1" ${FILES[0][1]}
install -Dm755 "$2" ${FILES[1][1]}
systemctl enable ${SMARTD_UNIT}
systemctl restart ${SMARTD_UNIT}`,
    "sh",
    source(config.publicDotfiles, FILES[0][0]),
    source(config.publicDotfiles, FILES[1][0]),
  ]);

  return exitCode === 0 ? true : null;
});

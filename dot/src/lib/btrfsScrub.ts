/**
 * @file The monthly btrfs scrub of /: btrfs-progs' own timer reads every block
 * back against its checksum, at idle priority. A drop-in makes it wait for
 * mains power. A scrub that finds uncorrectable errors fails its unit, and
 * `dot up health` reads the error counts.
 */

import { Effect, FileSystem } from "effect";
import { join } from "path";
import { query } from "./boundedQuery.js";
import { rootIsBtrfs } from "./btrfsBalance.js";
import { runElevated } from "./elevatedCommand.js";
import { Config } from "../services/Config.js";

const SERVICE = "btrfs-scrub@-.service";

const TIMER = "btrfs-scrub@-.timer";

const DROP_IN = `/etc/systemd/system/${SERVICE}.d/dot-ac-power.conf`;

/** Seconds a systemctl or btrfs query may take. */
const QUERY_TIMEOUT = 10;

/** The counts in `btrfs scrub status -R` that mean bad data or a bad disk. */
const ERROR_COUNTS = [
  "read_errors",
  "csum_errors",
  "verify_errors",
  "super_errors",
  "uncorrectable_errors",
] as const;

const dropInSource = (publicDotfiles: string) =>
  join(publicDotfiles, "btrfs-scrub", "ac-power.conf");

/** Whether the drop-in matches the dotfiles and the timer is enabled and running. */
export const btrfsScrubCurrent = Effect.fn("BtrfsScrub.current")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* Config;

  const same = yield* Effect.all([
    fs.readFileString(dropInSource(config.publicDotfiles)),
    fs.readFileString(DROP_IN),
  ]).pipe(
    Effect.map(([left, right]) => left === right),
    Effect.orElseSucceed(() => false),
  );

  if (!same) return false;

  const [enabled, active] = yield* Effect.all([
    query("systemctl", ["is-enabled", "--quiet", TIMER], QUERY_TIMEOUT),
    query("systemctl", ["is-active", "--quiet", TIMER], QUERY_TIMEOUT),
  ]);

  return enabled.code === 0 && active.code === 0;
});

/**
 * Install the drop-in and enable the timer, on machines whose root is btrfs.
 * Returns whether it changed, or null when the install failed.
 */
export const syncRootBtrfsScrub = Effect.fn("BtrfsScrub.syncRoot")(
  function* () {
    const config = yield* Config;

    if (!(yield* rootIsBtrfs())) return false;

    if (yield* btrfsScrubCurrent()) return false;

    const exitCode = yield* runElevated("sh", [
      "-c",
      `set -e
install -Dm644 "$1" ${DROP_IN}
systemctl daemon-reload
systemctl enable --now ${TIMER}`,
      "sh",
      dropInSource(config.publicDotfiles),
    ]);

    return exitCode === 0 ? true : null;
  },
);

/**
 * What's wrong with the last scrub of /: a failed run or errors it counted.
 * The counts need no root, and stay until the next scrub.
 */
export const btrfsScrubProblems = Effect.fn("BtrfsScrub.problems")(
  function* () {
    if (!(yield* rootIsBtrfs())) return [];

    const [failed, status] = yield* Effect.all([
      query("systemctl", ["is-failed", "--quiet", SERVICE], QUERY_TIMEOUT),
      query("btrfs", ["scrub", "status", "-R", "/"], QUERY_TIMEOUT),
    ]);

    const counts = ERROR_COUNTS.flatMap((name) => {
      const count = Number(
        new RegExp(`^\\s*${name}: (\\d+)`, "m").exec(status.stdout)?.[1] ?? 0,
      );

      return count > 0 ? [`${count} ${name.replaceAll("_", " ")}`] : [];
    });

    return [
      ...(failed.code === 0
        ? [
            {
              key: "scrub:failed",
              message: `The btrfs scrub of / failed: see journalctl -u '${SERVICE}'`,
            },
          ]
        : []),
      ...(counts.length > 0
        ? [
            {
              key: "scrub:errors",
              message: `The last btrfs scrub of / found ${counts.join(", ")}`,
            },
          ]
        : []),
    ];
  },
);

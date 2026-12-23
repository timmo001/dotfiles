/**
 * @file The monthly btrfs scrub of /: btrfs-progs' own timer reads every block
 * back against its checksum, at idle priority. A drop-in makes it wait for
 * mains power. A scrub that finds uncorrectable errors fails its unit, and
 * `dot up health` also reads the error counts btrfs keeps for each device.
 */

import { Effect, FileSystem } from "effect";
import { join } from "path";
import { query } from "./boundedQuery.js";
import { rootIsBtrfs } from "./btrfsBalance.js";
import { runElevated } from "./elevatedCommand.js";
import { plural } from "./runSummary.js";
import { Config } from "../services/Config.js";

const SERVICE = "btrfs-scrub@-.service";

const TIMER = "btrfs-scrub@-.timer";

const DROP_IN = `/etc/systemd/system/${SERVICE}.d/dot-ac-power.conf`;

/** Seconds a systemctl query may take. */
const QUERY_TIMEOUT = 10;

/**
 * Where each mounted btrfs filesystem's counters are. Readable without root,
 * unlike `btrfs scrub status`.
 */
const SYSFS = "/sys/fs/btrfs";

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
 * The errors btrfs has counted on each mounted filesystem's devices, by a
 * scrub or in everyday use. They stay until `btrfs device stats -z`, so a
 * filesystem is reported again only when its total rises.
 */
const countedErrors = Effect.fn("BtrfsScrub.countedErrors")(function* () {
  const fs = yield* FileSystem.FileSystem;

  const list = (path: string) =>
    fs.readDirectory(path).pipe(Effect.orElseSucceed((): string[] => []));

  const found = yield* Effect.forEach(yield* list(SYSFS), (id) =>
    Effect.gen(function* () {
      const root = join(SYSFS, id);

      const stats = yield* Effect.forEach(
        yield* list(join(root, "devinfo")),
        (devid) =>
          fs
            .readFileString(join(root, "devinfo", devid, "error_stats"))
            .pipe(Effect.orElseSucceed(() => "")),
      );

      const counts = new Map<string, number>();

      for (const [, kind, count] of stats
        .join("\n")
        .matchAll(/^(\w+)_errs (\d+)$/gm))
        if (Number(count) > 0)
          counts.set(kind, (counts.get(kind) ?? 0) + Number(count));

      if (counts.size === 0) return [];

      const devices = (yield* list(join(root, "devices"))).map(
        (name) => `/dev/${name}`,
      );

      const errors = [...counts].map(([kind, count]) =>
        plural(count, `${kind} error`),
      );

      return [
        {
          key: `scrub:errors:${id}`,
          message: `btrfs on ${devices.join(", ")} has counted ${errors.join(", ")} (sudo btrfs device stats ${devices[0]})`,
          level: [...counts.values()].reduce((total, count) => total + count),
        },
      ];
    }),
  );

  return found.flat();
});

/**
 * What's wrong with btrfs: a failed scrub of /, or errors counted on any
 * mounted filesystem.
 */
export const btrfsScrubProblems = Effect.fn("BtrfsScrub.problems")(
  function* () {
    if (!(yield* rootIsBtrfs())) return [];

    const failed = yield* query(
      "systemctl",
      ["is-failed", "--quiet", SERVICE],
      QUERY_TIMEOUT,
    );

    return [
      ...(failed.code === 0
        ? [
            {
              key: "scrub:failed",
              message: `The btrfs scrub of / failed: see journalctl -u '${SERVICE}'`,
            },
          ]
        : []),
      ...(yield* countedErrors()),
    ];
  },
);

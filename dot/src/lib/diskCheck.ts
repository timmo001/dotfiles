/**
 * @file `dot up disk`: read every disk cheaply, rate it against this machine's
 * limits and say what was newly crossed. A crossed limit is also logged to the
 * journal at error priority, so Triage keeps it whoever ran the check.
 */
import { Clock, Effect, FileSystem, Option, Schema } from "effect";
import { join } from "path";
import { writeFileAtomic } from "./atomicWrite.js";
import {
  assess,
  diskHost,
  formatSize,
  limitsFor,
  Problems,
  readDiskConfig,
  type Finding,
  type Metric,
} from "./diskLimits.js";
import {
  checkedMounts,
  readMount,
  readMounts,
  type MountReading,
} from "./diskReadings.js";
import { done, notable, skip, warn, type RecapEntry } from "./updateSummary.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { Config } from "../services/Config.js";

const LABELS: Record<Metric, string> = {
  unallocated: "unallocated",
  free: "free",
  metadata: "metadata used",
  used: "used",
  inodes: "inodes used",
};

const SEVERITY = { 1: "warn", 2: "critical" } as const;

const describe = (mount: MountReading) =>
  [
    `${formatSize(mount.freeBytes)} free`,
    `${Math.round(mount.usedPercent)}% used`,
    ...(mount.btrfs
      ? [
          `${formatSize(mount.btrfs.unallocatedBytes)} unallocated`,
          `metadata ${Math.round(mount.btrfs.metadataPercent)}%`,
        ]
      : []),
    ...(mount.inodesPercent === undefined
      ? []
      : [`inodes ${Math.round(mount.inodesPercent)}%`]),
  ].join(", ");

const stamp = (millis: number) =>
  `${new Date(millis).toISOString().slice(0, 16)}Z`;

const entry = (finding: Finding): RecapEntry => {
  const what = `${finding.path} ${LABELS[finding.metric]} ${finding.value}`;

  switch (finding.kind) {
    case "new":
      return {
        ...notable(
          `${finding.level === 2 ? "Critical" : "Warn"}: ${what} (limit ${finding.limit})`,
        ),
        status: "warn",
      };
    case "still":
      return warn(
        `Still ${SEVERITY[finding.level]} since ${stamp(finding.since)}: ${what} (limit ${finding.limit})`,
      );
    case "cleared":
      return done(
        `Cleared: ${what}, ${SEVERITY[finding.level]} since ${stamp(finding.since)}`,
      );
  }
};

/** Check the disks, record what's crossed and return a line for each. */
export const checkDisks = Effect.gen(function* () {
  const config = yield* Config;
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const host = diskHost();
  const disks = yield* readDiskConfig;
  const limits = limitsFor(disks, host);

  const mounts = checkedMounts(yield* readMounts, Object.keys(limits));

  const read = yield* Effect.forEach(mounts, (mount) =>
    readMount(mount).pipe(Effect.map((reading) => ({ mount, reading }))),
  );

  const readings = read.flatMap(({ reading }) => Option.toArray(reading));

  const statePath = join(config.stateDir, "disk-check.json");

  // A missing or unreadable record means nothing has been reported yet.
  const previous = yield* fs.readFileString(statePath).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Problems))),
    Effect.orElseSucceed((): Problems => ({})),
  );

  const { problems, findings } = assess(
    limits,
    readings,
    previous,
    yield* Clock.currentTimeMillis,
  );

  const actions: RecapEntry[] = readings.map((mount) =>
    skip(`${mount.path}: ${describe(mount)}`),
  );

  for (const { mount, reading } of read) {
    if (Option.isNone(reading))
      actions.push(warn(`Could not read ${mount.path}`));
    else if (
      mount.type === "btrfs" &&
      !reading.value.btrfs &&
      limits[mount.path]?.unallocated
    )
      actions.push(warn(`Could not read the btrfs figures of ${mount.path}`));
  }

  for (const path of Object.keys(disks.machines[host] ?? {}))
    if (!mounts.some((mount) => mount.path === path))
      actions.push(warn(`${path} has limits but isn't mounted`));

  for (const finding of findings) {
    actions.push(entry(finding));

    if (finding.kind !== "new") continue;

    const logged = yield* executor.exitCode("systemd-cat", [
      "--identifier=dot-disk",
      "--priority=err",
      "echo",
      `Disk ${SEVERITY[finding.level]} on ${host}: ${finding.path} ${LABELS[finding.metric]} is ${finding.value}, limit ${finding.limit}`,
    ]);

    if (logged !== 0)
      actions.push(warn(`Could not log ${finding.path} to the journal`));
  }

  yield* Effect.try(() =>
    writeFileAtomic(statePath, `${JSON.stringify(problems, null, 2)}\n`, {
      createDirectory: true,
    }),
  );

  return actions;
}).pipe(Effect.withSpan("DiskCheck.check"));

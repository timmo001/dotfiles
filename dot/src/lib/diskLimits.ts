/**
 * @file The limits `dot up disk` and `dot doctor` rate the disks against, from
 * `~/.config/dot/disk.yml`, and the rules for reporting a crossed one: once,
 * again when it worsens from warn to critical, and cleared only once it has
 * recovered past a margin.
 */
import { Effect, FileSystem, Schema } from "effect";
import { hostname } from "os";
import { join } from "path";
import { CONFIG_DIR } from "./paths.js";
import type { MountReading } from "./diskReadings.js";

/** Where the limits live. */
export const DISK_LIMITS = join(CONFIG_DIR, "dot", "disk.yml");

/** How much further a size must recover, as a share of its limit, to clear. */
const SIZE_MARGIN = 0.2;

/** How many points further a percentage must recover to clear. */
const PERCENT_MARGIN = 5;

const UNITS = {
  MB: 1000 ** 2,
  GB: 1000 ** 3,
  TB: 1000 ** 4,
  MiB: 1024 ** 2,
  GiB: 1024 ** 3,
  TiB: 1024 ** 4,
} as const;

const Size = Schema.String.check(
  Schema.isPattern(/^\d+(\.\d+)? (MB|GB|TB|MiB|GiB|TiB)$/),
);

const Percent = Schema.String.check(Schema.isPattern(/^\d+(\.\d+)?%$/));

const levels = (value: Schema.String) =>
  Schema.Struct({ warn: value, critical: value });

const MountLimits = Schema.Struct({
  /** Warn below this much space an ordinary user can still write. */
  free: Schema.optionalKey(levels(Size)),
  /** Warn below this much btrfs space not allocated to any chunk. */
  unallocated: Schema.optionalKey(levels(Size)),
  /** Warn at this btrfs metadata use, while unallocated space is low. */
  metadata: Schema.optionalKey(levels(Percent)),
  /** Warn at this percentage used. */
  used: Schema.optionalKey(levels(Percent)),
  /** Warn at this percentage of inodes used, on ext filesystems. */
  inodes: Schema.optionalKey(levels(Percent)),
});

/** One mount's limits. */
export type MountLimits = typeof MountLimits.Type;

const Mounts = Schema.Record(Schema.String, MountLimits);

const DiskConfig = Schema.Struct({
  /** Limits on every machine, by mount point. */
  all: Mounts,
  /** Limits by hostname, replacing `all`'s for the same mount and metric. */
  machines: Schema.Record(Schema.String, Mounts),
});

/** The parsed limits file. */
export type DiskConfig = typeof DiskConfig.Type;

/** The limits file is missing or wrong, so nothing can be checked. */
export class DiskLimitsError extends Schema.TaggedError<DiskLimitsError>()(
  "DiskLimitsError",
  { message: Schema.String },
) {}

/** The measures a mount can have limits on. */
export const METRICS = [
  "unallocated",
  "free",
  "metadata",
  "used",
  "inodes",
] as const;

/** One measure of a mount. */
export type Metric = (typeof METRICS)[number];

/** 0 is fine, 1 is a warning and 2 is critical. */
export type Level = 0 | 1 | 2;

/** A crossed limit that has been reported and not yet cleared. */
export const Problem = Schema.Struct({
  level: Schema.Literals([1, 2]),
  since: Schema.Finite,
});

/** Reported problems, keyed by mount and metric. */
export const Problems = Schema.Record(Schema.String, Problem);

/** Reported problems, keyed by mount and metric. */
export type Problems = typeof Problems.Type;

/** Read and check the limits file. */
export const readDiskConfig = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(DISK_LIMITS).pipe(
    Effect.flatMap((text) => Effect.try(() => Bun.YAML.parse(text))),
    Effect.flatMap((parsed) =>
      Schema.decodeUnknownEffect(DiskConfig)(parsed, {
        onExcessProperty: "error",
      }),
    ),
    Effect.mapError(
      (error) =>
        new DiskLimitsError({
          message: `Could not read the disk limits in ${DISK_LIMITS} (run dot stow if it's missing): ${String(error)}`,
        }),
    ),
  );
}).pipe(Effect.withSpan("DiskLimits.read"));

/** This machine's name in the limits file. */
export const diskHost = () => hostname().split(".")[0] ?? hostname();

/** The limits that apply on a machine, by mount point. */
export const limitsFor = (config: DiskConfig, host: string) => {
  const own = config.machines[host] ?? {};

  return Object.fromEntries(
    Object.keys({ ...config.all, ...own }).map((path) => [
      path,
      { ...config.all[path], ...own[path] },
    ]),
  );
};

const sizeBytes = (size: string) => {
  const unit = Object.entries(UNITS).find(([name]) =>
    size.endsWith(` ${name}`),
  );

  return Number.parseFloat(size) * (unit?.[1] ?? Number.NaN);
};

/** A byte count in the unit its limit is written in. */
export const formatSize = (bytes: number, like = "GiB") => {
  const unit = like.endsWith("iB") ? "GiB" : "GB";
  const value = bytes / UNITS[unit];

  if (value >= 0.1) return `${value.toFixed(1)} ${unit}`;

  const small = unit === "GiB" ? "MiB" : "MB";

  return `${(bytes / UNITS[small]).toFixed(1)} ${small}`;
};

interface Rating {
  /** The level the reading is at now. */
  readonly now: Level;
  /** The level it's still at when the limits are tightened by the margin. */
  readonly held: Level;
  /** The reading, for messages. */
  readonly value: string;
  /** The limit for a level, for messages. */
  readonly limit: (level: 1 | 2) => string;
}

const rate = (crossed: (level: 1 | 2, margin: boolean) => boolean) => {
  const at = (margin: boolean): Level =>
    crossed(2, margin) ? 2 : crossed(1, margin) ? 1 : 0;

  return { now: at(false), held: at(true) };
};

const limitAt = (limit: { warn: string; critical: string }, level: 1 | 2) =>
  level === 2 ? limit.critical : limit.warn;

const rateSize = (
  bytes: number,
  limit: { warn: string; critical: string },
): Rating => ({
  ...rate(
    (level, margin) =>
      bytes < sizeBytes(limitAt(limit, level)) * (margin ? 1 + SIZE_MARGIN : 1),
  ),
  value: formatSize(bytes, limit.warn),
  limit: (level) => `below ${limitAt(limit, level)}`,
});

const ratePercent = (
  percent: number,
  limit: { warn: string; critical: string },
  gate: (margin: boolean) => boolean = () => true,
): Rating => ({
  ...rate(
    (level, margin) =>
      gate(margin) &&
      percent >=
        Number.parseFloat(limitAt(limit, level)) -
          (margin ? PERCENT_MARGIN : 0),
  ),
  value: `${Math.round(percent)}%`,
  limit: (level) => `${limitAt(limit, level)} or more`,
});

/** Rate one measure of a mount, or none without a limit or a reading. */
export const rateMetric = (
  metric: Metric,
  reading: MountReading,
  limits: MountLimits,
): Rating | undefined => {
  switch (metric) {
    case "free":
      return limits.free && rateSize(reading.freeBytes, limits.free);
    case "unallocated":
      return (
        limits.unallocated &&
        reading.btrfs &&
        rateSize(reading.btrfs.unallocatedBytes, limits.unallocated)
      );
    case "metadata": {
      const { btrfs } = reading;
      const floor = limits.unallocated?.warn;

      // Full metadata chunks only matter once no new one can be allocated.
      return (
        limits.metadata &&
        btrfs &&
        ratePercent(
          btrfs.metadataPercent,
          limits.metadata,
          (margin) =>
            floor === undefined ||
            btrfs.unallocatedBytes <
              sizeBytes(floor) * (margin ? 1 + SIZE_MARGIN : 1),
        )
      );
    }

    case "used":
      return limits.used && ratePercent(reading.usedPercent, limits.used);

    case "inodes":
      return limits.inodes && reading.inodesPercent !== undefined
        ? ratePercent(reading.inodesPercent, limits.inodes)
        : undefined;
  }
};

/** What happened to one measure of one mount. */
export interface Finding {
  /** Mount point. */
  readonly path: string;
  /** Measure. */
  readonly metric: Metric;
  /** `new` covers a worsened one, and `still` one already reported. */
  readonly kind: "new" | "still" | "cleared";
  /** Level now, or for a cleared one the level it had. */
  readonly level: 1 | 2;
  /** The reading. */
  readonly value: string;
  /** The limit it's held against. */
  readonly limit: string;
  /** When the limit was first crossed, in epoch milliseconds. */
  readonly since: number;
}

/**
 * Rate every reading against its limits, given what was already reported.
 * A problem on a mount or measure that can't be read now is kept as it was.
 */
export const assess = (
  limits: Readonly<Record<string, MountLimits>>,
  readings: readonly MountReading[],
  previous: Problems,
  now: number,
) => {
  const problems: Record<string, typeof Problem.Type> = {};
  const findings: Finding[] = [];

  for (const [path, mountLimits] of Object.entries(limits)) {
    const reading = readings.find((candidate) => candidate.path === path);

    for (const metric of METRICS) {
      if (!mountLimits[metric]) continue;

      const key = `${path} ${metric}`;
      const known = previous[key];
      const rating = reading && rateMetric(metric, reading, mountLimits);

      if (!rating) {
        if (known) problems[key] = known;
        continue;
      }

      const before: Level = known?.level ?? 0;

      // Once reported, a level holds until the reading clears it by the margin.
      const held: Level = before < rating.held ? before : rating.held;
      const level: Level = rating.now > held ? rating.now : held;

      if (level === 0) {
        if (known)
          findings.push({
            path,
            metric,
            kind: "cleared",
            level: known.level,
            value: rating.value,
            limit: rating.limit(known.level),
            since: known.since,
          });
        continue;
      }

      const since = known?.since ?? now;

      problems[key] = { level, since };

      findings.push({
        path,
        metric,
        kind: level > before ? "new" : "still",
        level,
        value: rating.value,
        limit: rating.limit(level),
        since,
      });
    }
  }

  return { problems, findings };
};

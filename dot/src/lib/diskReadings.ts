/**
 * @file Cheap readings of the mounted disks: statfs for space and inodes, and
 * btrfs's own allocation figures from sysfs, which need no root. Nothing here
 * walks a directory tree.
 */
import { Effect, FileSystem, Option } from "effect";
// oxlint-disable-next-line timmo-effect/prefer-platform-services -- Effect's FileSystem has no statfs.
import { statfsSync } from "fs";
import { basename, join } from "path";

/** Filesystems that hold files on a disk; anything else is virtual or remote. */
const DISK_TYPES = new Set([
  "bcachefs",
  "btrfs",
  "exfat",
  "ext2",
  "ext3",
  "ext4",
  "f2fs",
  "ntfs3",
  "vfat",
  "xfs",
]);

/** One line of `/proc/self/mounts`. */
export interface Mount {
  /** Device or source name. */
  readonly source: string;
  /** Where it's mounted. */
  readonly path: string;
  /** Filesystem type. */
  readonly type: string;
}

/** How a btrfs filesystem's device space is shared out. */
export interface BtrfsAllocation {
  /** Bytes not allocated to any chunk, so metadata can still grow into them. */
  readonly unallocatedBytes: number;
  /** Percentage of the allocated metadata chunks that is used. */
  readonly metadataPercent: number;
}

/** What one mount has left. */
export interface MountReading extends Mount {
  /** Bytes an ordinary user can still write. */
  readonly freeBytes: number;
  /** Percentage used, as `df` counts it. */
  readonly usedPercent: number;
  /** Percentage of inodes used, on ext filesystems, whose count is fixed. */
  readonly inodesPercent?: number;
  /** Chunk allocation, on btrfs. */
  readonly btrfs?: BtrfsAllocation;
}

const unescapeMount = (field: string) =>
  field.replace(/\\([0-7]{3})/g, (_, octal: string) =>
    String.fromCharCode(Number.parseInt(octal, 8)),
  );

/** The mounts in effect, one per mount point, the last one winning. */
export const readMounts = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString("/proc/self/mounts");
  const mounts = new Map<string, Mount>();

  for (const line of text.split("\n")) {
    const [source, path, type] = line.split(" ").map(unescapeMount);

    if (source && path && type) mounts.set(path, { source, path, type });
  }

  return [...mounts.values()];
}).pipe(Effect.withSpan("DiskReadings.mounts"));

/**
 * The mounts worth checking: disk filesystems and `/tmp` in memory. A device
 * mounted several times, as btrfs subvolumes are, counts once, at its shortest
 * path, unless more of its mount points are asked for.
 */
export const checkedMounts = (
  mounts: readonly Mount[],
  wanted: readonly string[],
) => {
  const real = mounts
    .filter(
      (mount) =>
        DISK_TYPES.has(mount.type) ||
        (mount.type === "tmpfs" && mount.path === "/tmp"),
    )
    .sort((left, right) => left.path.length - right.path.length);

  const seen = new Set<string>();

  for (const mount of real)
    if (wanted.includes(mount.path)) seen.add(mount.source);

  return real.filter((mount) => {
    if (mount.type === "tmpfs" || wanted.includes(mount.path)) return true;

    if (seen.has(mount.source)) return false;

    seen.add(mount.source);

    return true;
  });
};

/** The btrfs allocation of the filesystem on a device, or none when unreadable. */
export const readBtrfsAllocation = Effect.fn("DiskReadings.btrfs")(
  function* (source: string) {
    const fs = yield* FileSystem.FileSystem;
    const device = basename(yield* fs.realPath(source));
    const root = "/sys/fs/btrfs";

    const read = (path: string) =>
      fs.readFileString(path).pipe(Effect.map((text) => Number(text.trim())));

    for (const id of yield* fs.readDirectory(root)) {
      const devices = join(root, id, "devices");

      const names = yield* fs
        .readDirectory(devices)
        .pipe(Effect.orElseSucceed((): string[] => []));

      if (!names.includes(device)) continue;

      // Sizes under devices/ are in 512-byte sectors, whatever the disk uses.
      const sectors = yield* Effect.forEach(names, (name) =>
        read(join(devices, name, "size")),
      );

      const [data, metadata, system] = yield* Effect.forEach(
        ["data", "metadata", "system"],
        (kind) =>
          Effect.all({
            disk: read(join(root, id, "allocation", kind, "disk_total")),
            total: read(join(root, id, "allocation", kind, "total_bytes")),
            used: read(join(root, id, "allocation", kind, "bytes_used")),
          }),
      );

      if (!data || !metadata || !system) break;

      return Option.some<BtrfsAllocation>({
        unallocatedBytes:
          sectors.reduce((total, size) => total + size * 512, 0) -
          data.disk -
          metadata.disk -
          system.disk,
        metadataPercent: (metadata.used / metadata.total) * 100,
      });
    }

    return Option.none<BtrfsAllocation>();
  },
  Effect.orElseSucceed(() => Option.none<BtrfsAllocation>()),
);

/** Read what one mount has left, or none when it can't be read. */
export const readMount = Effect.fn("DiskReadings.mount")(function* (
  mount: Mount,
) {
  const stats = yield* Effect.try(() => statfsSync(mount.path)).pipe(
    Effect.option,
  );

  if (Option.isNone(stats) || stats.value.blocks === 0)
    return Option.none<MountReading>();

  const { bavail, bfree, blocks, bsize, ffree, files } = stats.value;
  const used = blocks - bfree;

  const btrfs =
    mount.type === "btrfs"
      ? Option.getOrUndefined(yield* readBtrfsAllocation(mount.source))
      : undefined;

  return Option.some<MountReading>({
    ...mount,
    freeBytes: bavail * bsize,
    usedPercent: (used / (used + bavail)) * 100,
    ...(mount.type.startsWith("ext") &&
      files > 0 && { inodesPercent: ((files - ffree) / files) * 100 }),
    ...(btrfs && { btrfs }),
  });
});

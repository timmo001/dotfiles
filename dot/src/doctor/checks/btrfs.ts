/**
 * @file Doctor check for btrfs on /: enough space should stay unallocated for
 * metadata to grow, rated against the same limits as `dot up disk`, and the
 * weekly light balance that keeps it that way, and the monthly scrub, should be
 * installed, current and enabled. Machines whose root isn't btrfs pass.
 */
import { Effect, Option } from "effect";
import { btrfsBalanceCurrent, rootIsBtrfs } from "../../lib/btrfsBalance.js";
import {
  diskHost,
  formatSize,
  limitsFor,
  rateMetric,
  readDiskConfig,
} from "../../lib/diskLimits.js";
import { readMount, readMounts } from "../../lib/diskReadings.js";
import { btrfsScrubCurrent } from "../../lib/btrfsScrub.js";
import type { CheckResult } from "../types.js";

/** Rate the unallocated space and metadata on /. */
const spaceResult = Effect.gen(function* () {
  const limits = limitsFor(yield* readDiskConfig, diskHost())["/"] ?? {};
  const root = (yield* readMounts).find((mount) => mount.path === "/");
  const reading = root && Option.getOrUndefined(yield* readMount(root));

  if (!reading?.btrfs)
    return {
      severity: "warn",
      message: "Could not read the unallocated space on /",
      detail: "Check with btrfs filesystem usage /",
    } satisfies CheckResult;

  const level = Math.max(
    0,
    ...(["unallocated", "metadata"] as const).map(
      (metric) => rateMetric(metric, reading, limits)?.now ?? 0,
    ),
  );

  const figures = `${formatSize(reading.btrfs.unallocatedBytes)} of / is unallocated, metadata ${Math.round(reading.btrfs.metadataPercent)}% used`;

  if (level === 0)
    return { severity: "ok", message: figures } satisfies CheckResult;

  return {
    severity: level === 2 ? "error" : "warn",
    message: `Only ${figures}: once metadata can't grow, writes fail while df still shows free space`,
    detail:
      "Run sudo btrfs balance start -dusage=30 /, and clear caches or old snapshots if it can't free enough",
  } satisfies CheckResult;
}).pipe(
  Effect.catch((error) =>
    Effect.succeed({
      severity: "warn",
      message: error.message,
    } satisfies CheckResult),
  ),
);

/** Check unallocated space on / and the weekly balance and monthly scrub timers. */
export const checkBtrfs = Effect.gen(function* () {
  if (!(yield* rootIsBtrfs()))
    return [
      { severity: "ok", message: "Root filesystem isn't btrfs" },
    ] satisfies CheckResult[];

  const [space, current, scrub] = yield* Effect.all([
    spaceResult,
    btrfsBalanceCurrent(),
    btrfsScrubCurrent(),
  ]);

  return [
    space,
    current
      ? { severity: "ok", message: "Weekly btrfs balance timer is current" }
      : {
          severity: "warn",
          message:
            "Weekly btrfs balance timer is missing, out of date or disabled",
          detail: "Run dot up and tick System, or rerun dot init",
        },
    scrub
      ? { severity: "ok", message: "Monthly btrfs scrub timer is current" }
      : {
          severity: "warn",
          message:
            "Monthly btrfs scrub timer is missing, out of date or disabled",
          detail: "Run dot up and tick System, or rerun dot init",
        },
  ] satisfies CheckResult[];
}).pipe(Effect.withSpan("Doctor.btrfs"));

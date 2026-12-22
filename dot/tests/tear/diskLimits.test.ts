/**
 * Tear property test for the disk check's report-once and hysteresis rules
 * (dot/src/lib/diskLimits.ts). A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { assess, type Problems } from "../../src/lib/diskLimits.js";

const GIB = 1024 ** 3;

const limits = { "/": { free: { warn: "100 GiB", critical: "50 GiB" } } };

// Mostly around both limits and the margins past them.
const freeGib = gen.oneOf(
  gen.int({ min: 45, max: 65 }),
  gen.int({ min: 95, max: 125 }),
  gen.int({ min: 0, max: 200 }),
);

propTest(
  "a limit is reported once until it recovers past its margin or worsens",
  property(gen.array(freeGib, { minLength: 1, maxLength: 12 }), (series) => {
    let problems: Problems = {};

    // The most free space seen since each level was last reported.
    const best: Record<1 | 2, number | undefined> = {
      1: undefined,
      2: undefined,
    };

    for (const free of series) {
      const before = problems["/ free"]?.level ?? 0;

      const result = assess(
        limits,
        [
          {
            source: "/dev/sda1",
            path: "/",
            type: "ext4",
            freeBytes: free * GIB,
            usedPercent: 0,
          },
        ],
        problems,
        0,
      );

      problems = result.problems;

      const crossed = free < 50 ? 2 : free < 100 ? 1 : 0;
      const level = problems["/ free"]?.level ?? 0;

      const reported = result.findings.find(
        (finding) => finding.kind === "new",
      );

      // A crossed limit is never left unrecorded, one never crossed is never
      // recorded, and one the reading is past by the margin is never kept.
      expect(level).toBeGreaterThanOrEqual(crossed);
      expect(level).toBeLessThanOrEqual(Math.max(before, crossed));
      expect(level).toBeLessThanOrEqual(free >= 120 ? 0 : free >= 60 ? 1 : 2);

      for (const step of [1, 2] as const) {
        const seen = best[step];

        if (seen !== undefined) best[step] = Math.max(seen, free);
      }

      if (!reported) continue;

      // Reporting a level again needs a recovery past its margin in between.
      const seen = best[reported.level];

      if (seen !== undefined)
        expect(seen).toBeGreaterThanOrEqual(reported.level === 2 ? 60 : 120);

      for (const step of [1, 2] as const)
        if (step <= reported.level) best[step] = free;
    }
  }),
);

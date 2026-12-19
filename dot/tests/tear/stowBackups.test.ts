/**
 * Tear property test for stow's backups of unmanaged files
 * (dot/src/lib/stowConflicts.ts). A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { backupFileIfUnmanaged } from "../../src/lib/stowConflicts.js";

propTest(
  "backing up the same file again never loses an earlier backup",
  property(gen.int({ min: 1, max: 5 }), gen.bool(), (times, directory) => {
    const root = mkdtempSync(join(tmpdir(), "tear-backup-"));

    try {
      const live = join(root, "home", "config");
      const backups = join(root, "backup");

      mkdirSync(join(root, "home"));

      // A run of stows that each find a new unmanaged copy of the same path.
      for (let index = 0; index < times; index += 1) {
        if (directory) {
          mkdirSync(live);
          writeFileSync(join(live, "file"), `v${index}`);
        } else {
          writeFileSync(live, `v${index}`);
        }

        backupFileIfUnmanaged(live, backups);
      }

      const kept = readdirSync(backups)
        .map((name) =>
          readFileSync(
            directory ? join(backups, name, "file") : join(backups, name),
            "utf8",
          ),
        )
        .sort();

      expect(kept).toEqual(
        Array.from({ length: times }, (_, index) => `v${index}`).sort(),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }),
);

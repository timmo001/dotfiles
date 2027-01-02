import { describe, expect, test } from "bun:test";
import { parseBranchStatus } from "../src/git/services/DotDiff.js";

const oid = "1".repeat(40);

const tracking = [
  `# branch.oid ${oid}`,
  "# branch.head main",
  "# branch.upstream origin/main",
];

const output = (...lines: readonly string[]) => `${lines.join("\n")}\n`;

describe("parseBranchStatus", () => {
  test("reads a clean checkout", () => {
    expect(parseBranchStatus(output(...tracking, "# branch.ab +0 -0"))).toEqual(
      {
        modified: 0,
        upstream: "origin/main",
        ahead: 0,
        behind: 0,
      },
    );
  });

  test("counts a rename, a conflict and an untracked file once each", () => {
    expect(
      parseBranchStatus(
        output(
          ...tracking,
          "# branch.ab +2 -3",
          `1 .M N... 100644 100644 100644 ${oid} ${oid} changed.txt`,
          `2 R. N... 100644 100644 100644 ${oid} ${oid} R100 new.txt\told.txt`,
          `u UU N... 100644 100644 100644 100644 ${oid} ${oid} ${oid} both.txt`,
          "? folder/",
        ),
      ),
    ).toEqual({
      modified: 4,
      upstream: "origin/main",
      ahead: 2,
      behind: 3,
    });
  });

  test("reads a branch with no upstream", () => {
    expect(
      parseBranchStatus(
        output(`# branch.oid ${oid}`, "# branch.head topic", "? new.txt"),
      ),
    ).toEqual({ modified: 1, upstream: undefined, ahead: 0, behind: 0 });
  });

  test("reads an upstream that's gone as none", () => {
    expect(parseBranchStatus(output(...tracking))).toEqual({
      modified: 0,
      upstream: undefined,
      ahead: 0,
      behind: 0,
    });
  });
});

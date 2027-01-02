import { describe, expect, test } from "bun:test";
import { askedMessage } from "../lib/cli-tools/asked-message";
import { evaluateRules, type PermissionRule, strictest } from "../lib/cli-tools/permission-policy";
import { type AskedPart, judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "shell", resource: "gh *", effect: "ask" },
];

const parser = loadParser();

const message = async (line: string, resources = [line]) => {
  const asked: AskedPart[] = [];

  await judgeShell({
    resources,
    line,
    incoming: strictest(resources.map((resource) => evaluateRules(rules, "shell", resource))),
    rules,
    parser,
    report: (part) => asked.push(part),
  });

  return askedMessage(asked);
};

describe("a prompt's message", () => {
  test("names the part of a line a rule asks about", async () => {
    expect(await message("ls && gh pr comment 1", ["ls", "gh pr comment 1"])).toBe(
      "Asked by: gh pr comment 1\nRule: gh *",
    );
  });

  test("names the command a wrapper runs", async () => {
    expect(await message("bash -c 'gh pr comment 1'")).toBe("Asked by: gh pr comment 1\nRule: gh *");
  });

  test("names a variable that can't be read", async () => {
    expect(await message("$TOOL --run")).toBe("Asked by: $TOOL --run\nReason: `$TOOL` can't be read");
  });

  test("says nothing of a line that runs", async () => {
    expect(await message("ls -la")).toBeUndefined();
  });
});

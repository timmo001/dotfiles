import { describe, expect, test } from "bun:test";
import { evaluateRules, type PermissionRule, strictest } from "../lib/cli-tools/permission-policy";
import { judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "shell", resource: "gh *", effect: "ask" },
  { action: "shell", resource: "gh pr view *", effect: "allow" },
  { action: "shell", resource: "ssh *gh *", effect: "ask" },
  { action: "shell", resource: "git -C * -c *", effect: "ask" },
];

const parser = loadParser();

const judge = (...resources: string[]) =>
  judgeShell({
    resources,
    line: resources.join("; "),
    incoming: strictest(resources.map((resource) => evaluateRules(rules, "shell", resource))),
    rules,
    parser,
  });

describe("a rule matching only part of a word or a harmless setting", () => {
  test.each([
    [["ssh a@b.test 'systemctl --user show x -p MemoryHigh -p DropInPaths'"]],
    [["ssh a@b.test 'systemctl --user show x -p MemoryHigh'"]],
    [['ssh -G "$h"']],
    [["bash /tmp/opencode/x/fixture.sh", "git -C /tmp/opencode/x -c fetch.negotiationAlgorithm=noop fetch origin"]],
  ])("doesn't ask: %j", async (resources) => {
    expect(await judge(...resources)).toEqual({ effect: "allow", listed: [] });
  });

  test.each([
    "ssh a@b.test 'echo high enough;gh pr comment 1'",
    "ssh a@b.test $'echo high enough\\ngh pr comment 1'",
    "ssh a@b.test $'echo high\\ngh pr view 1'",
    "ssh a@b.test $'echo high\\tgh pr view 1'",
    "ssh a@b.test $'echo high\\rgh pr view 1'",
    "ssh a@b.test $'echo high\\x20gh pr view 1'",
    "ssh a@b.test 'echo high enough; bash'",
    "ssh -G ${h:-$(gh pr comment 1)}",
    "ssh -G $h gh pr comment 1",
    "git -C /tmp/opencode/x -c fetch.negotiationAlgorithm=noop -c core.sshCommand=x fetch origin",
  ])("still asks: %s", async (line) => {
    expect((await judge(line)).effect).toBe("ask");
  });
});

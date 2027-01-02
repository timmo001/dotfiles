import { describe, expect, test } from "bun:test";
import { evaluateRules, type PermissionRule } from "../lib/cli-tools/permission-policy";
import { judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "shell", resource: "termctrl *", effect: "ask" },
  { action: "shell", resource: "gh *", effect: "ask" },
  { action: "shell", resource: "rm -rf /*", effect: "deny" },
];

const parser = loadParser();

const judge = (line: string) =>
  judgeShell({
    resources: [line],
    line,
    location: "/repo",
    incoming: evaluateRules(rules, "shell", line),
    rules,
    parser,
  });

describe("termctrl", () => {
  test.each([
    "termctrl show s",
    "termctrl stop s",
    "termctrl send s 'text:bun test' enter",
    "termctrl start s -- bun run dev",
    "termctrl save s --format png --out /tmp/opencode/termctrl-test/a.png",
  ])("keeps to its own terminal: %s", async (line) => {
    expect((await judge(line)).effect).toBe("allow");
  });

  test.each([
    "termctrl prune",
    "termctrl save s --format png --out /repo/a.png",
    "ln -s /repo/a /tmp/opencode/termctrl-test/a.png; termctrl save s --format png --out /tmp/opencode/termctrl-test/a.png",
    "termctrl start s --record /repo/r.termctrl -- ls",
    "termctrl start s -- gh pr comment 1 --body hi",
    "termctrl send s 'text:gh pr comment 1 --body hi' enter",
    "termctrl send s text:g; termctrl send s 'text:h pr comment 1' enter",
    'termctrl send s "text:$C" enter',
    "termctrl send s --stdin",
    "termctrl show -- sudo ls",
    "termctrl show $(echo -- ls)",
  ])("still asks: %s", async (line) => {
    expect((await judge(line)).effect).toBe("ask");
  });

  test.each(["termctrl start s -- rm -rf /etc", "termctrl send s 'text:rm -rf /etc' enter"])(
    "is refused with what it runs: %s",
    async (line) => {
      expect((await judge(line)).effect).toBe("deny");
    },
  );
});

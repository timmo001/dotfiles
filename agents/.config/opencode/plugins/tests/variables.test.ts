import { describe, expect, test } from "bun:test";
import { evaluateRules, type PermissionRule } from "../lib/cli-tools/permission-policy";
import { judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "shell", resource: "env *", effect: "ask" },
  { action: "shell", resource: "gh *", effect: "ask" },
];

const parser = loadParser();

const judge = (line: string) =>
  judgeShell({ resources: [line], line, incoming: evaluateRules(rules, "shell", line), rules, parser });

describe("a program held in a variable", () => {
  test.each([
    'S=/tmp/o; U="env -u A XDG=$S/x"; setsid $=U bun run x',
    "U=(env -u A); nice $U bun test",
    "tools=~/.cache/t; py=$tools/bin/python; $py a.py",
    "B=$(print -l /opt/chrome-*/chrome | tail -n 1); $B --headless",
    'S="-o BatchMode=yes"; H=a@b.test; ssh $=S $H ls',
  ])("is judged as what it stands for: %s", async (line) => {
    // Core asks about the `env` form itself, so the line is given as already past that.
    const verdict = await judgeShell({ resources: [line], line, incoming: "allow", rules, parser });

    expect(verdict).toEqual({ effect: "allow", listed: [] });
  });

  test.each([
    "U=(env -u A gh pr comment 1); $U",
    "U=(env -u A); $U gh pr comment 1",
    'x=gh; U="env $x"; $=U pr comment 1',
    'U="$x pr comment 1"; x=ls; $=U',
    "U=(env -u A bun test); U+=(x); $U",
    "G=$(find /tmp/x -type f -name gh | head -1); $G pr comment 1",
    'C="gh pr comment 1"; ssh a@b.test $C',
  ])("still asks: %s", async (line) => {
    expect((await judge(line)).effect).not.toBe("allow");
  });
});

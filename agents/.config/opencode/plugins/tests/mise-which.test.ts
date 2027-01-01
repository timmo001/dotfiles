import { describe, expect, test } from "bun:test";
import { evaluateRules, type PermissionRule } from "../lib/cli-tools/permission-policy";
import { miseWhichMessage } from "../lib/cli-tools/shell-steer";
import { judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const listed = (resource: string): PermissionRule => ({ action: "shell.listed", resource, effect: "ask" });

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "shell", resource: "env *", effect: "ask" },
  { action: "shell", resource: "sudo *", effect: "ask" },
  { action: "shell", resource: "ssh *", effect: "ask" },
  { action: "shell", resource: "rm -rf /*", effect: "deny" },
  listed("*ha core restart*"),
];

const parser = loadParser();

/** Judges the line as core hands it over, with the effect the rules give it as written. */
const judge = (line: string) =>
  judgeShell({ resources: [line], line, incoming: evaluateRules(rules, "shell", line), rules, parser });

describe("a program named by mise which", () => {
  test.each([
    "$(mise which bun) test",
    '"$(mise which bun)" test ./dir 2>&1 | tail -20',
    "`mise which bun` test",
    "$(mise -C /x which bun) test",
    "$(mise which --tool=bun@1 bun) test",
    "$(mise which bun 2>/dev/null) test",
    "$(mise which bun 2>/dev/null || which bun) test",
    "B=$(mise which bun || echo bun); $B test",
    "cd /repo && $(mise which bun) test",
    "set -e\n$(mise which bun) test",
    "X=1 $(mise which bun) test",
    "env X=1 $(mise which bun) test",
    "sudo -u root $(mise which bun) test",
    "timeout 5 $(mise which bun) test",
    "if true; then $(mise which bun) test; fi",
    "echo $($(mise which bun) --version)",
    "bash -c '$(mise which bun) test'",
    "ssh box '$(mise which bun) test'",
    "bash <<'EOF'\n$(mise which bun) test\nEOF",
    "B=$(mise which bun); $B test",
    'B="$(mise which bun)"; "${B}" test',
    "b=$(mise which bun); echo; $b test",
    "export B=$(mise which bun); $B test",
    "N=$(mise which node); B=$(mise which bun); $B test; $N -v",
    "B=$(mise which bun); env X=1 $B test",
    "B=$(mise which bun); bash -c '$B test'",
    "$(mise which bun) test; $(mise which bun) run x",
    "$(mise which ha) core restart",
    "$(mise which bun) test && ha core restart",
    'exec env -i X=1 "$(mise which bun)" test',
    'b=$(mise which bun); exec env -i X=1 "$b" test',
  ])("is refused: %s", async (line) => {
    const verdict = await judge(line);

    expect(verdict.effect).toBe("deny");
    expect(verdict.message).toMatch(/mise exec -- (?:bun|node|ha)`/);
    expect(verdict.listed).toEqual([]);
  });

  test("is named in the message", async () => {
    expect((await judge("B=$(mise which node); $B -v")).message).toBe(miseWhichMessage("node"));
  });

  test("sends a scratch OpenCode server to the program's path", async () => {
    const { message } = await judge("$(mise which opencode2) serve");

    expect(message).toContain("run `mise which opencode2` on its own");
    expect(message).not.toContain("mise exec");
  });

  test("leaves an argument of a remote command be", async () => {
    for (const line of ["ssh box echo $(mise which bun)", "B=$(mise which bun); ssh box ls $B"]) {
      expect((await judge(line)).message).toBeUndefined();
    }
  });

  test("keeps the refusal of another command", async () => {
    const verdict = await judge("$(mise which bun) test; rm -rf /etc");

    expect(verdict.effect).toBe("deny");
    expect(verdict.message).toContain("rm -rf /etc");
  });

  test.each([
    "mise which bun",
    "echo $(mise which bun)",
    "ls -la \"$(mise which bun)\"",
    "B=$(mise which bun)",
    "B=$(mise which bun); echo $B",
    "ls $(dirname $(mise which node))",
    "bun test",
    "mise exec -- bun test",
    "B=bun; $B test",
    "mise which opencode2",
    "XDG_DATA_HOME=/tmp/x HOME=/tmp/x /x/installs/npm-opencode-cli/2.7.0~aube~1/node_modules/.bin/opencode2 serve",
    "B=/x/installs/npm-opencode-cli/2.7.0~aube~1/node_modules/.bin/opencode2; $B service status",
  ])("runs: %s", async (line) => {
    expect(await judge(line)).toEqual({ effect: "allow", listed: [] });
  });
});

describe("a program named by which or command -v", () => {
  test.each<[string, string]>([
    ['"$(which bun)" test', "which"],
    ["$(command -v bun) test", "command -v"],
    ['env -i X=1 "$(which bun)" test', "which"],
    ["B=$(which bun); $B test", "which"],
  ])("is refused: %s", async (line, by) => {
    const verdict = await judge(line);

    expect(verdict.effect).toBe("deny");
    expect(verdict.message).toBe(miseWhichMessage("bun", by));
  });

  test.each(['exec env X=1 "$CMD" test', "bun=sudo; exec env X=1 $bun test"])("asks: %s", async (line) => {
    expect((await judge(line)).effect).toBe("ask");
  });

  test.each(["command -v bun", "echo $(which bun)", "exec env -i HOME=$T ls $T"])("runs: %s", async (line) => {
    expect((await judge(line)).effect).toBe("allow");
  });
});

describe("a grep on a line that sets where it is looked up", () => {
  test.each(['grep "ha core restart" f', 'LC_ALL=C grep "ha core restart" f'])("runs: %s", async (line) => {
    expect(await judge(line)).toEqual({ effect: "allow", listed: [] });
  });

  test.each([
    'PATH=./x:$PATH grep "ha core restart" f',
    'path=(./x) grep "ha core restart" f',
    'PATH+=:./x; grep "ha core restart" f',
    'path=(./x $path); grep "ha core restart" f',
    'export PATH=./x; grep "ha core restart" f',
  ])("asks: %s", async (line) => {
    const verdict = await judge(line);

    expect(verdict.effect === "ask" || verdict.listed.length > 0).toBe(true);
  });
});

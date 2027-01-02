import { describe, expect, test } from "bun:test";
import { askedMessage } from "../lib/cli-tools/asked-message";
import { evaluateRules, type PermissionRule, strictest } from "../lib/cli-tools/permission-policy";
import { type AskedPart, judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "shell", resource: "gh *", effect: "ask" },
];

const parser = loadParser();

const message = async (line: string, resources = [line], customRules: PermissionRule[] = rules) => {
  const asked: AskedPart[] = [];

  await judgeShell({
    resources,
    line,
    incoming: strictest(resources.map((resource) => evaluateRules(customRules, "shell", resource))),
    rules: customRules,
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

  test("ignores a variable path whose final program name is readable", async () => {
    expect(await message('"$dir/ls" && gh pr comment 1', ['"$dir/ls"', "gh pr comment 1"])).toBe(
      "Asked by: gh pr comment 1\nRule: gh *",
    );
  });

  test("puts risky git settings and rule asks before unreadable programs and folders, and counts the rest", async () => {
    const dirRules: PermissionRule[] = [
      ...rules,
      { action: "external_directory", resource: "*", effect: "ask" },
    ];

    const line =
      "env -C /a -C /b -C /c -C /d -C /e true && $TOOL --run && gh pr comment 1 && git -c core.sshCommand=x status";

    expect(
      await message(
        line,
        ["env -C /a -C /b -C /c -C /d -C /e true", "$TOOL --run", "gh pr comment 1", "git -c core.sshCommand=x status"],
        dirRules,
      ),
    ).toBe(
      [
        "Asked by: git -c core.sshCommand=x status",
        "Reason: a git setting that could run a program",
        "Asked by: gh pr comment 1",
        "Rule: gh *",
        "Asked by: $TOOL --run",
        "Reason: `$TOOL` can't be read",
        "Asked by: /a",
        "Reason: a folder the rules don't allow by themselves",
        "Asked by: /b",
        "Reason: a folder the rules don't allow by themselves",
        "And 3 more",
      ].join("\n"),
    );
  });

  test("names an unreadable part alongside a rule ask", async () => {
    const sudoRules: PermissionRule[] = [
      { action: "*", resource: "*", effect: "allow" },
      { action: "shell", resource: "sudo *", effect: "ask" },
    ];

    expect(
      await message(`sudo reboot; bash -c 'echo "'`, ["sudo reboot", `bash -c 'echo "'`], sudoRules),
    ).toBe(
      [
        "Asked by: sudo reboot",
        "Rule: sudo *",
        `Asked by: bash -c 'echo "'`,
        "Reason: part of the line can't be read",
      ].join("\n"),
    );
  });

  test("says when no rule allows a command", async () => {
    expect(await message("ls -la", ["ls -la"], [])).toBe("Asked by: ls -la\nReason: no rule allows it");
  });

  test("says nothing of a line that runs", async () => {
    expect(await message("ls -la")).toBeUndefined();
  });
});

/**
 * Tear property test for the shell guard: wrapping a command never gets a looser answer than the command by
 * itself gets. A failure prints a replay token: `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import {
  evaluateRules,
  type PermissionRule,
} from "../../../agents/.config/opencode/plugins/lib/cli-tools/permission-policy";
import {
  judgeShell,
  loadParser,
} from "../../../agents/.config/opencode/plugins/lib/cli-tools/wrapped-commands";
import { command, wrap, wrappers } from "./wrappings";

const shell = (
  resource: string,
  effect: PermissionRule["effect"],
): PermissionRule => ({
  action: "shell",
  resource,
  effect,
});

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  shell("env *", "ask"),
  shell("timeout *", "ask"),
  shell("gh *", "ask"),
  shell("gh pr view*", "allow"),
  shell("gh auth *", "deny"),
  { action: "shell.listed", resource: "ha core restart*", effect: "ask" },
];

const parser = loadParser();

/** Allow, then ask (a listed command's own prompt included), then deny. */
const strictness = async (line: string) => {
  const { effect, listed } = await judgeShell({
    resources: [line],
    line,
    directory: "/tmp",
    location: "/tmp",
    // What the rules give the line as one command.
    incoming: evaluateRules(rules, "shell", line),
    rules,
    parser,
  });

  return effect === "deny" ? 2 : effect === "ask" || listed.length > 0 ? 1 : 0;
};

const commands = gen.constantFrom(
  // Denied: by a rule, and by the refusal of a whole delete.
  "gh auth login",
  "rm -rf /",
  // Asking, and listed.
  "gh pr comment 1 -b 'two words'",
  "ha core restart",
  // Allowed.
  "gh pr view 1",
  "echo ok",
);

propTest(
  "wrapping a command never loosens the guard's answer",
  // No saved failures: a stale one changes which cases the seed draws, so runs would differ between checkouts.
  { seed: 1, maxRuns: 2000, timeout: 30_000, failureDir: "none" },
  property(commands, wrappers, async (text, layers) => {
    const { line, most } = wrap(command(text), layers);

    expect(await strictness(line), line).toBeGreaterThanOrEqual(
      Math.min(await strictness(text), most),
    );
  }),
);

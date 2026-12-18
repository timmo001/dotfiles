import { Effect } from "effect";
import { join } from "node:path";
import { HOME_DIR } from "../lib/paths.js";
import { CommandExecutor } from "../services/CommandExecutor.js";

/** One installed target shared by the Git panel and terminal release recovery. */
export interface HerdrAgentTarget {
  /** Picker identity. */
  readonly command: string;
  /** Friendly picker label. */
  readonly label: string;
  /** Command launched in the repository workspace. */
  readonly executable: string;
  /** Agent kind expected before sending the prompt. */
  readonly kind: string;
}

const AGENT_TARGETS: readonly (readonly [string, string, string])[] = [
  ["pi", "Pi", "pi"],
  ["cursor", "Cursor Agent", "cursor-agent"],
  ["claude", "Claude Code", "claude"],
  ["codex", "Codex", "codex"],
  ["copilot", "GitHub Copilot", "copilot"],
  ["omp", "OMP", "omp"],
  ["devin", "Devin", "devin"],
  ["droid", "Droid", "droid"],
  ["kimi", "Kimi", "kimi"],
  ["kilo", "Kilo", "kilo"],
  ["hermes", "Hermes", "hermes"],
  ["qodercli", "Qoder CLI", "qodercli"],
  ["qwen", "Qwen", "qwen"],
  ["mastracode", "Mastra Code", "mastracode"],
  ["antigravity-cli", "Antigravity CLI", "agy"],
  ["grok", "Grok", "grok"],
];

/** Discover installed agent launchers, in picker order. */
export const installedHerdrAgents = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const targets: HerdrAgentTarget[] = [];
  const opencode2 = join(HOME_DIR, ".local", "bin", "opencode2");

  if ((yield* executor.exitCode("test", ["-x", opencode2])) === 0)
    targets.push({
      command: "opencode2",
      label: "OpenCode 2",
      executable: opencode2,
      kind: "opencode",
    });

  for (const [command, label, executable] of AGENT_TARGETS) {
    if (Bun.which(executable) !== null)
      targets.push({
        command,
        label,
        executable,
        kind: command,
      });
  }

  return targets;
}).pipe(Effect.withSpan("herdr.installedAgents"));

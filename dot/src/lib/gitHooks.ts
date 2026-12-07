import { Effect } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { OutputLog } from "../services/OutputLog.js";
import { gitExitCode, gitOutput } from "./git.js";
import { HOME_DIR } from "./paths.js";
import { done, skip, warn } from "./updateSummary.js";
import type { RecapEntry } from "./updateSummary.js";

/**
 * Whether hk's global hooks are installed: `hk install --global` writes
 * `hook.hk-*` entries into the global git config.
 */
export const hasGlobalHkHooks: Effect.Effect<boolean, never, CommandExecutor> =
  gitExitCode(["config", "--global", "--get-regexp", "^hook\\.hk-"]).pipe(
    Effect.map((code) => code === 0),
    Effect.withSpan("gitHooks.hasGlobalHkHooks"),
  );

/**
 * Whether the global post-commit hook is installed. `hk install --global`
 * leaves post-commit out, so dot adds it, for repositories whose `hk.pkl`
 * runs a step after each commit, such as system-bridge's Nix hashes.
 */
export const hasGlobalHkPostCommit: Effect.Effect<
  boolean,
  never,
  CommandExecutor
> = gitExitCode([
  "config",
  "--global",
  "--get",
  "hook.hk-post-commit.command",
]).pipe(
  Effect.map((code) => code === 0),
  Effect.withSpan("gitHooks.hasGlobalHkPostCommit"),
);

/**
 * Add the post-commit hook, copying hk's own pre-push command so it runs hk
 * the same way, through `mise x` and skipped with `HK=0`. In a repository
 * without a post-commit step, `hk run post-commit` does nothing.
 */
const addGlobalHkPostCommit = Effect.gen(function* () {
  const prePush = yield* gitOutput([
    "config",
    "--global",
    "--get",
    "hook.hk-pre-push.command",
  ]).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );

  if (!prePush.includes("hk run pre-push"))
    return "hk's global pre-push hook has no command to copy";

  const command = prePush.replace("hk run pre-push", "hk run post-commit");

  for (const [key, value] of [
    ["hook.hk-post-commit.command", command],
    ["hook.hk-post-commit.event", "post-commit"],
  ] as const) {
    const exitCode = yield* gitExitCode(["config", "--global", key, value]);

    if (exitCode !== 0) return `git config --global ${key} exited ${exitCode}`;
  }

  return null;
}).pipe(Effect.withSpan("gitHooks.addGlobalHkPostCommit"));

/**
 * Install hk's hooks once for every repository on this machine, running them
 * through `mise x` so repository tools resolve, plus the post-commit hook hk
 * leaves out. Repositories without an `hk.pkl` skip them, and hooks in
 * `.git/hooks` keep running alongside. A failed install warns rather than
 * fails, so it never stops an update.
 */
export const ensureGlobalHkHooks: Effect.Effect<
  RecapEntry,
  never,
  CommandExecutor | OutputLog
> = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const log = yield* OutputLog;

  yield* log.section("Git Hooks");

  if ((yield* executor.exitCode("mise", ["which", "hk"])) !== 0) {
    yield* log.info("hk is not installed; skipping git hooks");

    return skip("Git hooks skipped (hk not installed)");
  }

  const installed = yield* hasGlobalHkHooks;

  if (!installed) {
    const exitCode = yield* executor.inherit(
      "mise",
      ["exec", "--", "hk", "install", "--global", "--mise"],
      { cwd: HOME_DIR },
    );

    if (exitCode !== 0) {
      yield* log.warn(`hk install --global exited ${exitCode}`);

      return warn(`hk install --global exited ${exitCode}`);
    }

    yield* log.success("Installed global hk hooks");
  }

  if (yield* hasGlobalHkPostCommit) {
    if (installed) {
      yield* log.info("Global hk hooks are already installed");

      return skip("Global hk hooks already installed");
    }

    return done("Installed global hk hooks");
  }

  const failure = yield* addGlobalHkPostCommit;

  if (failure !== null) {
    yield* log.warn(`Couldn't add the global hk post-commit hook: ${failure}`);

    return warn(`Couldn't add the global hk post-commit hook: ${failure}`);
  }

  yield* log.success("Added the global hk post-commit hook");

  return done(
    installed
      ? "Added the global hk post-commit hook"
      : "Installed global hk hooks",
  );
}).pipe(Effect.withSpan("gitHooks.ensureGlobalHkHooks"));

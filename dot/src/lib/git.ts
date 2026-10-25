import { Repository, type Gh, type GhError } from "@timmo001/effect-gh/cli";
import { toGhCliError } from "../git/services/GitHub.js";
import { Duration, Effect, FileSystem, Schedule, Schema } from "effect";
import { dirname, join } from "path";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { Launcher } from "../services/Launcher.js";
import { OutputLog } from "../services/OutputLog.js";
import { displayPath } from "./paths.js";
import { pathExists } from "./fsProbe.js";
import { spawnCaptured } from "./spawnText.js";
import type { CommandError } from "../services/CommandExecutor.js";

/** Options for git commands that run inside a repository. */
export interface GitCommandOptions {
  /** Working directory for the command. */
  readonly cwd?: string;
}

/** Domain error for shared git and GitHub CLI command failures. */
class GitCommandError extends Schema.TaggedError<GitCommandError>()(
  "GitCommandError",
  {
    message: Schema.String,
  },
) {}

/** Render a command and args for readable logs and failures. */
function commandText(command: string, args: readonly string[]): string {
  return [command, ...args].join(" ");
}

function commandFailureMessage(
  command: string,
  args: readonly string[],
  error: CommandError,
): string {
  const stderr = error.stderr ? `: ${error.stderr}` : "";

  return `${commandText(command, args)} failed with exit ${error.exitCode}${stderr}`;
}

function fail(message: string): Effect.Effect<never, GitCommandError> {
  return Effect.fail(new GitCommandError({ message }));
}

/** Check whether a path is a checked-out git repository. */
export const isGitRepo = Effect.fn("Git.isGitRepo")(function* (
  repoPath: string,
) {
  return yield* pathExists(join(repoPath, ".git"));
});

/** Run a git command and return trimmed stdout, or an empty string on any failure. */
const gitOrEmpty = Effect.fn("Git.gitOrEmpty")(function* (
  repoPath: string,
  args: readonly string[],
) {
  const result = yield* spawnCaptured("git", args, { cwd: repoPath }).pipe(
    Effect.orElseSucceed(() => null),
  );

  if (result === null || result.exitCode !== 0) return "";

  return result.stdout.trim();
});

/** Return the current branch name, or an empty string when unavailable. */
export const gitCurrentBranch = Effect.fn("Git.currentBranch")(function* (
  repoPath: string,
) {
  return yield* gitOrEmpty(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
});

/** Return the `origin` remote URL, or an empty string when unavailable. */
export const gitRemoteOrigin = Effect.fn("Git.remoteOrigin")(function* (
  repoPath: string,
) {
  return yield* gitOrEmpty(repoPath, ["remote", "get-url", "origin"]);
});

/** Run `git <args>` and return stdout. */
export function gitOutput(
  args: readonly string[],
  opts?: GitCommandOptions & {
    /** Extra environment variables for the command. */
    readonly env?: Readonly<Record<string, string>>;
  },
): Effect.Effect<string, GitCommandError, CommandExecutor> {
  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    return yield* executor
      .run("git", args, opts)
      .pipe(
        Effect.catchTag("CommandError", (error) =>
          fail(commandFailureMessage("git", args, error)),
        ),
      );
  });
}

/**
 * Whether the global Git config includes `path`, in whichever file Git uses
 * (`~/.gitconfig` or `~/.config/git/config`).
 */
export function gitGlobalIncludes(
  path: string,
): Effect.Effect<boolean, never, CommandExecutor> {
  return gitOutput(["config", "--global", "--get-all", "include.path"]).pipe(
    Effect.map((output) =>
      output.split("\n").some((line) => line.trim() === path),
    ),
    Effect.orElseSucceed(() => false),
  );
}

/** Default hard timeout for a networked git command (ls-remote, fetch, set-head). */
export const GIT_REMOTE_TIMEOUT = Duration.seconds(10);

/**
 * Connection failures worth another attempt. Timeouts are excluded: each
 * attempt is already bounded, and callers own any retry after a timeout.
 * Access and missing-repository errors are not transient.
 */
const TRANSIENT_REMOTE_ERROR =
  /connection (reset|closed|refused|timed out)|kex_exchange_identification|ssh_exchange_identification|broken pipe|could not resolve host|temporary failure in name resolution|network is unreachable|the remote end hung up unexpectedly/i;

/** Whether a remote git failure is a transient connection problem. */
export function isTransientRemoteError(message: string): boolean {
  return TRANSIENT_REMOTE_ERROR.test(message);
}

/** Retry options accepted by `Effect.retry` for remote operations. */
export interface TransientRemoteRetry<E> {
  readonly schedule: Schedule.Schedule<Duration.Duration>;
  readonly times: number;
  readonly while: (error: E) => boolean;
}

/**
 * Shared retry policy for remote operations: two retries with exponential
 * backoff from 500ms, only after a transient connection failure or a failure
 * matching the caller's `extra` pattern.
 */
export function transientRemoteRetry<E>(
  message: (error: E) => string,
  extra?: RegExp,
): TransientRemoteRetry<E> {
  return {
    schedule: Schedule.exponential("500 millis"),
    times: 2,
    while: (error: E) =>
      isTransientRemoteError(message(error)) ||
      (extra?.test(message(error)) ?? false),
  };
}

/** Whether a {@link gitRemoteOutput} failure came from its timeout. */
export function isRemoteTimeout(message: string): boolean {
  return / timed out after \d+s$/.test(message);
}

/**
 * Run a networked `git <args>` and return trimmed stdout, bounded by a timeout.
 *
 * Credential prompts are disabled with `GIT_TERMINAL_PROMPT=0` and SSH runs in
 * batch mode, so a private or unreachable remote fails instead of prompting.
 * Each attempt has a hard timeout that kills the spawned process (see
 * `killOnAbort` in CommandExecutor). Transient connection failures are retried
 * twice with exponential backoff (see {@link isTransientRemoteError}).
 */
export function gitRemoteOutput(
  args: readonly string[],
  opts?: GitCommandOptions,
  timeout: Duration.Duration = GIT_REMOTE_TIMEOUT,
): Effect.Effect<string, GitCommandError, CommandExecutor> {
  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    const attempt = executor
      .run(
        "env",
        [
          "GIT_TERMINAL_PROMPT=0",
          "GIT_SSH_COMMAND=ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
          "git",
          ...args,
        ],
        opts,
      )
      .pipe(
        Effect.map((output) => output.trim()),
        Effect.catchTag("CommandError", (error) =>
          fail(commandFailureMessage("git", args, error)),
        ),
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () =>
            fail(
              `${commandText("git", args)} timed out after ${Duration.toSeconds(timeout)}s`,
            ),
        }),
      );

    return yield* attempt.pipe(
      Effect.retry(
        transientRemoteRetry<{ readonly message: string }>(
          (error) => error.message,
        ),
      ),
    );
  });
}

/** Run `git <args>` and return the exit code without failing on non-zero. */
export function gitExitCode(
  args: readonly string[],
  opts?: GitCommandOptions,
): Effect.Effect<number, never, CommandExecutor> {
  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    return yield* executor.exitCode("git", args, opts);
  });
}

/** Run `git <args>` with inherited stdio and return the exit code without failing. */
export function gitInheritExitCode(
  args: readonly string[],
  opts?: GitCommandOptions,
): Effect.Effect<number, never, CommandExecutor> {
  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    return yield* executor.inherit("git", args, opts);
  });
}

/** Run `git <args>` with inherited stdio and fail on non-zero exit. */
export function gitRequired(
  args: readonly string[],
  opts?: GitCommandOptions,
): Effect.Effect<void, GitCommandError, CommandExecutor> {
  return Effect.gen(function* () {
    const executor = yield* CommandExecutor;
    const exitCode = yield* executor.inherit("git", args, opts);

    if (exitCode !== 0) {
      return yield* fail(`${commandText("git", args)} exited ${exitCode}`);
    }
  });
}

/** Create the parent directory of a clone target. */
const ensureParentDirectory = Effect.fn("Git.ensureParentDirectory")(function* (
  repoPath: string,
) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs
    .makeDirectory(dirname(repoPath), { recursive: true })
    .pipe(Effect.catch((error) => fail(error.message)));
});

/** Clone a GitHub repository using `gh repo clone`, respecting gh's configured protocol. */
export function ghRepoClone(
  remote: string,
  repoPath: string,
  gitArgs: readonly string[] = [],
): Effect.Effect<void, GitCommandError, Gh | FileSystem.FileSystem> {
  return Effect.gen(function* () {
    yield* ensureParentDirectory(repoPath);

    yield* Repository.cloneInteractive(
      { repository: remote, directory: repoPath, gitArgs },
      { timeout: null },
    ).pipe(
      Effect.mapError((error) =>
        cloneError(
          ["gh repo clone", remote, displayPath(repoPath), ...gitArgs].join(
            " ",
          ),
          error,
        ),
      ),
    );
  });
}

function cloneError(command: string, error: GhError): GitCommandError {
  const failure = toGhCliError(command, error);

  return new GitCommandError({
    message: `${command} failed with exit ${failure.exitCode}${failure.stderr ? `: ${failure.stderr}` : ""}`,
  });
}

/**
 * Clone a GitHub repository with captured stdio, returning only on success.
 *
 * Unlike {@link ghRepoClone} this captures the SDK stream, so clone
 * progress never reaches the terminal. Use it on flows that pin a spinner
 * (e.g. `dot init`), where inherited git/gh output would clash with the
 * animated line. Captured stdio cannot answer interactive prompts, so reserve
 * it for public repositories or callers that already hold `gh` auth.
 */
export function ghRepoCloneCaptured(
  remote: string,
  repoPath: string,
  gitArgs: readonly string[] = [],
): Effect.Effect<void, GitCommandError, Gh | FileSystem.FileSystem> {
  return Effect.gen(function* () {
    yield* ensureParentDirectory(repoPath);

    yield* Repository.clone(
      { repository: remote, directory: repoPath, gitArgs },
      {
        env: {
          GIT_TERMINAL_PROMPT: "0",
          GIT_SSH_COMMAND:
            "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new",
        },
      },
    ).pipe(
      Effect.mapError((error) =>
        cloneError(
          ["gh repo clone", remote, repoPath, ...gitArgs].join(" "),
          error,
        ),
      ),
    );
  });
}

/** Return true when `repoPath` has no porcelain status entries. */
export function gitWorkingTreeClean(
  repoPath: string,
): Effect.Effect<boolean, GitCommandError, CommandExecutor> {
  return Effect.gen(function* () {
    const status = (yield* gitOutput(["status", "--porcelain"], {
      cwd: repoPath,
    })).trim();

    return status.length === 0;
  });
}

/** Return the current HEAD commit hash for a repository. */
export function gitHead(
  repoPath: string,
): Effect.Effect<string, GitCommandError, CommandExecutor> {
  return gitOutput(["rev-parse", "HEAD"], { cwd: repoPath }).pipe(
    Effect.map((head) => head.trim()),
  );
}

/**
 * Bound the background `git remote set-head --auto` refresh. Each call queries
 * the remote over the network, so a single slow or unreachable remote would
 * otherwise keep the forked refresh (and the pull scope that awaits it) alive
 * indefinitely. On timeout the process is killed and the refresh is skipped.
 */
const REFRESH_REMOTE_HEAD_TIMEOUT = Duration.seconds(15);

/**
 * Refresh a repository's local `<remote>/HEAD` symbolic-ref so it tracks the
 * remote's current default branch. Clones capture `<remote>/HEAD` once and never
 * auto-update it, so a default-branch rename on the remote leaves the local ref
 * stale and misleads tooling that derives the default branch from it (e.g.
 * `context git`).
 *
 * Queries the remote (`git remote set-head <remote> --auto`) and is non-fatal:
 * a missing remote, offline state, timeout, or any other failure resolves to
 * no-op so callers in the update/pull flow never break on it. Runs through
 * {@link gitRemoteOutput}, so it is prompt-free, time-bounded and retried.
 */
export function gitRefreshRemoteHead(
  repoPath: string,
  remote = "origin",
): Effect.Effect<void, never, CommandExecutor> {
  return gitRemoteOutput(
    ["remote", "set-head", remote, "--auto"],
    { cwd: repoPath },
    REFRESH_REMOTE_HEAD_TIMEOUT,
  ).pipe(Effect.ignore);
}

/** Per-attempt bound on the network fetch that starts a pull. */
const PULL_FETCH_TIMEOUT = Duration.seconds(20);

/**
 * Follow an upstream that was rewritten, such as a branch Upkeep keeps rebased
 * on another: replay only the commits made here since the upstream this
 * checkout last had (its fork point), dropping the old copies of the rewritten
 * ones. Returns false, leaving the checkout as it was, when the upstream only
 * moved on, so the checkout holds diverging local work; when there's no fork
 * point to go by; or when the replay doesn't apply cleanly.
 */
const followRewrittenUpstream = Effect.fn("Git.followRewrittenUpstream")(
  function* (repoPath: string) {
    const launcher = yield* Launcher;
    const log = yield* OutputLog;
    const opts = { cwd: repoPath };

    const forkPoint = yield* gitOutput(
      ["merge-base", "--fork-point", "@{u}", "HEAD"],
      opts,
    ).pipe(
      Effect.map((sha) => sha.trim()),
      Effect.orElseSucceed(() => ""),
    );

    if (!forkPoint) return false;

    // An upstream that still holds the fork point only moved on
    if (
      (yield* gitExitCode(
        ["merge-base", "--is-ancestor", forkPoint, "@{u}"],
        opts,
      )) === 0
    )
      return false;

    const own = yield* gitOutput(
      ["rev-list", "--count", `${forkPoint}..HEAD`],
      opts,
    ).pipe(Effect.map((count) => Number(count.trim())));

    const rebased = yield* launcher
      .stream(
        `git rebase --quiet --no-autostash --onto '@{u}' ${forkPoint}`,
        opts,
      )
      .pipe(Effect.orElseSucceed(() => 1));

    if (rebased !== 0) {
      yield* gitExitCode(["rebase", "--abort"], opts);

      return false;
    }

    yield* log.info(
      own === 0
        ? "Upstream was rewritten; moved onto it"
        : `Upstream was rewritten; moved onto it, keeping ${own} local ${own === 1 ? "commit" : "commits"}`,
    );

    return true;
  },
);

/** The git attribute a repository sets on files an app writes, such as its settings. */
const APP_WRITTEN_ATTRIBUTE = "dot-app-written";

/**
 * Let upstream win for files an app writes, which a repository marks with the
 * `dot-app-written` attribute in its `.gitattributes`, such as a settings file
 * every machine's copy of an app saves to while another machine commits it.
 * A local change to one that the incoming commits also change would refuse
 * the fast-forward, so it gives way: dropped when it already matches upstream,
 * otherwise stashed with a message saying so, and logged either way. Other
 * local work is left for the fast-forward to protect.
 */
const yieldAppWrittenFiles = Effect.fn("Git.yieldAppWrittenFiles")(function* (
  repoPath: string,
) {
  const log = yield* OutputLog;
  const opts = { cwd: repoPath };
  const lines = (output: string) => output.split("\n").filter(Boolean);

  const changed = yield* gitOutput(["diff", "--name-only", "HEAD"], opts).pipe(
    Effect.map(lines),
    Effect.orElseSucceed((): string[] => []),
  );

  if (changed.length === 0) return;

  const incoming = new Set(
    yield* gitOutput(
      ["diff", "--name-only", "HEAD", "@{u}", "--", ...changed],
      opts,
    ).pipe(
      Effect.map(lines),
      Effect.orElseSucceed((): string[] => []),
    ),
  );

  if (incoming.size === 0) return;

  // `git check-attr` prints `<path>: <attribute>: set` for each marked file
  const marked = yield* gitOutput(
    ["check-attr", APP_WRITTEN_ATTRIBUTE, "--", ...incoming],
    opts,
  ).pipe(
    Effect.map((output) =>
      lines(output).flatMap((line) => {
        const suffix = `: ${APP_WRITTEN_ATTRIBUTE}: set`;

        return line.endsWith(suffix) ? [line.slice(0, -suffix.length)] : [];
      }),
    ),
    Effect.orElseSucceed((): string[] => []),
  );

  for (const file of marked) {
    const same =
      (yield* gitExitCode(["diff", "--quiet", "@{u}", "--", file], opts)) === 0;

    if (same) {
      yield* gitExitCode(["checkout", "--", file], opts);
      yield* log.info(`${file}: this machine's change is already upstream`);

      continue;
    }

    const stashed = yield* gitExitCode(
      [
        "stash",
        "push",
        "--quiet",
        "--message",
        `dot: ${file} as this machine's app wrote it, before taking upstream's`,
        "--",
        file,
      ],
      opts,
    );

    yield* stashed === 0
      ? log.warn(
          `${file}: took upstream's; this machine's change is in git stash`,
        )
      : log.warn(`${file}: couldn't stash this machine's change`);
  }
});

/**
 * Fast-forward a repository without stashing local work, besides files an app
 * writes (see {@link yieldAppWrittenFiles}). An upstream that was
 * rewritten is followed with {@link followRewrittenUpstream}, which keeps only
 * the commits made here; other local commits are left alone, so the pull
 * fails. Returns true only when the pull succeeds. The network fetch runs first through
 * {@link gitRemoteOutput}, so it is prompt-free and retried after transient
 * connection failures; the fast-forward and submodule checkout then run
 * locally. Timeout and retry of the whole pull are owned by the caller
 * (see `safePull` in the update flow), which holds the
 * per-repo context needed to report and retry.
 */
export function gitPullFastForward(
  repoPath: string,
): Effect.Effect<boolean, never, CommandExecutor | Launcher | OutputLog> {
  return Effect.gen(function* () {
    const launcher = yield* Launcher;
    const log = yield* OutputLog;

    // Pull updates submodules after moving the parent HEAD, so refuse active
    // submodule work first rather than leaving a partially applied pull. A
    // clean checkout away from its pin is only local work when it holds
    // commits no remote has; otherwise it is a stale pin that update restores.
    const submodulesClean = yield* launcher
      .stream(
        `git submodule --quiet foreach --recursive 'if test -n "$(git status --porcelain --untracked-files=normal --ignore-submodules=none)" || { test "$(git rev-parse HEAD)" != "$sha1" && test -n "$(git rev-list -n 1 HEAD --not --remotes)"; }; then echo "Local work in submodule $displaypath; skipping pull" >&2; exit 1; fi'`,
        { cwd: repoPath },
      )
      .pipe(Effect.orElseSucceed(() => 1));

    if (submodulesClean !== 0) return false;

    const fetchError = yield* gitRemoteOutput(
      ["fetch", "--quiet", "--recurse-submodules=yes", "--jobs=8"],
      { cwd: repoPath },
      PULL_FETCH_TIMEOUT,
    ).pipe(
      Effect.as(null),
      Effect.catch((error) => Effect.succeed(error.message)),
    );

    if (fetchError) {
      yield* log.warn(fetchError);

      return false;
    }

    yield* yieldAppWrittenFiles(repoPath);

    const merged = yield* launcher
      .stream("git merge --quiet --ff-only --no-autostash --no-edit '@{u}'", {
        cwd: repoPath,
      })
      .pipe(Effect.orElseSucceed(() => 1));

    if (
      merged !== 0 &&
      !(yield* followRewrittenUpstream(repoPath).pipe(
        Effect.orElseSucceed(() => false),
      ))
    )
      return false;

    const exitCode = yield* launcher
      .stream(
        "git submodule --quiet sync --recursive && GIT_TERMINAL_PROMPT=0 git submodule --quiet update --init --recursive --checkout --jobs=8",
        { cwd: repoPath },
      )
      .pipe(Effect.orElseSucceed(() => 1));

    return exitCode === 0;
  });
}

import { Repository, type Gh, type GhError } from "@timmo001/effect-gh/cli";
import { toGhCliError } from "../git/services/GitHub.js";
import { Duration, Effect, FileSystem, Option, Schedule, Schema } from "effect";
import { dirname, join } from "path";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { Launcher } from "../services/Launcher.js";
import { OutputLog } from "../services/OutputLog.js";
import { displayPath } from "./paths.js";
import { pathExists, readTextOrNull } from "./fsProbe.js";
import {
  APP_WRITTEN_VOLATILE_FILE,
  normaliseSettings,
  parseVolatileList,
} from "./appWrittenSettings.js";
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

/**
 * Another fetch of the same repository (the background status check's, say)
 * updated the ref first. Git fails the slower one, and fetching again works.
 */
const CONCURRENT_FETCH_ERROR =
  /cannot lock ref .*(is at \S+ but expected|File exists)/i;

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
 * `killOnAbort` in CommandExecutor). Transient connection failures (see
 * {@link isTransientRemoteError}) and refs another fetch was updating are
 * retried twice with exponential backoff.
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
          CONCURRENT_FETCH_ERROR,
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
): Effect.Effect<void, GitCommandError, Gh | FileSystem.FileSystem> {
  return Effect.gen(function* () {
    yield* ensureParentDirectory(repoPath);

    yield* Repository.cloneInteractive(
      { repository: remote, directory: repoPath },
      { timeout: null },
    ).pipe(
      Effect.mapError((error) =>
        cloneError(`gh repo clone ${remote} ${displayPath(repoPath)}`, error),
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

/** The files among `files` that the repository marks with the `dot-app-written` attribute. */
export const markedAppWrittenFiles = Effect.fn("Git.markedAppWrittenFiles")(
  function* (repoPath: string, files: readonly string[]) {
    if (files.length === 0) return [];

    // `git check-attr` prints `<path>: <attribute>: set` for each marked file
    const suffix = `: ${APP_WRITTEN_ATTRIBUTE}: set`;

    return yield* gitOutput(
      ["check-attr", APP_WRITTEN_ATTRIBUTE, "--", ...files],
      { cwd: repoPath },
    ).pipe(
      Effect.map((output) =>
        output
          .split("\n")
          .filter(Boolean)
          .flatMap((line) =>
            line.endsWith(suffix) ? [line.slice(0, -suffix.length)] : [],
          ),
      ),
      Effect.orElseSucceed((): string[] => []),
    );
  },
);

/** A local app-written change set aside so a fast-forward can proceed. */
interface YieldedAppFile {
  /** Path relative to the repository, as `git diff` printed it. */
  readonly file: string;
  /** `stash` keeps a differing change; `checkout` drops one that already matches upstream. */
  readonly action: "stash" | "checkout";
  /** The `git stash` message, when {@link YieldedAppFile.action} is `stash`. */
  readonly stashMessage: string;
  /** Worktree bytes before a checkout, or null when the file was absent. */
  readonly previous: Uint8Array | null;
  /** Whether the change was only to the file's volatile fields, so nothing of this machine's is lost. */
  readonly volatileOnly: boolean;
}

/**
 * Whether an app-written file's working copy differs from HEAD only in the
 * volatile fields the repository lists for it (see
 * {@link APP_WRITTEN_VOLATILE_FILE}): the pure churn of timestamps and
 * counters, which is not worth keeping in a stash.
 */
const onlyVolatileChanged = Effect.fn("Git.onlyVolatileChanged")(function* (
  repoPath: string,
  file: string,
) {
  const listText = yield* readTextOrNull(
    join(repoPath, APP_WRITTEN_VOLATILE_FILE),
  );

  const volatile =
    listText === null ? undefined : parseVolatileList(listText)?.[file];

  if (volatile === undefined) return false;

  const working = yield* readTextOrNull(join(repoPath, file));

  const committed = yield* gitOutput(["show", `HEAD:${file}`], {
    cwd: repoPath,
  }).pipe(Effect.orElseSucceed((): string | null => null));

  if (working === null || committed === null) return false;

  const after = normaliseSettings(working, volatile, file);

  return (
    after !== null && after === normaliseSettings(committed, volatile, file)
  );
});

/** The stash message for one app-written file, stable so a failed pull can find it again. */
const appWrittenStashMessage = (file: string) =>
  `dot: ${file} as this machine's app wrote it, before taking upstream's`;

/**
 * Let upstream win for files an app writes, which a repository marks with the
 * `dot-app-written` attribute in its `.gitattributes`, such as a settings file
 * every machine's copy of an app saves to while another machine commits it.
 * A local change to one that the incoming commits also change would refuse
 * the fast-forward, so it gives way: dropped when it already matches upstream
 * or only differs from HEAD in volatile fields (see
 * {@link onlyVolatileChanged}), otherwise stashed. Nothing is logged yet: the
 * caller logs once the pull
 * has actually moved, or puts the files back when it hasn't. Other local
 * work is left for the fast-forward to protect.
 */
const yieldAppWrittenFiles = Effect.fn("Git.yieldAppWrittenFiles")(function* (
  repoPath: string,
) {
  const log = yield* OutputLog;
  const fs = yield* FileSystem.FileSystem;
  const opts = { cwd: repoPath };
  const lines = (output: string) => output.split("\n").filter(Boolean);
  const yielded: YieldedAppFile[] = [];

  const changed = yield* gitOutput(["diff", "--name-only", "HEAD"], opts).pipe(
    Effect.map(lines),
    Effect.orElseSucceed((): string[] => []),
  );

  if (changed.length === 0) return yielded;

  const incoming = new Set(
    yield* gitOutput(
      ["diff", "--name-only", "HEAD", "@{u}", "--", ...changed],
      opts,
    ).pipe(
      Effect.map(lines),
      Effect.orElseSucceed((): string[] => []),
    ),
  );

  if (incoming.size === 0) return yielded;

  const marked = yield* markedAppWrittenFiles(repoPath, [...incoming]);

  for (const file of marked) {
    const same =
      (yield* gitExitCode(["diff", "--quiet", "@{u}", "--", file], opts)) === 0;

    const volatileOnly = !same && (yield* onlyVolatileChanged(repoPath, file));

    if (same || volatileOnly) {
      // Only a missing file counts as absent; one that can't be read stays put
      const previous = yield* fs.readFile(join(repoPath, file)).pipe(
        Effect.map((bytes): Uint8Array | null => bytes),
        Effect.catchReason("PlatformError", "NotFound", () =>
          Effect.succeed(null),
        ),
        Effect.orElseSucceed(() => undefined),
      );

      if (previous === undefined) {
        yield* log.warn(`${file}: couldn't set aside this machine's change`);

        continue;
      }

      const checkedOut = yield* gitExitCode(["checkout", "--", file], opts);

      if (checkedOut === 0) {
        yielded.push({
          file,
          action: "checkout",
          stashMessage: "",
          previous,
          volatileOnly,
        });
      } else {
        yield* log.warn(`${file}: couldn't set aside this machine's change`);
      }

      continue;
    }

    const stashMessage = appWrittenStashMessage(file);

    const stashed = yield* gitExitCode(
      ["stash", "push", "--quiet", "--message", stashMessage, "--", file],
      opts,
    );

    if (stashed === 0) {
      yielded.push({
        file,
        action: "stash",
        stashMessage,
        previous: null,
        volatileOnly: false,
      });
    } else {
      yield* log.warn(`${file}: couldn't stash this machine's change`);
    }
  }

  return yielded;
});

/** The `stash@{n}` entry whose subject contains `message`, if it is still in the stash. */
const findStash = (list: string, message: string) => {
  for (const line of list.split("\n")) {
    if (!line.includes(message)) continue;

    const ref = line.split(" ")[0];

    if (ref?.startsWith("stash@{")) return ref;
  }

  return null;
};

/**
 * Put app-written files back after a pull that didn't move. A running app
 * would otherwise save over the reverted copy and the only record of this
 * machine's change would be a stash the pull claimed had already been
 * taken. Restores the newest yield first.
 */
const restoreAppWrittenFiles = Effect.fn("Git.restoreAppWrittenFiles")(
  function* (repoPath: string, yielded: readonly YieldedAppFile[]) {
    const log = yield* OutputLog;
    const fs = yield* FileSystem.FileSystem;
    const opts = { cwd: repoPath };

    for (const change of yielded.toReversed()) {
      const kept = `${change.file}: kept this machine's change; the pull didn't happen`;
      const lost = `${change.file}: the pull didn't happen and this machine's change couldn't be put back`;

      if (change.action === "stash") {
        const list = yield* gitOutput(
          ["stash", "list", "--format=%gd %s"],
          opts,
        ).pipe(Effect.orElseSucceed(() => ""));

        const ref = findStash(list, change.stashMessage);

        const popped =
          ref === null
            ? 1
            : yield* gitExitCode(["stash", "pop", "--quiet", ref], opts);

        yield* popped === 0 ? log.warn(kept) : log.warn(lost);

        continue;
      }

      const path = join(repoPath, change.file);

      const restored =
        change.previous === null
          ? yield* fs.remove(path).pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            )
          : yield* fs.writeFile(path, change.previous).pipe(
              Effect.as(true),
              Effect.orElseSucceed(() => false),
            );

      yield* restored ? log.warn(kept) : log.warn(lost);
    }
  },
);

/** Absolute path `git rev-parse --git-path` names, or empty when it cannot. */
const gitFile = Effect.fn("Git.gitFile")(function* (
  repoPath: string,
  name: string,
) {
  const relative = yield* gitOutput(["rev-parse", "--git-path", name], {
    cwd: repoPath,
  }).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );

  if (relative.length === 0) return "";

  return relative.startsWith("/") ? relative : join(repoPath, relative);
});

/** Whether a path inside the git directory exists. */
const gitFileExists = Effect.fn("Git.gitFileExists")(function* (
  repoPath: string,
  name: string,
) {
  const path = yield* gitFile(repoPath, name);

  return path.length > 0 && (yield* pathExists(path));
});

/**
 * Whether a rebase was left in progress, stopped part way. Not REBASE_HEAD:
 * git leaves that behind after a rebase whose last commit was dropped as
 * empty, so it can't tell a finished rebase from a stopped one.
 */
export const rebaseInProgress = Effect.fn("Git.rebaseInProgress")(function* (
  repoPath: string,
) {
  return (
    (yield* gitFileExists(repoPath, "rebase-merge")) ||
    (yield* gitFileExists(repoPath, "rebase-apply"))
  );
});

/**
 * Drop a stale `index.lock` a killed git left behind, so a following abort
 * can run. A lock another process still holds is left alone.
 */
const clearStaleIndexLock = Effect.fn("Git.clearStaleIndexLock")(function* (
  repoPath: string,
) {
  const lock = yield* gitFile(repoPath, "index.lock");

  if (lock.length === 0 || !(yield* pathExists(lock))) return;

  const executor = yield* CommandExecutor;

  if ((yield* executor.exitCode("fuser", [lock])) === 0) return;

  const fs = yield* FileSystem.FileSystem;

  yield* fs.remove(lock).pipe(Effect.ignore);
});

/**
 * Settle a pull the caller's timeout killed. `git rebase` detaches HEAD as
 * soon as it starts, so a new commit hash does not mean the replay finished.
 * Abort a rebase or merge this pull opened, then put app-written files back
 * when the branch is where it started. A replay that did finish stays on the
 * branch at the new commit, and those files stay yielded.
 */
const settleInterruptedPull = Effect.fn("Git.settleInterruptedPull")(function* (
  repoPath: string,
  head: string,
  yielded: readonly YieldedAppFile[],
  rebaseBefore: boolean,
  mergeBefore: boolean,
  reportTaken: Effect.Effect<void, never, OutputLog>,
) {
  const opts = { cwd: repoPath };
  const log = yield* OutputLog;

  yield* clearStaleIndexLock(repoPath);

  if (!rebaseBefore && (yield* rebaseInProgress(repoPath)))
    yield* gitExitCode(["rebase", "--abort"], opts);

  if (!mergeBefore && (yield* gitFileExists(repoPath, "MERGE_HEAD")))
    yield* gitExitCode(["merge", "--abort"], opts);

  const now = yield* gitHead(repoPath).pipe(Effect.orElseSucceed(() => ""));

  if (now === head) {
    yield* restoreAppWrittenFiles(repoPath, yielded);

    return;
  }

  // Abort didn't land: the branch is still mid-replay, so don't claim
  // upstream was taken and don't pop a stash onto a rebase in progress
  if (
    (!rebaseBefore && (yield* rebaseInProgress(repoPath))) ||
    (!mergeBefore && (yield* gitFileExists(repoPath, "MERGE_HEAD")))
  ) {
    for (const change of yielded)
      yield* log.warn(
        `${change.file}: the pull didn't happen and this machine's change couldn't be put back`,
      );

    return;
  }

  yield* reportTaken;
});

/**
 * Fast-forward a repository without stashing local work, besides files an app
 * writes (see {@link yieldAppWrittenFiles}). An upstream that was
 * rewritten is followed with {@link followRewrittenUpstream}, which keeps only
 * the commits made here; other local commits are left alone, so the pull
 * fails. When the fast-forward and that replay both fail, or the pull is
 * interrupted before the branch moves, app-written files are put back (see
 * {@link restoreAppWrittenFiles}): they were only set aside so the incoming
 * commits could land. An interrupted rebase is aborted first, because it
 * detaches HEAD before the branch moves (see {@link settleInterruptedPull}).
 * Returns true only when the pull succeeds, and None when
 * the network fetch timed out, so the caller can retry it like a pull that ran
 * out of time. The fetch runs first through
 * {@link gitRemoteOutput}, so it is prompt-free and retried after transient
 * connection failures. It fetches a submodule only when the incoming commits
 * move its pin, and the submodule update fetches any pinned commit still
 * missing. Timeout and retry of the whole pull are owned by the caller
 * (see `safePull` in the update flow), which holds the
 * per-repo context needed to report and retry.
 */
export function gitPullFastForward(
  repoPath: string,
): Effect.Effect<
  Option.Option<boolean>,
  never,
  CommandExecutor | FileSystem.FileSystem | Launcher | OutputLog
> {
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

    if (submodulesClean !== 0) return Option.some(false);

    // Fetching every submodule on every pull can pull a large one's whole
    // history again (a shallow vendored frontend is ~200 MB) and overrun the
    // fetch timeout, even when the pull doesn't move its pin.
    const fetchError = yield* gitRemoteOutput(
      ["fetch", "--quiet", "--recurse-submodules=on-demand", "--jobs=8"],
      { cwd: repoPath },
      PULL_FETCH_TIMEOUT,
    ).pipe(
      Effect.as(null),
      Effect.catch((error) => Effect.succeed(error.message)),
    );

    if (fetchError) {
      yield* log.warn(fetchError);

      return isRemoteTimeout(fetchError) ? Option.none() : Option.some(false);
    }

    const head = yield* gitHead(repoPath).pipe(Effect.orElseSucceed(() => ""));
    const yielded = yield* yieldAppWrittenFiles(repoPath);

    const reportTaken = Effect.forEach(
      yielded,
      (change) =>
        change.action === "checkout"
          ? log.info(
              change.volatileOnly
                ? `${change.file}: only volatile fields differed here; took upstream's`
                : `${change.file}: this machine's change is already upstream`,
            )
          : log.warn(
              `${change.file}: took upstream's; this machine's change is in git stash`,
            ),
      { discard: true },
    );

    const rebaseBefore = yield* rebaseInProgress(repoPath);
    const mergeBefore = yield* gitFileExists(repoPath, "MERGE_HEAD");

    const landed = yield* Effect.gen(function* () {
      const merged = yield* launcher
        .stream("git merge --quiet --ff-only --no-autostash --no-edit '@{u}'", {
          cwd: repoPath,
        })
        .pipe(Effect.orElseSucceed(() => 1));

      return (
        merged === 0 ||
        (yield* followRewrittenUpstream(repoPath).pipe(
          Effect.orElseSucceed(() => false),
        ))
      );
    }).pipe(
      // The caller's timeout interrupts here. A rebase detaches HEAD before
      // the branch moves, so abort that replay before deciding it finished.
      Effect.onInterrupt(() =>
        settleInterruptedPull(
          repoPath,
          head,
          yielded,
          rebaseBefore,
          mergeBefore,
          reportTaken,
        ),
      ),
    );

    if (!landed) {
      yield* restoreAppWrittenFiles(repoPath, yielded);

      return Option.some(false);
    }

    yield* reportTaken;

    const exitCode = yield* launcher
      .stream(
        "git submodule --quiet sync --recursive && GIT_TERMINAL_PROMPT=0 git submodule --quiet update --init --recursive --checkout --jobs=8",
        { cwd: repoPath },
      )
      .pipe(Effect.orElseSucceed(() => 1));

    return Option.some(exitCode === 0);
  });
}

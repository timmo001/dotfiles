/**
 * @file Shared git commit and push primitives used by every dot committer.
 *
 * The `dot git commit` gateway, the skill-update and private-package flows,
 * and the repo-notes writer all go through these helpers so staging, the safe
 * rebase-then-push, and `--force-with-lease` on amend behave identically no
 * matter who commits. Callers choose {@link GitIo} `inherit` to stream git's
 * own output to the terminal, or `capture` when the surrounding process emits
 * structured output that raw git text must not corrupt (the repo-notes JSON).
 */

import { Effect, FileSystem } from "effect";
import {
  restoreLeftAutostash,
  settleAutostashConflicts,
  stashHead,
} from "../lib/appWrittenResolve.js";
import {
  gitExitCode,
  gitInheritExitCode,
  gitOutput,
  gitRequired,
  rebaseInProgress,
} from "../lib/git.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { resolvePushRemote } from "./remotes.js";

/**
 * Whether a git subprocess inherits the terminal's stdio or has its output
 * captured. CLI committers inherit so the user sees git's own progress; the
 * repo-notes writer captures so git output never leaks into the structured
 * output it returns to OpenCode.
 */
export type GitIo = "inherit" | "capture";

/** A git command's outcome expressed as a value, never a failed Effect. */
export interface GitStepResult {
  /** Whether the command exited zero. */
  readonly ok: boolean;
  /** Trimmed captured output; empty under {@link GitIo} `inherit`. */
  readonly text: string;
  /** Failure message when {@link GitStepResult.ok} is false. */
  readonly error?: string;
}

/** Read a git command's trimmed stdout, resolving to "" on any failure. */
function readGitIn(
  cwd: string | undefined,
  args: readonly string[],
): Effect.Effect<string, never, CommandExecutor> {
  return gitOutput(args, cwd ? { cwd } : undefined).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );
}

/** Run a git command under the chosen {@link GitIo}, capturing failures as a value. */
function runStep(
  cwd: string | undefined,
  args: readonly string[],
  io: GitIo,
): Effect.Effect<GitStepResult, never, CommandExecutor> {
  const opts = cwd ? { cwd } : undefined;

  if (io === "capture") {
    return gitOutput(args, opts).pipe(
      Effect.map((text): GitStepResult => ({ ok: true, text: text.trim() })),
      Effect.catch((error) =>
        Effect.succeed<GitStepResult>({
          ok: false,
          text: "",
          error: error.message,
        }),
      ),
    );
  }

  return gitRequired(args, opts).pipe(
    Effect.map((): GitStepResult => ({ ok: true, text: "" })),
    Effect.catch((error) =>
      Effect.succeed<GitStepResult>({
        ok: false,
        text: "",
        error: error.message,
      }),
    ),
  );
}

/** Whether the index holds staged changes (`git diff --cached --quiet`). */
export function hasStagedChanges(
  cwd?: string,
): Effect.Effect<boolean, never, CommandExecutor> {
  return gitExitCode(
    ["diff", "--cached", "--quiet"],
    cwd ? { cwd } : undefined,
  ).pipe(Effect.map((code) => code !== 0));
}

/**
 * Ensure `cwd` is a git worktree, running `git init` when it is not. Used to
 * bootstrap a notes vault that has never been initialised.
 */
export function ensureRepo(
  cwd?: string,
): Effect.Effect<GitStepResult, never, CommandExecutor> {
  return Effect.gen(function* () {
    const inside = yield* readGitIn(cwd, [
      "rev-parse",
      "--is-inside-work-tree",
    ]);

    if (inside === "true") return { ok: true, text: "" };

    return yield* runStep(cwd, ["init"], "capture");
  });
}

/** How to stage before committing: everything, or a set of pathspecs. */
export type StageSpec =
  | { readonly mode: "all" }
  | { readonly mode: "paths"; readonly paths: readonly string[] };

/** Stage changes with `git add`, capturing failures as a {@link GitStepResult}. */
export function stageIn(
  spec: StageSpec,
  opts?: { readonly cwd?: string; readonly io?: GitIo },
): Effect.Effect<GitStepResult, never, CommandExecutor> {
  if (spec.mode === "paths" && spec.paths.length === 0) {
    return Effect.succeed({ ok: true, text: "" });
  }

  const args =
    spec.mode === "all" ? ["add", "-A"] : ["add", "--", ...spec.paths];

  return runStep(opts?.cwd, args, opts?.io ?? "inherit");
}

/** A commit request against a single repository. */
export interface CommitStep {
  /** Repository working directory; defaults to the process cwd. */
  readonly cwd?: string;
  /** Commit subject; omit with {@link CommitStep.amend} to keep HEAD's message. */
  readonly message?: string;
  /** Pathspecs to scope the commit to (`git commit -- <paths>`). */
  readonly paths?: readonly string[];
  /** Rewrite HEAD via `git commit --amend` instead of a new commit. */
  readonly amend?: boolean;
  /** Pass `--no-verify` to skip commit hooks. */
  readonly noVerify?: boolean;
  /** Inherit git output or capture it; defaults to `inherit`. */
  readonly io?: GitIo;
  /**
   * When set, a non-amend commit with nothing staged resolves to
   * {@link CommitOutcome.committed} `false` instead of failing.
   */
  readonly tolerateEmpty?: boolean;
}

/** The result of a {@link commitIn} call. */
export interface CommitOutcome {
  /** Whether the commit step completed without a real error. */
  readonly ok: boolean;
  /** Whether a commit was actually created (false when nothing was staged). */
  readonly committed: boolean;
  /** Captured commit output; empty under {@link GitIo} `inherit`. */
  readonly text: string;
  /** Failure message when {@link CommitOutcome.ok} is false. */
  readonly error?: string;
}

/**
 * Commit already-staged changes (or an explicit `paths` scope) with the shared
 * argument layout: optional `--amend`, `-m <message>` or `--no-edit`, optional
 * `--no-verify`, and a trailing pathspec. With {@link CommitStep.tolerateEmpty}
 * a non-amend commit that has nothing staged returns `committed: false` rather
 * than failing, matching the pre-commit `git diff --cached --quiet` check the
 * CLI committers already run.
 */
export function commitIn(
  step: CommitStep,
): Effect.Effect<CommitOutcome, never, CommandExecutor> {
  const io = step.io ?? "inherit";

  return Effect.gen(function* () {
    if (step.tolerateEmpty && !step.amend) {
      const staged = yield* hasStagedChanges(step.cwd);

      if (!staged)
        return { ok: true, committed: false, text: "nothing to commit" };
    }

    const args = [
      "commit",
      ...(step.amend ? ["--amend"] : []),
      ...(step.message !== undefined ? ["-m", step.message] : ["--no-edit"]),
      ...(step.noVerify ? ["--no-verify"] : []),
      ...(step.paths && step.paths.length > 0 ? ["--", ...step.paths] : []),
    ];

    const result = yield* runStep(step.cwd, args, io);

    return result.ok
      ? { ok: true, committed: true, text: result.text }
      : { ok: false, committed: false, text: result.text, error: result.error };
  });
}

/** A {@link commitIn} request limited to an explicit set of pathspecs. */
export interface ScopedCommitStep extends Omit<
  CommitStep,
  "paths" | "tolerateEmpty"
> {
  /** Pathspecs, relative to {@link CommitStep.cwd}, that make up the commit. */
  readonly paths: readonly string[];
}

/** Pathspec that matches a repository-root-relative path exactly. */
const topLiteral = (path: string) => `:(top,literal)${path}`;

/** Split NUL-terminated git output into its non-empty fields. */
const splitNul = (output: string) =>
  output.split("\0").filter((field) => field.length > 0);

/**
 * Staged paths, root-relative, plus the path pairs git detects as renames and
 * the rename targets whose staged content is unchanged from their source.
 */
interface StagedIndex {
  readonly paths: ReadonlySet<string>;
  readonly renames: readonly (readonly [string, string])[];
  readonly pureRenames: ReadonlySet<string>;
}

/** Read the staged set with `git diff --cached --raw -z -M`. */
function readStagedIndex(
  cwd: string | undefined,
): Effect.Effect<StagedIndex, never, CommandExecutor> {
  return Effect.gen(function* () {
    const fields = splitNul(
      yield* readGitIn(cwd, [
        "diff",
        "--cached",
        "--raw",
        "--no-abbrev",
        "-z",
        "-M",
      ]),
    );

    const paths = new Set<string>();
    const renames: (readonly [string, string])[] = [];
    const pureRenames = new Set<string>();

    for (let index = 0; index < fields.length;) {
      const [srcMode, dstMode, srcOid, dstOid, status = ""] = (
        fields[index] ?? ""
      )
        .replace(/^:/, "")
        .split(" ");

      if (status.startsWith("R") || status.startsWith("C")) {
        const from = fields[index + 1];
        const to = fields[index + 2];

        if (from !== undefined && to !== undefined) {
          if (status.startsWith("R")) {
            paths.add(from);
            renames.push([from, to]);

            if (srcMode === dstMode && srcOid === dstOid) pureRenames.add(to);
          }

          paths.add(to);
        }

        index += 3;
      } else {
        const path = fields[index + 1];

        if (path !== undefined) paths.add(path);
        index += 2;
      }
    }

    return { paths, renames, pureRenames };
  });
}

/** Root-relative staged paths matching `pathspecs`, without rename pairing. */
function stagedMatching(
  cwd: string | undefined,
  pathspecs: readonly string[],
): Effect.Effect<readonly string[], never, CommandExecutor> {
  return readGitIn(cwd, [
    "diff",
    "--cached",
    "--name-only",
    "-z",
    "--no-renames",
    "--",
    ...pathspecs,
  ]).pipe(Effect.map(splitNul));
}

/**
 * Stage each scoped pathspec without disturbing what is already staged. A
 * pathspec with nothing staged is added as a whole, exactly as before. A
 * pathspec that already matches staged entries (deletions, renames, partially
 * staged files) keeps those entries as they are, and only its changed files
 * that are not staged at all are added. A rename staged with unchanged content
 * (`git mv`) carries no partial staging, so later edits to it are added too.
 */
function stageScope(
  cwd: string | undefined,
  top: string,
  paths: readonly string[],
  io: GitIo,
): Effect.Effect<GitStepResult, never, CommandExecutor> {
  return Effect.gen(function* () {
    const { paths: staged, pureRenames } = yield* readStagedIndex(cwd);

    for (const path of paths) {
      if ((yield* stagedMatching(cwd, [path])).length === 0) {
        const added = yield* runStep(cwd, ["add", "--", path], io);

        if (!added.ok) return added;
        continue;
      }

      const unstaged = [
        ...new Set(
          splitNul(
            yield* readGitIn(cwd, [
              "ls-files",
              "-z",
              "--full-name",
              "--modified",
              "--others",
              "--exclude-standard",
              "--",
              path,
            ]),
          ),
        ),
      ].filter((file) => !staged.has(file) || pureRenames.has(file));

      if (unstaged.length === 0) continue;

      const added = yield* runStep(
        top,
        ["add", "--", ...unstaged.map(topLiteral)],
        io,
      );

      if (!added.ok) return added;
    }

    return { ok: true, text: "" };
  });
}

/**
 * Commit exactly the scoped paths while leaving every other staged entry
 * staged. Scoped paths are staged by {@link stageScope}; staged entries outside
 * the scope (keeping both sides of a staged rename together) have their index
 * entries saved, are unstaged for a plain `git commit` of the prepared index,
 * and are written back afterwards, whether the commit succeeds, fails, or is
 * interrupted. Restoring the saved blobs rather than re-adding worktree files
 * keeps partially staged content intact.
 */
export function commitScopedIn(
  step: ScopedCommitStep,
): Effect.Effect<CommitOutcome, never, CommandExecutor> {
  const io = step.io ?? "inherit";

  return Effect.gen(function* () {
    const failed = (error: string): CommitOutcome => ({
      ok: false,
      committed: false,
      text: "",
      error,
    });

    const top = yield* readGitIn(step.cwd, ["rev-parse", "--show-toplevel"]);

    if (!top) return failed("Not inside a git work tree.");
    const staged = yield* stageScope(step.cwd, top, step.paths, io);

    if (!staged.ok) return failed(staged.error ?? "git add failed");
    const index = yield* readStagedIndex(top);
    const scope = new Set(yield* stagedMatching(step.cwd, step.paths));

    for (const [from, to] of index.renames) {
      if (scope.has(from) || scope.has(to)) {
        scope.add(from);
        scope.add(to);
      }
    }

    const others = [...index.paths].filter((path) => !scope.has(path));
    const commitStep: CommitStep = { ...step, paths: undefined };

    if (others.length === 0) return yield* commitIn(commitStep);

    const saved = splitNul(
      yield* readGitIn(top, [
        "ls-files",
        "-s",
        "-z",
        "--",
        ...others.map(topLiteral),
      ]),
    ).flatMap((line) => {
      const match = /^(\d+) ([0-9a-f]+) (\d)\t(.+)$/s.exec(line);

      return match
        ? [
            {
              mode: match[1] ?? "",
              oid: match[2] ?? "",
              stage: match[3] ?? "",
              path: match[4] ?? "",
            },
          ]
        : [];
    });

    if (saved.some((entry) => entry.stage !== "0")) {
      return failed(
        "Cannot scope a commit while the index has unresolved conflicts.",
      );
    }

    const savedPaths = new Set(saved.map((entry) => entry.path));
    const removed = others.filter((path) => !savedPaths.has(path));

    const restore = Effect.gen(function* () {
      const results: GitStepResult[] = [];

      if (saved.length > 0) {
        results.push(
          yield* runStep(
            top,
            [
              "update-index",
              "--add",
              ...saved.flatMap((entry) => [
                "--cacheinfo",
                `${entry.mode},${entry.oid},${entry.path}`,
              ]),
            ],
            "capture",
          ),
        );
      }

      if (removed.length > 0) {
        results.push(
          yield* runStep(
            top,
            ["update-index", "--force-remove", "--", ...removed],
            "capture",
          ),
        );
      }

      return results.find((result) => !result.ok);
    });

    const outcome = yield* Effect.gen(function* () {
      const reset = yield* runStep(
        top,
        ["reset", "-q", "--", ...others.map(topLiteral)],
        "capture",
      );

      if (!reset.ok) return failed(reset.error ?? "git reset failed");

      return yield* commitIn(commitStep);
    }).pipe(Effect.onInterrupt(() => restore));

    const restoreFailure = yield* restore;

    if (!restoreFailure) return outcome;

    return {
      ...outcome,
      ok: false,
      error: `Could not restore staged files outside the commit scope (${others.join(", ")}): ${restoreFailure.error ?? "git update-index failed"}`,
    };
  });
}

/** Options for {@link pushBranch}. */
export interface PushOptions {
  /** Repository working directory; defaults to the process cwd. */
  readonly cwd?: string;
  /** Push a rewritten HEAD with `--force-with-lease` instead of rebasing first. */
  readonly amend?: boolean;
  /** Inherit git output or capture it; defaults to `inherit`. */
  readonly io?: GitIo;
}

/** The result of a {@link pushBranch} call. */
export interface PushOutcome {
  /** Whether the push completed. */
  readonly ok: boolean;
  /** Human summary of what was pushed, e.g. `Pushed to origin/main`. */
  readonly message: string;
  /** Failure message when {@link PushOutcome.ok} is false. */
  readonly error?: string;
  /** Whether the failure was a rebase conflict, which left the local commit unpushed; a pull that couldn't reach the remote isn't. */
  readonly rebaseFailed?: boolean;
  /** The upstream commit a push to the upstream went on top of, else empty. */
  readonly onto?: string;
}

/**
 * Rebase the current branch onto its upstream, or onto `from` (a remote and
 * branch) when it pushes elsewhere, before pushing so a remote that moved ahead
 * fast-forwards instead of rejecting the push. Keeps merge commits
 * (`--rebase=merges`): a plain rebase flattens a branch that merged another
 * branch into rewritten copies of every merged commit, even when the remote
 * hasn't moved. Autostashes so a
 * scoped commit that left other edits behind still rebases. On any failure it
 * aborts the rebase and puts back an autostash the pull kept (see
 * {@link restoreLeftAutostash}) to restore the pre-pull state, and reports an
 * error, keeping the local commit for manual integration. Never force-pushes.
 */
function rebaseBeforePush(
  cwd: string | undefined,
  io: GitIo,
  from: readonly string[] = [],
): Effect.Effect<
  GitStepResult & { readonly conflict?: boolean },
  never,
  CommandExecutor | FileSystem.FileSystem
> {
  const opts = cwd ? { cwd } : undefined;
  const run = io === "inherit" ? gitInheritExitCode : gitExitCode;

  return Effect.gen(function* () {
    const stashBefore = yield* stashHead(cwd);

    const code = yield* run(
      ["pull", "--rebase=merges", "--autostash", "--no-edit", ...from],
      opts,
    );

    if (code === 0) {
      // An autostash that didn't re-apply leaves conflict markers in an
      // app-written file; settle those by their settings before pushing
      yield* settleAutostashConflicts(cwd);

      return { ok: true, text: "" };
    }

    // A rebase that stopped on a conflict is still in progress; a pull that
    // couldn't reach the remote never started one. REBASE_HEAD can be left
    // over from an earlier rebase that finished, so it doesn't tell them apart
    const conflict = yield* rebaseInProgress(cwd ?? process.cwd());

    if (conflict) yield* run(["rebase", "--abort"], opts);

    // A pull that stashed and then couldn't start its rebase keeps the stash
    yield* restoreLeftAutostash(cwd, stashBefore);

    const source =
      from.length > 0
        ? from.join("/").replace("refs/heads/", "")
        : "the upstream";

    const command = ["git pull --rebase=merges", ...from].join(" ");

    return {
      ok: false,
      text: "",
      conflict,
      error: conflict
        ? `Could not rebase on ${source} before pushing; aborted the rebase and kept your local commit. Integrate the remote changes manually with ${command}, then push.`
        : `Could not pull ${source} before pushing; kept your local commit to push another time.`,
    };
  });
}

/** Where a push of the current branch goes, shared by the real and dry runs. */
type PushPlan =
  /** Git would push to the upstream, so rebase on it first. */
  | { readonly kind: "upstream"; readonly upstream: string }
  /** Git would push somewhere else than the upstream. */
  | {
      readonly kind: "elsewhere";
      readonly remote: string;
      /** The full remote ref, such as `refs/heads/main`. */
      readonly ref: string;
      /** Whether it has a remote-tracking ref to rebase on. */
      readonly tracked: boolean;
    }
  /** No upstream yet, so publish the branch and set one. */
  | { readonly kind: "new"; readonly remote: string }
  | { readonly kind: "refused"; readonly error: string };

/** Resolve where `branch`, the checked-out branch, would be pushed. */
function resolvePushPlan(
  cwd: string | undefined,
  branch: string,
): Effect.Effect<PushPlan, never, CommandExecutor> {
  return Effect.gen(function* () {
    const upstream = yield* readGitIn(cwd, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{upstream}",
    ]);

    if (!upstream) {
      const remote =
        (yield* readGitIn(cwd, [
          "config",
          "--get",
          `branch.${branch}.pushRemote`,
        ])) ||
        (yield* readGitIn(cwd, ["config", "--get", "remote.pushDefault"])) ||
        resolvePushRemote(yield* readGitIn(cwd, ["remote"]));

      return { kind: "new", remote };
    }

    const readDestination = (overrides: readonly string[]) =>
      readGitIn(cwd, [
        ...overrides,
        "for-each-ref",
        "--format=%(push)%00%(push:remotename)%00%(push:remoteref)%00%(upstream:remotename)%00%(upstream:remoteref)",
        `refs/heads/${branch}`,
      ]).pipe(Effect.map((output) => output.split("\0")));

    let mode =
      (yield* readGitIn(cwd, ["config", "--get", "push.default"])) || "simple";

    let fields = yield* readDestination([]);

    // Pushing to another remote than the one it pulls from, `simple` acts as
    // `current`, but `%(push)` stays empty unless git is asked that way
    if (mode === "simple" && fields[1] !== fields[3]) {
      mode = "current";
      fields = yield* readDestination(["-c", "push.default=current"]);
    }

    const [
      tracking = "",
      remote = "",
      mappedRef = "",
      upstreamRemote = "",
      upstreamRef = "",
    ] = fields;

    // `%(push:remoteref)` is only filled by a `remote.<name>.push` refspec
    const ref =
      mappedRef ||
      (mode === "upstream" || mode === "tracking"
        ? upstreamRef
        : `refs/heads/${branch}`);

    const isUpstream = remote === upstreamRemote && ref === upstreamRef;

    // The remote is `.` when the branch tracks a local one, so a push would
    // never leave the machine. `current`, `matching` and a `push` refspec always
    // have a destination, even when the fetch refspec leaves it without a
    // remote-tracking ref; `nothing` has none without a `push` refspec
    const hasDestination =
      remote !== "." &&
      (mappedRef !== "" ||
        (mode !== "nothing" &&
          (isUpstream ||
            tracking !== "" ||
            mode === "current" ||
            mode === "matching")));

    if (!hasDestination) {
      const publishTo =
        remote === "."
          ? resolvePushRemote(yield* readGitIn(cwd, ["remote"]))
          : remote;

      return {
        kind: "refused",
        error: `${branch} tracks ${upstream} and git has no push destination for it (push.default=${mode}), so nothing was rebased or pushed. Run git push ${upstreamRemote} HEAD:${upstreamRef.replace("refs/heads/", "")} to land it there, or git push -u ${publishTo} ${branch} to publish the branch.`,
      };
    }

    if (isUpstream) return { kind: "upstream", upstream };

    return {
      kind: "elsewhere",
      remote,
      ref,
      tracked:
        tracking !== "" &&
        (yield* readGitIn(cwd, [
          "rev-parse",
          "--verify",
          "--quiet",
          tracking,
        ])) !== "",
    };
  });
}

/**
 * Push the current branch where git would (see {@link resolvePushPlan}). A
 * normal commit rebases first (see {@link rebaseBeforePush}) so a moved-ahead
 * remote fast-forwards: onto the upstream when that is the destination,
 * otherwise onto the destination branch if it exists. An amend force-pushes
 * with `--force-with-lease` instead. Without an upstream it sets one via `-u`.
 * Never runs a plain (leaseless) force-push. Failures are returned as
 * {@link PushOutcome}, so callers decide whether a failed push is fatal (the
 * gateway) or best-effort (the notes writer).
 */
export function pushBranch(
  options: PushOptions = {},
): Effect.Effect<PushOutcome, never, CommandExecutor | FileSystem.FileSystem> {
  const { cwd, amend = false, io = "inherit" } = options;

  return Effect.gen(function* () {
    const branch = yield* readGitIn(cwd, ["branch", "--show-current"]);

    if (!branch) {
      return {
        ok: false,
        message: "",
        error: "Cannot push from a detached HEAD.",
      };
    }

    const plan = yield* resolvePushPlan(cwd, branch);

    if (plan.kind === "refused")
      return { ok: false, message: "", error: plan.error };

    let onto = "";

    // Only an upstream rebase sets `rebaseFailed`: callers settle it against
    // `@{upstream}`, which would rewrite commits pushed to another branch
    if (
      !amend &&
      plan.kind !== "new" &&
      (plan.kind !== "elsewhere" || plan.tracked)
    ) {
      const rebased = yield* rebaseBeforePush(
        cwd,
        io,
        plan.kind === "elsewhere" ? [plan.remote, plan.ref] : [],
      );

      if (!rebased.ok)
        return {
          ok: false,
          message: "",
          error: rebased.error,
          rebaseFailed: plan.kind === "upstream" && rebased.conflict === true,
        };

      // Read after the pull, which may take in more than the caller fetched
      if (plan.kind === "upstream")
        onto = yield* readGitIn(cwd, ["rev-parse", "@{upstream}"]);
    }

    const lease = amend ? ["--force-with-lease"] : [];

    const pushed = yield* runStep(
      cwd,
      ["push", ...lease, ...planArgs(plan, branch)],
      io,
    );

    return pushed.ok
      ? {
          ok: true,
          message: `${amend ? "Force-pushed (with lease)" : "Pushed"} to ${planTarget(plan, branch)}`,
          onto,
        }
      : { ok: false, message: "", error: pushed.error };
  });
}

/** What follows `git push` to reach the planned destination. */
function planArgs(
  plan: Exclude<PushPlan, { readonly kind: "refused" }>,
  branch: string,
): readonly string[] {
  switch (plan.kind) {
    // A plain push already goes to the upstream
    case "upstream":
      return [];
    case "elsewhere":
      return [plan.remote, `refs/heads/${branch}:${plan.ref}`];
    case "new":
      // Spelled out, or a `remote.<name>.push` refspec would rename it
      return ["-u", plan.remote, `refs/heads/${branch}:refs/heads/${branch}`];
  }
}

/** How a push destination reads in output. */
function planTarget(
  plan: Exclude<PushPlan, { readonly kind: "refused" }>,
  branch: string,
): string {
  switch (plan.kind) {
    case "upstream":
      return plan.upstream;
    case "elsewhere":
      return `${plan.remote}/${plan.ref.replace("refs/heads/", "")}`;
    case "new":
      return `${plan.remote}/${branch} (new upstream)`;
  }
}

/** Where the current branch would push to, for a dry-run preview. */
export type PushTarget =
  | {
      readonly ok: true;
      /** Human description of the push destination. */
      readonly target: string;
      /** Whether a real push that isn't an amend would rebase first. */
      readonly pulls: boolean;
    }
  | {
      readonly ok: false;
      /** Why a real push would be refused. */
      readonly error: string;
    };

/** Resolve where the current branch would push and whether it rebases first. */
export function describePushTarget(
  cwd?: string,
): Effect.Effect<PushTarget, never, CommandExecutor> {
  return Effect.gen(function* () {
    const branch = yield* readGitIn(cwd, ["branch", "--show-current"]);

    if (!branch) {
      const remote = resolvePushRemote(yield* readGitIn(cwd, ["remote"]));

      return {
        ok: true,
        target: `${remote}/(detached) (new upstream)`,
        pulls: false,
      };
    }

    const plan = yield* resolvePushPlan(cwd, branch);

    if (plan.kind === "refused") return { ok: false, error: plan.error };

    return {
      ok: true,
      target: planTarget(plan, branch),
      pulls:
        plan.kind === "upstream" || (plan.kind === "elsewhere" && plan.tracked),
    };
  });
}

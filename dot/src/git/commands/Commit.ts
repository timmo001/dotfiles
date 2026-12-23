import { relative, resolve } from "node:path";
import type { GitHub } from "@timmo001/effect-gh";
import { Effect, FileSystem, Schema } from "effect";
import { gitOutput } from "../../lib/git.js";
import { pushAppWrittenChanges } from "../../lib/appWrittenPush.js";
import { plural } from "../../lib/runSummary.js";
import { CommandExecutor } from "../../services/CommandExecutor.js";
import { Config } from "../../services/Config.js";
import { OutputLog } from "../../services/OutputLog.js";
import { normalizeGitHubSlug } from "../../services/GitConfig.js";
import { GitStaging } from "../services/GitStaging.js";
import { parseDefaultBranch } from "../remotes.js";
import { describePushTarget, pushBranch } from "../committer.js";
import { handToShepherd } from "../shepherdHandoff.js";
import { keepingIndex } from "../keepIndex.js";
import { handleCommandError, formatCommandError, writeText } from "./rows.js";
import {
  agentOxlintChangedFindings,
  type AgentOxlintChangeScope,
  formatAgentOxlintFinding,
} from "../../commands/AgentOxlint.js";

/**
 * Soft length threshold for a commit subject. Subjects longer than this warn on
 * stderr but still commit. Derived from the maintainer's hand-written commit
 * history (median 38, p90 62), nudging toward the concise end without blocking
 * legitimate descriptive subjects.
 */
export const COMMIT_SUBJECT_SOFT = 60;

/**
 * Hard length limit for a commit subject. Subjects longer than this are
 * rejected. Set well above the maintainer's p99 (86) so it only stops runaway
 * multi-clause subjects, not normal commits.
 */
export const COMMIT_SUBJECT_MAX = 120;

/** Result of validating a commit subject against the message guards. */
export interface CommitMessageCheck {
  /** Whether the subject passed every hard guard. */
  readonly ok: boolean;
  /** Normalised (trimmed) subject to commit with. */
  readonly subject: string;
  /** Hard-guard failures that block the commit. */
  readonly errors: readonly string[];
  /** Soft-guard notes that warn but do not block. */
  readonly warnings: readonly string[];
}

/**
 * Characters rejected in a commit subject, with the guidance shown when one is
 * found. The maintainer's writing style forbids em- and en-dashes (and their
 * longer typographic cousins) as sentence punctuation; a hyphen is the
 * replacement.
 */
const FORBIDDEN_CHARACTERS: readonly {
  readonly char: string;
  readonly label: string;
}[] = [
  { char: "\u2014", label: "em-dash (\u2014)" },
  { char: "\u2013", label: "en-dash (\u2013)" },
  { char: "\u2015", label: "horizontal bar (\u2015)" },
  { char: "\u2012", label: "figure dash (\u2012)" },
  { char: "\u2E3A", label: "two-em dash (\u2E3A)" },
  { char: "\u2E3B", label: "three-em dash (\u2E3B)" },
  { char: "\uFE58", label: "small em-dash (\uFE58)" },
];

/** Curly/smart quotes that should be plain straight quotes in a subject. */
const SMART_QUOTES = /[\u2018\u2019\u201C\u201D]/;

/** Two or more consecutive spaces, usually an accidental double space. */
const DOUBLE_SPACE = / {2,}/;

/** A git remote and its normalised GitHub `owner/repo` slug, if any. */
export interface RemoteRef {
  /** Remote name, e.g. `origin` or `upstream`. */
  readonly name: string;
  /** Normalised `owner/repo` slug, or null when not a GitHub remote. */
  readonly slug: string | null;
}

/** Parse distinct remote names and slugs, preserving different push targets. */
export function parseRemotes(remoteVerbose: string): readonly RemoteRef[] {
  const remotes = new Map<string, RemoteRef>();

  for (const line of remoteVerbose.split("\n")) {
    const [name, url] = line.trim().split(/\s+/);

    if (!name || !url) continue;

    const slug = normalizeGitHubSlug(url);
    remotes.set(`${name}\0${slug}`, { name, slug });
  }

  return [...remotes.values()];
}

/**
 * Return the `owner/repo` slug of a remote owned by someone outside the user's
 * `dot.owner` allowlist, marking the repo as one to PR to rather than commit to
 * directly. This catches both a direct clone of someone else's repo (foreign
 * `origin`) and a fork kept for upstream PRs (foreign `upstream`). Prefers
 * `upstream`, then `origin`, then any other remote. Returns null when every
 * remote is the user's own (including a takeover fork with no foreign remote)
 * or when no owners are configured, keeping the guard opt-in. Pure.
 */
export function foreignRemoteSlug(
  remotes: readonly RemoteRef[],
  myOwners: readonly string[],
): string | null {
  if (myOwners.length === 0) return null;
  const mine = new Set(myOwners.map((owner) => owner.toLowerCase()));

  const isForeign = (remote: RemoteRef): boolean =>
    remote.slug !== null &&
    !mine.has((remote.slug.split("/")[0] ?? "").toLowerCase());

  const foreign =
    remotes.find((remote) => remote.name === "upstream" && isForeign(remote)) ??
    remotes.find((remote) => remote.name === "origin" && isForeign(remote)) ??
    remotes.find(isForeign);

  return foreign?.slug ?? null;
}

/** Inputs for the base-branch guard, all pre-resolved. */
export interface BaseBranchGuardInput {
  /** Fetch and push remote identities. */
  readonly remotes: readonly RemoteRef[];
  /** Owners controlled by the user, from `dot.owner`. */
  readonly myOwners: readonly string[];
  /** Current branch name (empty when detached). */
  readonly branch: string;
  /** The repo's resolved base/default branch, or null when unresolved. */
  readonly baseBranch: string | null;
  /** Exact maintenance branch explicitly configured in this repository. */
  readonly maintainedForkBranch: string | null;
}

/**
 * Return a rejection reason when the commit targets the base branch of a repo
 * the user does not own, otherwise null. Working directly on the base branch of
 * someone else's repo, including a fork kept for upstream PRs, is refused; use a
 * feature branch. An explicitly configured maintained-fork branch is allowed
 * only when every origin target belongs to the user. Pure and side-effect free.
 */
export function branchProtectionError(
  input: BaseBranchGuardInput,
): string | null {
  const foreignSlug = foreignRemoteSlug(input.remotes, input.myOwners);

  if (!foreignSlug || !input.branch || !input.baseBranch) return null;

  if (input.branch.toLowerCase() !== input.baseBranch.toLowerCase()) {
    return null;
  }

  if (input.maintainedForkBranch === input.branch) {
    const origins = input.remotes.filter((remote) => remote.name === "origin");

    if (
      origins.length > 0 &&
      origins.every(
        (remote) =>
          remote.slug !== null &&
          input.myOwners.some(
            (owner) =>
              owner.toLowerCase() === remote.slug?.split("/")[0]?.toLowerCase(),
          ),
      )
    ) {
      return null;
    }
  }

  return `Refusing to commit to base branch '${input.branch}' of ${foreignSlug}: do not work on the base branch of a repo you do not own. Use a feature branch.`;
}

/**
 * Validate a commit subject against the maintainer's style guards: single line,
 * non-empty, no forbidden punctuation, no trailing full stop, and within the
 * length limits. Conventional Commit prefixes are intentionally left alone so
 * the gateway works in repos that use them. Pure and side-effect free.
 */
export function validateCommitMessage(raw: string): CommitMessageCheck {
  const subject = raw.trim();
  const errors: string[] = [];
  const warnings: string[] = [];

  if (subject.length === 0) {
    return {
      ok: false,
      subject,
      errors: ["Commit message is empty."],
      warnings,
    };
  }

  if (/[\r\n]/.test(subject)) {
    errors.push(
      "Commit message must be a single line: one concise subject, no body.",
    );
  }

  // Any Unicode control character (C0, DEL or C1); line breaks are refused
  // above as a multi-line message.
  if (/[^\P{Cc}\r\n]/u.test(subject)) {
    errors.push("Commit subject must not contain tabs or control characters.");
  }

  for (const { char, label } of FORBIDDEN_CHARACTERS) {
    if (subject.includes(char)) {
      errors.push(`Commit subject must not contain an ${label}; use a hyphen.`);
    }
  }

  if (subject.endsWith(".")) {
    errors.push("Commit subject must not end with a full stop.");
  }

  // Count Unicode code points so the limit reflects visible characters.
  const length = Array.from(subject).length;

  if (length > COMMIT_SUBJECT_MAX) {
    errors.push(
      `Commit subject is ${length} characters; keep it under ${COMMIT_SUBJECT_MAX}.`,
    );
  } else if (length > COMMIT_SUBJECT_SOFT) {
    warnings.push(
      `Commit subject is ${length} characters; aim for ${COMMIT_SUBJECT_SOFT} or fewer.`,
    );
  }

  if (SMART_QUOTES.test(subject)) {
    warnings.push("Commit subject uses curly quotes; prefer straight quotes.");
  }

  if (subject.includes("\u00A0")) {
    warnings.push("Commit subject contains a non-breaking space (U+00A0).");
  }

  if (DOUBLE_SPACE.test(subject)) {
    warnings.push("Commit subject has a double space.");
  }

  if (!/\s/.test(subject)) {
    warnings.push(
      "Commit subject is a single word; prefer a few words describing the change.",
    );
  }

  return { ok: errors.length === 0, subject, errors, warnings };
}

/** Options controlling a single `dot git commit` invocation. */
export interface GitCommitOptions {
  /** Commit subject from `--message`/`-m`. */
  readonly message: string | undefined;
  /** Explicit file scope from repeated `--path`; empty commits the staged set. */
  readonly paths: readonly string[];
  /** Whether to push the current branch after committing. */
  readonly push: boolean;
  /** Preview the plan without staging, committing, or pushing. */
  readonly dryRun: boolean;
  /** Amend HEAD instead of creating a new commit. Keeps HEAD's message when no `--message` is given. */
  readonly amend: boolean;
  /** Commit even when agent Oxlint reports errors on changed lines. */
  readonly skipAgentOxlint: boolean;
  /** After a push, hand the pull request to Upkeep's Shepherd (`--shepherd`); off by default, as Shepherd is opt in. */
  readonly shepherd: boolean;
}

const handleCommitError = handleCommandError("dot git commit");

class GitCommitError extends Schema.TaggedError<GitCommitError>()(
  "GitCommitError",
  {
    message: Schema.String,
  },
) {}

/** Fail the command with a tagged message rendered by {@link handleCommitError}. */
function failCommit(message: string): Effect.Effect<never, GitCommitError> {
  return Effect.fail(new GitCommitError({ message }));
}

/** Run a read-only git command, resolving to trimmed stdout or "" on failure. */
function readGit(
  args: readonly string[],
): Effect.Effect<string, never, CommandExecutor> {
  return gitOutput(args).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );
}

/**
 * Push the settings files an app wrote, then put the index back as it was, as
 * the pull inside that push would otherwise unstage what the caller had staged
 * for the commit that follows (see {@link keepingIndex}).
 */
function pushSettingsKeepingIndex(top: string) {
  return Effect.gen(function* () {
    const { restored, conflicted, staged } = yield* keepingIndex(
      pushAppWrittenChanges(top),
      top,
    );

    if (restored) return;

    if (conflicted.length === 0)
      return yield* failCommit(
        `Couldn't restage your staged changes after pushing the app-written settings, so nothing was committed. They are kept as tree ${staged.tree} (git diff ${staged.base} ${staged.tree}); stage them again and rerun.`,
      );

    const stash = yield* readGit(["stash", "list", "-1", "--format=%s"]);

    const kept = stash.includes("autostash")
      ? " Your changes from before the pull are still in stash@{0}."
      : "";

    return yield* failCommit(
      `The pull after pushing the app-written settings left conflicts in ${conflicted.join(", ")}, so nothing was committed.${kept} Resolve the conflicts, restage, and rerun.`,
    );
  });
}

/** Read a multi-valued git config key into trimmed, non-empty values. */
function readGitConfigAll(
  key: string,
): Effect.Effect<readonly string[], never, CommandExecutor> {
  return gitOutput(["config", "--get-all", key]).pipe(
    Effect.map((output) =>
      output
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
    ),
    Effect.orElseSucceed((): readonly string[] => []),
  );
}

/**
 * Resolve the base-branch guard: refuse committing to the base branch of a repo
 * the user does not own, except for an explicitly configured maintained fork
 * with an owned origin. Returns a rejection reason or null.
 */
function checkBranchProtection(): Effect.Effect<
  string | null,
  never,
  CommandExecutor
> {
  return Effect.gen(function* () {
    const remotes = parseRemotes(yield* readGit(["remote", "-v"]));
    const myOwners = yield* readGitConfigAll("dot.owner");
    const branch = yield* readGit(["branch", "--show-current"]);
    const baseBranch = yield* resolveBaseBranch();

    const maintainedForkBranch = yield* gitOutput([
      "config",
      "--local",
      "--get",
      "dot.maintainedForkBranch",
    ]).pipe(
      Effect.map((value) => value.trim() || null),
      Effect.orElseSucceed(() => null),
    );

    return branchProtectionError({
      remotes,
      myOwners,
      branch,
      baseBranch,
      maintainedForkBranch,
    });
  });
}

/**
 * Resolve the repo's base branch from `origin/HEAD`. This is the branch you
 * should not commit to directly on a repo you do not own; no branch names are
 * assumed. Returns null when it cannot be resolved, so the guard fails open
 * rather than blocking on a guess.
 */
function resolveBaseBranch(): Effect.Effect<
  string | null,
  never,
  CommandExecutor
> {
  return Effect.gen(function* () {
    const symbolicRef = yield* readGit([
      "symbolic-ref",
      "refs/remotes/origin/HEAD",
    ]);

    return symbolicRef ? parseDefaultBranch(symbolicRef, "origin") : null;
  });
}

/** Write a line to stderr without failing. */
function writeStderr(text: string): Effect.Effect<void> {
  return Effect.sync(() => process.stderr.write(text));
}

/**
 * Run the agent Oxlint pass on the lines being committed. Warnings print and
 * the commit continues; errors return a refusal unless this is a dry run. A
 * failing check warns and never blocks the commit.
 */
const checkAgentOxlint = Effect.fn("gitCommit.checkAgentOxlint")(
  function* (input: {
    readonly scope: AgentOxlintChangeScope;
    readonly dryRun: boolean;
  }) {
    const findings = yield* agentOxlintChangedFindings(input.scope).pipe(
      Effect.catch((error) =>
        writeStderr(
          `[dot git commit] warning: agent Oxlint check failed: ${formatCommandError(error)}\n`,
        ).pipe(Effect.as(null)),
      ),
    );

    if (!findings?.length) return null;

    const errors = findings.filter((finding) => finding.severity === "error");

    const list = findings.map(
      (finding) => `  ${formatAgentOxlintFinding(finding)}`,
    );

    if (errors.length > 0 && !input.dryRun) {
      return [
        `Agent Oxlint found ${plural(errors.length, "error")} on changed lines:`,
        ...list,
        "Fix them, or pass --skip-agent-oxlint to commit anyway.",
      ].join("\n");
    }

    const outcome =
      errors.length > 0 ? "would refuse the commit" : "the commit continues";

    yield* writeStderr(
      `[dot git commit] warning: agent Oxlint found ${plural(findings.length, "finding")} on changed lines (${outcome}):\n${list.join("\n")}\n`,
    );

    return null;
  },
);

/** Split git's newline-separated path output into non-empty paths. */
const splitPaths = (output: string) =>
  output.split("\n").filter((path) => path.length > 0);

/**
 * After a `--path` commit, warn when a pre-commit hook changed it. A hook that
 * rewrites and re-stages files puts them in the commit even when `--path` did
 * not list them, and restoring the other staged entries afterwards puts back
 * their pre-hook content, so the index then undoes the hook's edits. A
 * committed path whose index entry differs from HEAD can only come from that,
 * so the warning names those paths and the restore that matches the index to
 * the commit. Amends only check listed paths, because HEAD then also holds the
 * original commit's files.
 */
const warnHookRestaging = Effect.fn("gitCommit.warnHookRestaging")(
  function* (input: {
    readonly paths: readonly string[];
    readonly amend: boolean;
  }) {
    if (!(yield* readGit(["hook", "list", "pre-commit"]))) return;

    const committed = splitPaths(
      yield* readGit([
        "diff-tree",
        "--root",
        "--no-commit-id",
        "--name-only",
        "-r",
        "HEAD",
      ]),
    );

    if (committed.length === 0) return;

    const top = yield* readGit(["rev-parse", "--show-toplevel"]);

    const listed = input.paths.map(
      (path) => relative(top, resolve(path)) || ".",
    );

    const inScope = (path: string) =>
      listed.some(
        (scope) =>
          scope === "." || path === scope || path.startsWith(`${scope}/`),
      );

    const added = input.amend ? [] : committed.filter((path) => !inScope(path));
    const checked = input.amend ? committed.filter(inScope) : committed;

    if (checked.length === 0) return;

    const stale = splitPaths(
      yield* readGit([
        "diff",
        "--cached",
        "--name-only",
        "HEAD",
        "--",
        ...checked.map((path) => `:(top,literal)${path}`),
      ]),
    );

    if (added.length === 0 && stale.length === 0) return;

    const notes = [
      added.length > 0
        ? `It added ${added.join(", ")}, which --path did not list.`
        : "",
      stale.length > 0
        ? `The index still holds the pre-hook version of ${stale.join(", ")}; run git restore --staged -- ${stale.join(" ")} to match it to the commit.`
        : "",
    ].filter(Boolean);

    yield* writeStderr(
      `[dot git commit] warning: the pre-commit hook changed this commit. ${notes.join(" ")}\n`,
    );
  },
);

/**
 * CLI entry point: the safe commit gateway agents use instead of raw
 * `git commit`. Validates the subject against the style guards, commits either
 * the staged set or an explicit `--path` scope (never `git add -A`), and
 * optionally pushes the current branch without ever forcing.
 */
export function gitCommitRaw(
  options: GitCommitOptions,
): Effect.Effect<
  void,
  never,
  CommandExecutor | Config | FileSystem.FileSystem | GitHub | GitStaging
> {
  return Effect.gen(function* () {
    const insideWorkTree = yield* readGit([
      "rev-parse",
      "--is-inside-work-tree",
    ]);

    if (insideWorkTree !== "true") {
      return yield* failCommit("Not inside a git repository.");
    }

    const protection = yield* checkBranchProtection();

    if (protection) {
      return yield* failCommit(protection);
    }

    if (options.message === undefined && !options.amend) {
      return yield* failCommit(
        'A commit message is required. Pass --message "<subject>".',
      );
    }

    // Amend without --message keeps HEAD's existing message (--no-edit).
    let subject: string | undefined;

    if (options.message !== undefined) {
      const check = validateCommitMessage(options.message);

      for (const warning of check.warnings) {
        yield* writeStderr(`[dot git commit] warning: ${warning}\n`);
      }

      if (!check.ok) {
        return yield* failCommit(check.errors.join(" "));
      }

      subject = check.subject;
    }

    const staging = yield* GitStaging;
    const status = yield* staging.getStatus(process.cwd());

    const stagedFiles = [
      ...new Set(status.filter((file) => file.staged).map((file) => file.path)),
    ];

    const scoped = options.paths.length > 0;

    if (!options.skipAgentOxlint) {
      const refusal = yield* checkAgentOxlint({
        scope: scoped
          ? { kind: "paths", paths: options.paths, amend: options.amend }
          : { kind: "staged", amend: options.amend },
        dryRun: options.dryRun,
      });

      if (refusal) return yield* failCommit(refusal);
    }

    if (options.dryRun) {
      return yield* reportDryRun({
        subject,
        scoped,
        paths: options.paths,
        staged: stagedFiles,
        push: options.push,
        amend: options.amend,
      });
    }

    // A push pulls first, and an app that wrote a settings file since the last
    // push would leave that pull conflicting, so push those files before
    // this commit: its own commit stays the head of what goes out
    if (options.push && !options.amend) {
      const top = yield* readGit(["rev-parse", "--show-toplevel"]);

      yield* pushSettingsKeepingIndex(top.trim()).pipe(
        Effect.provide(OutputLog.layer),
      );
    }

    if (scoped) {
      yield* staging.commit(process.cwd(), {
        message: subject,
        paths: options.paths,
        amend: options.amend,
      });
    } else {
      // A plain amend with nothing staged just rewrites HEAD (e.g. a message
      // change), so only require a staged set for non-amend commits.
      if (stagedFiles.length === 0 && !options.amend) {
        return yield* failCommit(
          "Nothing staged. Stage changes first, or pass --path <file> to commit specific files.",
        );
      }

      yield* staging.commit(process.cwd(), {
        message: subject,
        amend: options.amend,
      });
    }

    const shortHash = yield* readGit(["rev-parse", "--short", "HEAD"]);

    const reportSubject =
      subject ?? (yield* readGit(["log", "-1", "--pretty=%s"]));

    const committed = scoped ? options.paths : stagedFiles;
    yield* writeText(
      formatCommitReport(shortHash, reportSubject, committed, options.amend),
    );

    if (scoped) {
      yield* warnHookRestaging({ paths: options.paths, amend: options.amend });

      const leftOut = yield* readGit([
        "diff",
        "--name-only",
        "--",
        ...options.paths,
      ]);

      if (leftOut) {
        yield* writeStderr(
          `[dot git commit] warning: kept the staged content of partly staged files, so these unstaged edits were not committed: ${leftOut.split("\n").join(", ")}. Run git add on them first to include them.\n`,
        );
      }
    }

    if (options.push) {
      const pushed = yield* pushBranch({ amend: options.amend });

      if (!pushed.ok) {
        return yield* failCommit(pushed.error ?? "Push failed.");
      }

      yield* writeText(`${pushed.message}\n`);

      yield* handToShepherd(options.shepherd);
    }
  }).pipe(Effect.withSpan("gitCommit.raw"), handleCommitError);
}

/** Inputs for the `--dry-run` plan preview. */
interface DryRunInput {
  readonly subject: string | undefined;
  readonly scoped: boolean;
  readonly paths: readonly string[];
  readonly staged: readonly string[];
  readonly push: boolean;
  readonly amend: boolean;
}

/** Print what a real run would stage, commit, and push, changing nothing. */
function reportDryRun(
  input: DryRunInput,
): Effect.Effect<void, never, CommandExecutor> {
  return Effect.gen(function* () {
    const action = input.amend ? "Would amend HEAD" : "Would commit";

    const messagePart =
      input.subject !== undefined
        ? `: ${input.subject}`
        : " (keep existing message)";

    const lines = [`[dry-run] ${action}${messagePart}`];
    const files = input.scoped ? input.paths : input.staged;

    if (!input.scoped && input.staged.length === 0) {
      lines.push(
        input.amend
          ? "  no staged changes (amends the commit as-is)"
          : "  nothing staged (would fail without --path)",
      );
    } else {
      lines.push(`  ${plural(files.length, "file")}: ${files.join(", ")}`);
    }

    if (input.push) {
      const push = yield* describePushTarget();

      if (!push.ok) {
        lines.push(`[dry-run] Would refuse to push: ${push.error}`);
      } else if (input.amend) {
        lines.push(`[dry-run] Would force-push (with lease): ${push.target}`);
      } else {
        lines.push(
          push.pulls
            ? `[dry-run] Would pull --rebase=merges then push: ${push.target}`
            : `[dry-run] Would push: ${push.target}`,
        );
      }
    }

    yield* writeText(`${lines.join("\n")}\n`);
  });
}

/** Format the post-commit summary line and its file list. */
function formatCommitReport(
  shortHash: string,
  subject: string,
  files: readonly string[],
  amend: boolean,
): string {
  const list =
    files.length > 0
      ? `\n  ${plural(files.length, "file")}: ${files.join(", ")}`
      : "";

  const hash = shortHash ? `${shortHash} ` : "";
  const verb = amend ? "Amended" : "Committed";

  return `${verb} ${hash}${subject}${list}\n`;
}

/**
 * @file Pure helpers for resolving a repository's remotes and default branch.
 *
 * {@link resolveDefaultRemote} is for reading the base branch, not for pushing:
 * where a push goes is git's own answer (see `committer.ts`), and
 * {@link resolvePushRemote} only covers a branch with no upstream.
 */

/** A resolved default remote plus the full list of configured remotes. */
export interface ResolvedRemote {
  /** Chosen remote name (upstream > origin > first available > "origin"). */
  readonly remote: string;
  /** All configured remote names, in `git remote` order. */
  readonly remotes: readonly string[];
}

/**
 * Resolve the default remote from `git remote` output, preferring `upstream`,
 * then `origin`, then the first configured remote, and falling back to
 * `origin` when none are configured.
 */
export function resolveDefaultRemote(remotesOutput: string): ResolvedRemote {
  const remotes = remotesOutput
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const remote = remotes.includes("upstream")
    ? "upstream"
    : remotes.includes("origin")
      ? "origin"
      : remotes[0] || "origin";

  return { remote, remotes };
}

/**
 * The remote to publish a new branch to when git names none: `origin`, then the
 * first configured remote. Never prefers `upstream`, which in a fork checkout
 * is someone else's repository.
 */
export function resolvePushRemote(remotesOutput: string): string {
  const remotes = remotesOutput
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  return remotes.includes("origin") ? "origin" : remotes[0] || "origin";
}

/**
 * Parse `git symbolic-ref refs/remotes/<remote>/HEAD` output into the default
 * branch name. Falls back to `main` when the ref cannot be parsed.
 */
export function parseDefaultBranch(ref: string, remote: string): string {
  const prefix = `refs/remotes/${remote}/`;

  if (ref.startsWith(prefix)) return ref.slice(prefix.length);
  const parts = ref.split("/");

  return parts[parts.length - 1] || "main";
}

/**
 * @file Pure helpers for resolving a repository's push remote and default branch.
 *
 * Where a push goes is git's own answer (see `committer.ts`);
 * {@link resolvePushRemote} only covers a branch with no upstream.
 */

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

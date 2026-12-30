import { realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

// Anchored at the start, so a github.com further along another host's URL doesn't count.
export const github =
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/;

const originOf = (path: string): string | undefined => {
  const found = statSync(path, { throwIfNoEntry: false });

  if (found === undefined) return undefined;

  const directory = found.isDirectory() ? path : dirname(path);
  const git = Bun.spawnSync(["git", "-C", directory, "remote", "get-url", "origin"], { stderr: "ignore" });

  return git.success ? git.stdout.toString().trim() : undefined;
};

/** `owner/name` of the GitHub repository a path was cloned from, following clones of local checkouts. */
const repositoryOf = (path: string, depth = 0): string | undefined => {
  const url = originOf(path);

  if (url === undefined) return undefined;

  if (url.startsWith("/")) return depth < 5 ? repositoryOf(url, depth + 1) : undefined;

  return github.exec(url)?.[1]?.toLowerCase();
};

/**
 * The permission resource for `mise trust`: whose repository the trusted path belongs to, or `unknown` and the
 * path when its origin remote doesn't say, or a symlink leads into a different repository.
 */
export const trustResource = (directory: string, path?: string): string => {
  const target = resolve(directory, path ?? ".");
  const named = repositoryOf(target);

  return named !== undefined && named === repositoryOf(realpathSync(target)) ? named : `unknown ${target}`;
};

/**
 * @file How repository scans report the checkouts they couldn't fetch, which
 * would otherwise read as having no updates.
 */

import type { DiffRepo } from "../types.js";
import { isRemoteTimeout, isTransientRemoteError } from "./git.js";
import { displayPath } from "./paths.js";

const UNREACHABLE =
  /could not resolve host|no route to host|operation timed out|failed to connect/i;

const STALE_COMMIT_GRAPH =
  /in the commit graph file but not in the object database/i;

/** Git's own reason from a failed fetch, as one line. */
export const fetchReason = (message: string) => {
  if (isRemoteTimeout(message))
    return message.replace(/^git .* (timed out after \d+s)$/, "fetch $1");

  const output = message
    .replace(/^git .* failed with exit \d+:? ?/, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^warning:/i.test(line));

  const fatal = output.find((line) => line.startsWith("fatal: "));

  // "Could not read from remote repository" follows the line saying why.
  const reason =
    fatal && !fatal.includes("Could not read from remote repository")
      ? fatal
      : output[0];

  return reason?.replace(/^(fatal|error): /, "") ?? message;
};

/** Checkouts that couldn't be fetched for one reason. */
export interface FetchFailure {
  /** The checkouts, more than one only when the network couldn't be reached. */
  readonly repos: readonly DiffRepo[];
  /** Git's reason. */
  readonly reason: string;
}

/**
 * One failure per checkout that couldn't be fetched, except that every
 * network failure shares one, so an offline machine doesn't list them all.
 */
export const fetchFailures = (
  repos: readonly DiffRepo[],
): readonly FetchFailure[] => {
  const failed = repos.flatMap((repo) =>
    repo.fetchError ? [{ repo, message: repo.fetchError }] : [],
  );

  const offline = failed.filter(
    ({ message }) =>
      isRemoteTimeout(message) ||
      isTransientRemoteError(message) ||
      UNREACHABLE.test(message),
  );

  const [first] = offline;

  return [
    ...failed.flatMap((failure) =>
      offline.includes(failure)
        ? []
        : [
            {
              repos: [failure.repo],
              reason: fetchReason(failure.message),
            },
          ],
    ),
    ...(first
      ? [
          {
            repos: offline.map(({ repo }) => repo),
            reason: fetchReason(first.message),
          },
        ]
      : []),
  ];
};

/** The checkouts a failure covers, by name, or counted when there are many. */
export const failureName = ({ repos }: FetchFailure) =>
  repos.length > 3
    ? `${repos.length} repositories`
    : repos.map((repo) => repo.name).join(", ");

/** A failure as one line, with the fix when dot knows it. */
export const failureLine = (failure: FetchFailure) => {
  const line = `${failureName(failure)}: ${failure.reason}`;
  const [repo] = failure.repos;

  if (!repo || !STALE_COMMIT_GRAPH.test(failure.reason)) return line;

  const path = displayPath(repo.path);

  return `${line.replace(/\.$/, "")}. To fix: remove ${path}/.git/objects/info/commit-graph and commit-graphs, then run git -C ${path} commit-graph write --reachable`;
};

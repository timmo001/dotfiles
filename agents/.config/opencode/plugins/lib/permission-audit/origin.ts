/**
 * @file Where an audit line comes from: the machine and the repository. Both harnesses share it, and the Claude Code hook
 * runs once per event, so nothing here may import anything slow to load.
 */

import { hostname } from "node:os";

// The same name Upkeep knows this machine by.
export const machine = () => process.env.UPKEEP_MACHINE || hostname() || process.env.OMARCHY_HOST || undefined;

/** The repository of a directory, without loading a platform layer. */
export const readRepository = async (directory: string): Promise<string | undefined> => {
  try {
    const git = Bun.spawn(["git", "-C", directory, "remote", "get-url", "origin"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 2000,
    });

    const url = await new Response(git.stdout).text();

    return (await git.exited) === 0 ? hostedRepository(url) : undefined;
  } catch {
    return undefined;
  }
};

/** The owner and name in a remote URL. Only a hosted remote has them; a local path is left out. */
export const hostedRepository = (url: string): string | undefined =>
  /^(?:[a-z+]+:\/\/[^\s/]+\/|[\w.-]+@[\w.-]+:)(?:\S*?\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1];

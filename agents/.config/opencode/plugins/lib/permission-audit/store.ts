/**
 * @file The audit log on disk: one file a day, readable by the user only, kept for 90 days. Nothing here throws.
 */

import { appendFile, chmod, mkdir, readdir, stat, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const KEEP_DAYS = 90;

export const defaultDirectory = () =>
  join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "opencode", "permission-audit");

const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;

const day = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Removes the day files older than 90 days. */
export const prune = async (directory: string, now = Date.now()): Promise<void> => {
  try {
    const oldest = day(now - KEEP_DAYS * 86_400_000);

    await Promise.all(
      (await readdir(directory))
        .filter((name) => (DAY_FILE.exec(name)?.[1] ?? oldest) < oldest)
        .map((name) => unlink(join(directory, name)).catch(() => {})),
    );
  } catch {
    // Nothing to prune, or nothing that can be: the next day tries again.
  }
};

/** How long a refusal waits for its session's next call. */
const FOLLOW_MS = 86_400_000;

/**
 * The refusals still waiting for their session's next call, for a harness whose hooks share no process: one empty file
 * each in `follow/`, named `owner~call`. The registered Claude Code hook looks for files there before it starts Bun.
 */
export const createFollows = (directory: string) => {
  const follows = join(directory, "follow");

  return {
    add: async (owner: string, call: string): Promise<void> => {
      try {
        await mkdir(follows, { recursive: true, mode: 0o700 });
        await writeFile(join(follows, `${owner}~${call}`), "", { mode: 0o600 });
      } catch {
        // The refusal is still logged, without its follow-up.
      }
    },
    /** The calls this owner was refused, each handed out once. `current` is left, as it is not what came next. */
    take: async (owner: string, current: string): Promise<string[]> => {
      const taken: string[] = [];

      for (const name of await readdir(follows).catch(() => [])) {
        const file = join(follows, name);

        if (name.startsWith(`${owner}~`)) {
          const call = name.slice(owner.length + 1);

          // Removing the file takes the follow-up, so parallel calls log it once.
          if (call !== current && (await unlink(file).then(() => true, () => false))) taken.push(call);

          continue;
        }

        // A session that ended after a refusal leaves its file behind.
        const changed = await stat(file).then(
          (info) => info.mtimeMs,
          () => Date.now(),
        );

        if (Date.now() - changed > FOLLOW_MS) await unlink(file).catch(() => {});
      }

      return taken;
    },
  };
};

/** Appends lines one at a time, and prunes on the first write of each day. */
export const createStore = (directory: string) => {
  let queue: Promise<void> = Promise.resolve();
  let prepared: string | undefined;

  const write = async (line: string, at: string) => {
    const today = at.slice(0, 10);
    const file = join(directory, `${today}.jsonl`);

    if (prepared !== today) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await chmod(directory, 0o700);
      await appendFile(file, "", { mode: 0o600 });
      await chmod(file, 0o600);
      prepared = today;
      await prune(directory);
    }

    await appendFile(file, line, { mode: 0o600 });
  };

  return {
    append: (line: string, at: string): Promise<void> => {
      queue = queue
        .then(() => write(line, at))
        .catch(() => {
          // A log that can't be written is dropped: it never reaches the call it describes.
          prepared = undefined;
        });

      return queue;
    },
    flush: (): Promise<void> => queue,
  };
};

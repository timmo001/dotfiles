/**
 * @file The audit log on disk: one file a day, readable by the user only, kept for 90 days. Nothing here throws.
 */

import { appendFile, chmod, mkdir, readdir, unlink } from "node:fs/promises";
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

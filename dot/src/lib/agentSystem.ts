/**
 * @file Root-owned settings for machines that run agents: scratch on disk
 * rather than in memory, and room for file watchers. Station installs the
 * same files through its own system setup.
 */

import { Effect, FileSystem } from "effect";
import { userInfo } from "os";
import { join } from "path";
import { lines, query } from "./boundedQuery.js";
import { runElevated } from "./elevatedCommand.js";
import { done, skip, warn, type RecapEntry } from "./updateSummary.js";
import { Config } from "../services/Config.js";

/**
 * Free space the disk needs before scratch moves onto it. It can grow to
 * several gigabytes, which a nearly full disk can't spare.
 */
const MIN_SCRATCH_FREE_BYTES = 30e9;

/** Seconds the free space query may take. */
const QUERY_TIMEOUT = 10;

/** A root-owned file kept in `agent-system/`, and how it's applied. */
export interface AgentFile {
  /** Its file name in `agent-system/`. */
  readonly source: string;
  /** Where it's installed. */
  readonly target: string;
  /** What it does, for the recap. */
  readonly label: string;
  /** A command run as root after installing it. */
  readonly after: string;
  /** A folder it needs, made as the user before it's installed. */
  readonly userDirectory?: string;
  /** Free disk it needs before it's first installed. */
  readonly minimumFreeBytes?: number;
  /** A unit installing it enables, checked as well as the content. */
  readonly unit?: string;
}

/** What every machine that runs agents gets. */
export const AGENT_FILES: readonly AgentFile[] = [
  {
    source: "tmp-opencode.mount",
    target: "/etc/systemd/system/tmp-opencode.mount",
    label: "the mount that keeps agent scratch on disk",
    // No --now: moving /tmp/opencode under running agents would split their
    // files and locks, so it waits for the next boot.
    after: "systemctl daemon-reload; systemctl enable tmp-opencode.mount",
    // systemd would make a missing one as root, and agents couldn't write.
    userDirectory: join(userInfo().homedir, ".cache", "opencode-tmp"),
    minimumFreeBytes: MIN_SCRATCH_FREE_BYTES,
    unit: "tmp-opencode.mount",
  },
  {
    source: "inotify.conf",
    target: "/etc/sysctl.d/95-dot-inotify.conf",
    label: "the higher file watcher limit",
    after: "sysctl -q -p /etc/sysctl.d/95-dot-inotify.conf",
  },
];

/** The files with their content, the user's home folder filled in. */
export const readAgentFiles = Effect.fn("AgentSystem.readFiles")(function* (
  files: readonly AgentFile[],
) {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* Config;

  return yield* Effect.forEach(files, (file) =>
    fs
      .readFileString(join(config.publicDotfiles, "agent-system", file.source))
      .pipe(
        Effect.map((content) => ({
          ...file,
          content: content.replaceAll("@HOME@", userInfo().homedir),
        })),
      ),
  );
});

/** Says the mount was left out, and what to do about it. */
const lowDiskMessage = (free: number) =>
  `Agent scratch stays in memory: the disk has ${Math.floor(free / 1e9)} GB free, and moving it there needs ${MIN_SCRATCH_FREE_BYTES / 1e9} GB. Free some space, then run dot up again`;

/**
 * Install what differs on an Omarchy machine, asking for elevation once. A file
 * that needs more free disk than there is stays out, unless it's already in.
 */
export const syncRootAgentSystem = Effect.fn("AgentSystem.syncRoot")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const config = yield* Config;
    const entries: RecapEntry[] = [];

    if (!config.omarchy.enabled) return entries;

    const stale = yield* Effect.filter(
      yield* readAgentFiles(AGENT_FILES),
      (file) =>
        Effect.gen(function* () {
          const installed = yield* fs
            .readFileString(file.target)
            .pipe(Effect.orElseSucceed(() => null));

          if (installed === null && file.minimumFreeBytes) {
            const df = yield* query(
              "df",
              ["-B1", "--output=avail", userInfo().homedir],
              QUERY_TIMEOUT,
            );

            // A heading, then the figure. Unreadable counts as no room.
            const free = Number(lines(df.stdout)[1] ?? 0);

            if (free < file.minimumFreeBytes) {
              entries.push(warn(lowDiskMessage(free)));

              return false;
            }
          }

          if (file.userDirectory)
            yield* fs.makeDirectory(file.userDirectory, { recursive: true });

          if (installed !== file.content) return true;

          if (!file.unit) return false;

          // A failed enable leaves the file in place, so ask systemd too.
          const enabled = yield* query(
            "systemctl",
            ["is-enabled", "--quiet", file.unit],
            QUERY_TIMEOUT,
          );

          return enabled.code !== 0;
        }),
    );

    if (stale.length === 0)
      return entries.length > 0
        ? entries
        : [skip("Settings for running agents already current")];

    const staged = yield* Effect.forEach(stale, (file) =>
      fs
        .makeTempFileScoped({ prefix: "dot-agent-system-" })
        .pipe(Effect.tap((path) => fs.writeFileString(path, file.content))),
    );

    const exitCode = yield* runElevated("sh", [
      "-c",
      [
        "set -e",
        ...stale.flatMap((file, index) => [
          `install -Dm644 -o root -g root "\${${index + 1}}" ${file.target}`,
          file.after,
        ]),
      ].join("\n"),
      "sh",
      ...staged,
    ]);

    const labels = stale.map((file) => file.label).join(" and ");

    entries.push(
      exitCode === 0
        ? done(`Installed ${labels}`)
        : warn(`Could not install ${labels} (exit ${exitCode})`),
    );

    return entries;
  },
  Effect.scoped,
);

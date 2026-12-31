/**
 * @file Root-owned settings for machines that run agents and stream games:
 * scratch on disk rather than in memory, room for file watchers, Sunshine's
 * ports kept free, and the virtual gamepad module loaded at boot. Station
 * installs the same files through its own system setup.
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

/** Seconds each check may take. */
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
  /** Its content is kernel settings, whose live values are checked too. */
  readonly sysctl?: boolean;
}

/** What decides whether a root-owned file has to be installed. */
type FileChecks = Pick<
  AgentFile,
  "userDirectory" | "minimumFreeBytes" | "unit" | "sysctl"
> & {
  /** The content wanted. */
  readonly content: string;
};

/** What each of these machines gets. */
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
    sysctl: true,
  },
  {
    source: "sunshine-ports.conf",
    target: "/etc/sysctl.d/95-dot-sunshine-ports.conf",
    label: "the ports kept free for Sunshine",
    after: "sysctl -q -p /etc/sysctl.d/95-dot-sunshine-ports.conf",
  },
  {
    source: "uinput.conf",
    target: "/etc/modules-load.d/95-dot-uinput.conf",
    label: "the virtual gamepad module, loaded at boot",
    // It can't load now if a kernel update removed the running kernel's
    // modules. The next boot loads it either way.
    after: "modprobe -q uinput || true",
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
const lowDiskMessage = (free: number, needed: number) =>
  Number.isFinite(free)
    ? `Agent scratch stays in memory: the disk has ${Math.floor(free / 1e9)} GB free, and moving it there needs ${needed / 1e9} GB. Free some space, then run dot up again`
    : "Agent scratch stays in memory: the disk's free space couldn't be read. Run dot up again to retry";

/** Whether any kernel setting in `content` is live with a lower value. */
const isSysctlStale = Effect.fn("AgentSystem.isSysctlStale")(function* (
  content: string,
) {
  const settings = [...content.matchAll(/^([\w.]+)\s*=\s*(\d+)$/gm)];

  const stale = yield* Effect.filter(settings, ([, key = "", wanted]) =>
    query("sysctl", ["-n", key], QUERY_TIMEOUT).pipe(
      Effect.map((live) => !(Number(lines(live.stdout)[0]) >= Number(wanted))),
    ),
  );

  return stale.length > 0;
});

/**
 * Whether a root-owned file has to be installed, given what's there now (null
 * for nothing). One that needs more free disk than there is stays out, with a
 * warning, unless it's already in. A step after installing can fail and leave
 * the right content behind, so what it sets is checked as well.
 */
export const checkRootFile = Effect.fn("AgentSystem.checkRootFile")(function* (
  file: FileChecks,
  installed: string | null,
) {
  const fs = yield* FileSystem.FileSystem;

  if (installed === null && file.minimumFreeBytes) {
    const df = yield* query(
      "df",
      ["-B1", "--output=avail", userInfo().homedir],
      QUERY_TIMEOUT,
    );

    // A heading, then the figure. NaN when unreadable, which is no room.
    const free = Number(lines(df.stdout)[1] ?? NaN);

    if (!(free >= file.minimumFreeBytes))
      return {
        install: false,
        warning: warn(lowDiskMessage(free, file.minimumFreeBytes)),
      };
  }

  if (file.userDirectory)
    yield* fs.makeDirectory(file.userDirectory, { recursive: true });

  if (installed !== file.content) return { install: true };

  if (file.unit) {
    const enabled = yield* query(
      "systemctl",
      ["is-enabled", "--quiet", file.unit],
      QUERY_TIMEOUT,
    );

    if (enabled.code !== 0) return { install: true };
  }

  return {
    install: file.sysctl ? yield* isSysctlStale(file.content) : false,
  };
});

/** Install what differs on an Omarchy machine, asking for elevation once. */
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

          const { install, warning } = yield* checkRootFile(file, installed);

          if (warning) entries.push(warning);

          return install;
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

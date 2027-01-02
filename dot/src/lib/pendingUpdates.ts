/**
 * @file Checks for everything `dot up` updates or installs: dotfiles, skills,
 * mise tools, agent plugins, system packages, Omarchy and gh extensions. The
 * status bar cache and `dot up` share these checks.
 */

import { Extension } from "@timmo001/effect-gh/cli";
import { Clock, Effect, FileSystem, Match, Option, Schema } from "effect";
import { tmpdir } from "os";
import { basename, join } from "path";
import { lines, query, type QueryResult } from "./boundedQuery.js";
import { HOME_DIR } from "./paths.js";
import type { CommandError } from "../services/CommandExecutor.js";
import { missingArchPackages } from "./packageSetup.js";
import { Config } from "../services/Config.js";
import {
  ghExtensionsListPath,
  installedGhExtensions,
  loadGhExtensions,
} from "./ghExtensions.js";
import { SKILLS_CHECKOUT } from "./skillsMaintenance.js";
import { patchDrift } from "./omarchyPatches.js";
import { pendingAgentPlugins } from "./agentRuntime.js";

export { query, type QueryResult };

/** Whether the dotfiles and core repositories have updates to pull or apply. */
export const DotState = Schema.Literals(["current", "available", "unknown"]);

/** Dotfiles check result. */
export const DotStatus = Schema.Struct({
  state: DotState,
  pending: Schema.Array(Schema.String),
  /** Repositories behind their upstream whose local work blocks the pull. */
  blocked: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Repositories that couldn't be fetched, so their state is out of date. */
  unfetched: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** Dotfiles check result. */
export interface DotStatus extends Schema.Schema.Type<typeof DotStatus> {}

/** How far the managed skills checkout is behind skills `main`. */
export const SkillsStatus = Schema.Struct({
  behind: Schema.Int,
  changed: Schema.Array(Schema.String),
});

/** How far the managed skills checkout is behind skills `main`. */
export interface SkillsStatus extends Schema.Schema.Type<typeof SkillsStatus> {}

/** A mise tool with a newer version than the one installed. */
export const OutdatedTool = Schema.Struct({
  name: Schema.String,
  current: Schema.String,
  latest: Schema.String,
});

/** A mise tool with a newer version than the one installed. */
export interface OutdatedTool extends Schema.Schema.Type<typeof OutdatedTool> {}

/** Global mise tools with a newer version, and those not installed. */
export const ToolsStatus = Schema.Struct({
  outdated: Schema.Array(OutdatedTool),
  missing: Schema.Array(Schema.String),
});

/** Global mise tools with a newer version, and those not installed. */
export interface ToolsStatus extends Schema.Schema.Type<typeof ToolsStatus> {}

/** Pending pacman and AUR updates, and listed packages not installed. */
export const PackagesStatus = Schema.Struct({
  /** `name old -> new` lines from checkupdates and yay. */
  pending: Schema.Array(Schema.String),
  /** The pending lines for packages from the [timmo] repository. */
  firstParty: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Packages from the public and private lists that aren't installed. */
  missing: Schema.Array(Schema.String),
  /** Whether the AUR check ran; pending is repository updates only when false. */
  aurChecked: Schema.Boolean,
  /** Whether the repository check ran. */
  repoChecked: Schema.Boolean,
  /** Why the repository or AUR check couldn't run, or null when both ran. */
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/** Pending pacman and AUR updates, and listed packages not installed. */
export interface PackagesStatus extends Schema.Schema.Type<
  typeof PackagesStatus
> {}

/** Every pending update and missing install, with null for a check that couldn't run. */
export const PendingStatus = Schema.Struct({
  dot: DotStatus,
  skills: Schema.NullOr(SkillsStatus),
  tools: Schema.NullOr(ToolsStatus),
  packages: PackagesStatus,
  omarchy: Schema.NullOr(Schema.Array(Schema.String)),
  /** Why the Omarchy check couldn't run, or null when it ran. */
  omarchyError: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Dotfiles Omarchy patches that no longer apply to the pending Omarchy. */
  omarchyPatches: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Pi, Plannotator and OpenCode plugins with an update. */
  plugins: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  /** Why the agent plugins check couldn't run, or null when it ran. */
  pluginsError: Schema.optionalKey(Schema.NullOr(Schema.String)),
  gh: Schema.NullOr(Schema.Array(Schema.String)),
  /** Installed gh extensions with an upgrade, as `name old -> new`. */
  ghUpgrades: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
});

/** Every pending update and missing install, with null for a check that couldn't run. */
export interface PendingStatus extends Schema.Schema.Type<
  typeof PendingStatus
> {}

/** Read the items `dot update --check` lists under its "N <kind>:" heading. */
const listedItems = (
  output: string,
  kind: "pending updates" | "blocked updates" | "fetch failures",
) => {
  const all = output.split("\n").map((line) => line.trim());
  const heading = new RegExp(`^\\d+ ${kind}:$`);
  const start = all.findIndex((line) => heading.test(line));

  if (start === -1) return [];

  const items = all.slice(start + 1);

  const end = items.findIndex(
    (line) =>
      line === "" ||
      line.startsWith("Run `dot ") ||
      /^\d+ (?:\w+ updates|fetch failures):$/.test(line),
  );

  return end === -1 ? items : items.slice(0, end);
};

/**
 * Check the dotfiles and every tracked repository with `dot up --check-all`,
 * as the dotfiles group pulls them all.
 */
export const dotfiles = Effect.fn("PendingUpdates.dotfiles")(function* (
  timeout: number,
) {
  const result = yield* query("dot", ["up", "--check-all"], timeout);
  const unfetched = listedItems(result.stdout, "fetch failures");

  // Exit 2 for failed fetches alone still checked everything else; those
  // are listed by name instead of making every dotfiles stage unavailable.
  const fetchesOnly =
    unfetched.length > 0 &&
    !`${result.stdout}${result.stderr}`.includes("Could not check ");

  const state = Match.value(result.code).pipe(
    Match.when(0, () => "current" as const),
    Match.when(10, () => "available" as const),
    Match.when(
      (code) => code === 2 && fetchesOnly,
      () => "current" as const,
    ),
    Match.orElse(() => "unknown" as const),
  );

  return {
    state,
    pending:
      state === "available"
        ? listedItems(result.stdout, "pending updates")
        : [],
    blocked: listedItems(result.stdout, "blocked updates"),
    unfetched,
  } satisfies DotStatus;
});

const skillNames = (listing: string) =>
  new Set(
    listing
      .split("\n")
      .flatMap((path) => /^([^/]+)\/SKILL\.md$/.exec(path.trim())?.[1] ?? []),
  );

/** Compare the managed skills checkout with the latest `main`, without moving it. */
export const skills = Effect.fn("PendingUpdates.skills")(function* (
  timeout: number,
) {
  const git = (args: readonly string[]) =>
    query("git", ["-C", SKILLS_CHECKOUT, ...args], timeout);

  if ((yield* git(["fetch", "--quiet", "origin", "main"])).code !== 0)
    return null;

  const count = yield* git(["rev-list", "--count", "HEAD..origin/main"]);
  const behind = Number(count.stdout.trim());

  if (count.code !== 0 || !Number.isInteger(behind)) return null;

  if (behind === 0) return { behind, changed: [] } satisfies SkillsStatus;

  const [diff, current, latest] = yield* Effect.all([
    git(["diff", "--name-only", "HEAD", "origin/main"]),
    git(["ls-tree", "-r", "--name-only", "HEAD"]),
    git(["ls-tree", "-r", "--name-only", "origin/main"]),
  ]);

  const known = new Set([
    ...skillNames(current.stdout),
    ...skillNames(latest.stdout),
  ]);

  const changed = [
    ...new Set(
      diff.stdout.split("\n").flatMap((path) => {
        const name = path.trim().split("/", 1)[0];

        return name && known.has(name) ? [name] : [];
      }),
    ),
  ].sort();

  return { behind, changed } satisfies SkillsStatus;
});

const MiseOutdated = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      current: Schema.NullOr(Schema.String),
      latest: Schema.String,
    }),
  ),
);

const MiseMissing = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Array(
      Schema.Struct({
        version: Schema.String,
        broken: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  ),
);

/**
 * Check the global mise tools. Tools pinned to a version only move when the
 * pin does, so only tools requesting a range or `latest` can be outdated.
 * Like the upgrade, the check skips mise's release delay, so a release from
 * today shows here before `dot up` tries to install it.
 */
export const tools = Effect.fn("PendingUpdates.tools")(function* (
  timeout: number,
) {
  const [outdated, missing] = yield* Effect.all(
    [
      query("mise", ["outdated", "--json"], timeout, HOME_DIR, {
        MISE_MINIMUM_RELEASE_AGE: "0",
      }),
      query("mise", ["ls", "--missing", "--json"], timeout, HOME_DIR),
    ],
    { concurrency: 2 },
  );

  if (outdated.code !== 0 || missing.code !== 0) return null;

  const decoded = yield* Effect.all([
    Schema.decodeEffect(MiseOutdated)(outdated.stdout),
    Schema.decodeEffect(MiseMissing)(missing.stdout),
  ]).pipe(Effect.option);

  if (Option.isNone(decoded)) return null;

  const [outdatedTools, missingTools] = decoded.value;

  return {
    outdated: Object.entries(outdatedTools)
      .flatMap(([name, { current, latest }]) =>
        current && current !== latest ? [{ name, current, latest }] : [],
      )
      .sort((a, b) => a.name.localeCompare(b.name)),
    // A broken install symlink is listed as missing, but `mise install` leaves it alone.
    missing: Object.entries(missingTools)
      .flatMap(([name, versions]) =>
        versions.some(({ broken }) => !broken) ? [name] : [],
      )
      .sort(),
  } satisfies ToolsStatus;
});

const OMARCHY_PACKAGES = new Set(["omarchy", "omarchy-dev"]);

const AUR_HTTP_FAILURE_PATTERNS = [
  /\bstatus\b[^0-9]*\b[45][0-9]{2}\b/i,
  /\bhttp(?:\/\d+(?:\.\d+)?)?\b[^0-9]*\b[45][0-9]{2}\b/i,
] as const;

const BackoffState = Schema.Tuple([Schema.Int, Schema.Int]);

/** Where AUR request failures back off, and whether to honour it. */
export interface AurBackoff {
  /** File holding `<failures> <until epoch seconds>`. */
  readonly file: string;
  /** Skip the AUR check while backed off; manual checks retry at once. */
  readonly respect: boolean;
}

/** Why a check command failed, as one line naming the program. */
const queryFailure = (program: string, result: QueryResult) => {
  const detail = lines(result.stderr)[0]?.replace(
    /^(?:==>|->)\s*(?:ERROR:\s*)?/,
    "",
  );

  return `${program}: ${detail ?? `exited ${result.code}`}`;
};

const checkupdatesLock = () =>
  `${process.env.CHECKUPDATES_DB?.replace(/\/+$/, "") || join(tmpdir(), `checkup-db-${process.getuid?.()}`)}.lock`;

/**
 * Run a command that runs checkupdates, one at a time across every dot
 * process: they share a database, so a second sync fails and its cleanup
 * removes the first one's lock. A failure gets one more try, for a
 * checkupdates run by something else.
 */
const checkupdatesQuery = Effect.fn("PendingUpdates.checkupdates")(function* (
  command: string,
  args: readonly string[],
  timeout: number,
  succeeded: readonly number[],
) {
  const run = query(
    "flock",
    ["--close", checkupdatesLock(), command, ...args],
    timeout,
  );

  const first = yield* run;

  if (first.code === -1 || succeeded.includes(first.code)) return first;

  yield* Effect.sleep("3 seconds");

  return yield* run;
});

/**
 * Check every pending pacman and AUR update, and the public and private
 * package lists for packages that aren't installed. Omarchy's own package is
 * left to {@link omarchy}.
 */
export const packages = Effect.fn("PendingUpdates.packages")(function* (
  timeout: number,
  backoff?: AurBackoff,
) {
  const fs = yield* FileSystem.FileSystem;
  const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);

  const saved = backoff
    ? yield* fs.readFileString(backoff.file).pipe(
        Effect.map((text) => text.trim().split(/\s+/).map(Number)),
        Effect.flatMap(Schema.decodeUnknownEffect(BackoffState)),
        Effect.orElseSucceed(() => [0, 0] as const),
      )
    : ([0, 0] as const);

  const [failures, until] = saved;
  const aurSkipped = backoff?.respect === true && now < until;

  const [repo, aur, publicMissing, privateMissing, firstParty] =
    yield* Effect.all(
      [
        // checkupdates exits 2 when nothing is pending.
        checkupdatesQuery("checkupdates", ["--nocolor"], timeout, [0, 2]),
        aurSkipped
          ? Effect.succeed<QueryResult>({
              code: 75,
              stdout: "",
              stderr: "backed off after AUR request failures",
            })
          : query("yay", ["-Qua"], timeout),
        missingArchPackages("public"),
        missingArchPackages("private"),
        query("pacman", ["-Slq", "timmo"], timeout),
      ],
      { concurrency: "unbounded" },
    );

  const firstPartyNames = new Set(
    firstParty.code === 0 ? lines(firstParty.stdout) : [],
  );

  // yay -Qua exits 1 when nothing is pending.
  const repoChecked = repo.code === 0 || repo.code === 2;

  const aurChecked =
    (aur.code === 0 || aur.code === 1) && aur.stderr.trim() === "";

  if (backoff && !aurSkipped) {
    if (aurChecked) {
      yield* fs.remove(backoff.file, { force: true }).pipe(Effect.ignore);
    } else if (
      AUR_HTTP_FAILURE_PATTERNS.some((pattern) => pattern.test(aur.stderr))
    ) {
      const nextFailures = Math.min(5, Math.max(0, failures) + 1);
      const seconds = Math.min(21600, 1800 * 2 ** (nextFailures - 1));

      yield* fs
        .writeFileString(backoff.file, `${nextFailures} ${now + seconds}\n`, {
          mode: 0o600,
        })
        .pipe(Effect.ignore);
    }
  }

  const pending = [
    ...new Set([
      ...(repoChecked ? lines(repo.stdout) : []),
      ...(aurChecked ? lines(aur.stdout) : []),
    ]),
  ]
    .filter((line) => !OMARCHY_PACKAGES.has(line.split(/\s+/, 1)[0] ?? ""))
    .sort();

  return {
    pending,
    firstParty: pending.filter((line) =>
      firstPartyNames.has(line.split(/\s+/, 1)[0] ?? ""),
    ),
    missing: [
      ...new Set([...(publicMissing ?? []), ...(privateMissing ?? [])]),
    ].sort(),
    aurChecked,
    repoChecked,
    error:
      [
        ...(repoChecked ? [] : [queryFailure("checkupdates", repo)]),
        ...(aurChecked ? [] : [queryFailure("yay", aur)]),
      ].join("; ") || null,
  } satisfies PackagesStatus;
});

/**
 * Pending Omarchy updates (package or dev checkout), from
 * `omarchy-update-available`, or null with the reason when the check fails.
 */
export const omarchy = Effect.fn("PendingUpdates.omarchy")(function* (
  timeout: number,
) {
  const result = yield* checkupdatesQuery(
    "omarchy-update-available",
    [],
    timeout,
    [0, 1],
  );

  // Exits 1 with "Omarchy is up to date" when nothing is pending.
  if (result.code === 1) return { omarchy: [], omarchyError: null };

  return result.code === 0
    ? { omarchy: lines(result.stdout), omarchyError: null }
    : {
        omarchy: null,
        omarchyError: queryFailure("omarchy-update-available", result),
      };
});

/**
 * Configured gh extensions that aren't installed. Upgrades to installed ones
 * come from {@link ghUpgrades}.
 */
export const ghExtensions = Effect.fn("PendingUpdates.ghExtensions")(
  function* () {
    const config = yield* Config;
    const desired = loadGhExtensions(ghExtensionsListPath(config));

    if (desired.length === 0) return [];

    const installed = yield* installedGhExtensions;

    if (installed.size === 0) return null;

    return desired.filter((repo) => !installed.has(repo.toLowerCase())).sort();
  },
);

/** Installed gh extensions with an upgrade, from gh's dry run, or null when it fails. */
export const ghUpgrades = (timeout: number) =>
  Extension.checkUpgrades({ timeout: `${timeout} seconds` }).pipe(
    Effect.map((upgrades) =>
      upgrades
        .filter((upgrade) => upgrade.status === "upgraded")
        .map((upgrade) => `${upgrade.name} ${upgrade.from} -> ${upgrade.to}`),
    ),
    Effect.orElseSucceed(() => null),
  );

/** A failed command in one line: the command and its first stderr line. */
const commandFailure = (error: CommandError) => {
  const [program = "", ...args] = error.command.split(" ");
  const [detail] = error.stderr.split("\n", 1);

  return `${[basename(program), ...args].join(" ")} exited ${error.exitCode}${detail ? `: ${detail}` : ""}`;
};

/**
 * Pi, Plannotator and OpenCode plugins with an update, or null with the
 * reason when the check fails.
 */
export const agentPlugins = (timeout: number) =>
  pendingAgentPlugins.pipe(
    Effect.map((plugins) => ({ plugins, pluginsError: null })),
    Effect.timeoutOrElse({
      duration: `${timeout} seconds`,
      orElse: () =>
        Effect.succeed({
          plugins: null,
          pluginsError: `timed out after ${timeout}s`,
        }),
    }),
    Effect.catchTag("CommandError", (error) =>
      Effect.succeed({ plugins: null, pluginsError: commandFailure(error) }),
    ),
    Effect.catch((error) =>
      Effect.succeed({ plugins: null, pluginsError: error.message }),
    ),
  );

/** One kind of pending work, as the bar, the OpenCode footer and `dot up` show it. */
export interface PendingGroup {
  /** Stable identifier. */
  readonly id:
    "dotfiles" | "skills" | "tools" | "plugins" | "packages" | "omarchy" | "gh";
  /** Display title. */
  readonly title: string;
  /** Nerd Font glyph for the bar. */
  readonly icon: string;
  /** Pending updates, one line each. */
  readonly pending: readonly string[];
  /** Missing installs, one line each. */
  readonly missing: readonly string[];
  /** Why `dot up` won't run this group yet, one line each. */
  readonly blocked: readonly string[];
  /** The check couldn't run. */
  readonly unknown: boolean;
  /** Why the check couldn't run, when it says. */
  readonly reason?: string;
  /** Checkouts that couldn't be fetched, one line each. */
  readonly unfetched?: readonly string[];
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** Split a status into its display groups, in update order. */
export const pendingGroups = (
  status: PendingStatus,
): readonly PendingGroup[] => [
  {
    id: "dotfiles",
    title: "Dotfiles",
    icon: "\uF4B5",
    pending:
      status.dot.state === "available" && status.dot.pending.length === 0
        ? ["Updates available"]
        : status.dot.pending,
    missing: [],
    blocked: status.dot.blocked ?? [],
    unknown: status.dot.state === "unknown",
    unfetched: status.dot.unfetched,
  },
  {
    id: "skills",
    title: "Skills",
    icon: "\uF404",
    pending:
      status.skills && status.skills.behind > 0
        ? [
            `${plural(status.skills.behind, "commit")} behind${status.skills.changed.length > 0 ? `: ${status.skills.changed.join(", ")}` : ""}`,
          ]
        : [],
    missing: [],
    blocked: [],
    unknown: status.skills === null,
  },
  {
    id: "tools",
    title: "mise tools",
    icon: "\uF0AD",
    pending: (status.tools?.outdated ?? []).map(
      ({ name, current, latest }) => `${name} ${current} -> ${latest}`,
    ),
    missing: status.tools?.missing ?? [],
    blocked: [],
    unknown: status.tools === null,
  },
  {
    id: "plugins",
    title: "Agent plugins",
    icon: "\uF1E6",
    pending: status.plugins ?? [],
    missing: [],
    blocked: [],
    unknown: status.plugins === null,
    reason: status.pluginsError ?? undefined,
  },
  {
    id: "packages",
    title: "Packages",
    icon: "\uF487",
    pending: status.packages.pending,
    missing: status.packages.missing,
    blocked: [],
    unknown: !status.packages.repoChecked || !status.packages.aurChecked,
    reason: status.packages.error ?? undefined,
  },
  {
    id: "omarchy",
    title: "Omarchy",
    icon: "\uF303",
    pending: status.omarchy ?? [],
    missing: [],
    blocked: (status.omarchyPatches ?? []).map(
      (name) => `${name} no longer applies`,
    ),
    unknown: status.omarchy === null,
    reason: status.omarchyError ?? undefined,
  },
  {
    id: "gh",
    title: "gh extensions",
    icon: "\uF408",
    pending: status.ghUpgrades ?? [],
    missing: status.gh ?? [],
    blocked: [],
    unknown: status.gh === null || status.ghUpgrades === null,
  },
];

/** Whether a group has anything to do. */
export const hasWork = (group: PendingGroup) =>
  group.pending.length > 0 || group.missing.length > 0;

/** A group's pending, missing and blocked lines, missing and blocked ones marked. */
export const groupLines = (group: PendingGroup) => [
  ...group.blocked.map((line) => `Blocked: ${line}`),
  ...group.missing.map((name) => `${name} (missing)`),
  ...group.pending,
];

/**
 * Check the dotfiles Omarchy patches against the pending Omarchy package.
 * Returns the patches that no longer apply, or none when nothing is pending
 * or the check couldn't run.
 */
export const omarchyPatchDrift = Effect.fn("PendingUpdates.omarchyPatches")(
  function* (pendingOmarchy: readonly string[] | null, timeout: number) {
    if (!pendingOmarchy || pendingOmarchy.length === 0) return [];

    const drift = yield* patchDrift(timeout);

    return drift?.failing ?? [];
  },
);

/** Run every check at once. */
export const checkAll = Effect.fn("PendingUpdates.checkAll")(function* (
  timeout: number,
  backoff?: AurBackoff,
) {
  const { omarchyCheck, pluginsCheck, ...checked } = yield* Effect.all(
    {
      dot: dotfiles(timeout),
      skills: skills(timeout),
      tools: tools(timeout),
      packages: packages(timeout, backoff),
      omarchyCheck: omarchy(timeout),
      pluginsCheck: agentPlugins(timeout),
      gh: ghExtensions(),
      ghUpgrades: ghUpgrades(timeout),
    },
    { concurrency: "unbounded" },
  );

  const status: PendingStatus = {
    ...checked,
    ...omarchyCheck,
    ...pluginsCheck,
    omarchyPatches: yield* omarchyPatchDrift(omarchyCheck.omarchy, timeout),
  };

  return status;
});

/**
 * @file `dot up`: check everything, pick from the groups with work, then run
 * them in order. A stage the check found no work for only runs when an
 * earlier stage changed something it applies, such as stow after a dotfiles
 * pull that brings new links.
 */

import { Extension } from "@timmo001/effect-gh/cli";
import { Cause, Clock, Effect } from "effect";
import { Prompt } from "effect/cli";
import { DotDiff } from "../git/services/DotDiff.js";
import { isAgent } from "../lib/agent.js";
import { cliStyler, type Styler } from "../lib/ansi.js";
import { writeText } from "../git/commands/rows.js";
import { gitOutput } from "../lib/git.js";
import { plural } from "../lib/runSummary.js";
import { renderTable, truncate, type Cell } from "../lib/table.js";
import { SKILLS_CHECKOUT } from "../lib/skillsMaintenance.js";
import { formatCause } from "../lib/schema.js";
import { DOT_BIN } from "../lib/paths.js";
import { installGhExtensions } from "../lib/ghExtensions.js";
import { openHerdrRepo } from "./HerdrRepoOpen.js";
import {
  loadPrivatePackageRepoConfig,
  privatePackageRepoIncludeRegistered,
} from "../doctor/checks/packages.js";
import {
  privatePackageMirrorCurrent,
  setupPrivatePackageRepo,
} from "./SetupPrivateRepo.js";
import { syncRootFirstParty } from "../lib/firstPartyPackages.js";
import { syncRootLanDirect } from "../lib/lanDirect.js";
import { syncRootBtrfsBalance } from "../lib/btrfsBalance.js";
import { syncRootLidSuspend } from "../lib/lidSuspend.js";
import { patchDrift, syncRootPatches } from "../lib/omarchyPatches.js";
import { syncStationSystem } from "../lib/stationSystem.js";
import { installMissingArchPackages } from "../lib/packageSetup.js";
import { autoUpdate, hasPodman } from "../lib/podman.js";
import {
  agentPlugins,
  checkAll,
  groupLines,
  pendingGroups,
  tools as checkTools,
  type PendingGroup,
  type PendingStatus,
} from "../lib/pendingUpdates.js";
import {
  hasLocalUpdateWork,
  pendingUpdateMaintenance,
  pullKeepsLocalWork,
} from "../lib/updateMaintenance.js";
import {
  done,
  logRepoChanges,
  logUpdateSummary,
  notable,
  skip,
  warn,
  withStage,
  type MiseToolChange,
  type RecapEntry,
  type UpdatedRepo,
} from "../lib/updateSummary.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { Config } from "../services/Config.js";
import { OutputLog } from "../services/OutputLog.js";
import type { DiffRepo } from "../types.js";
import {
  CORE_CHECK_CATEGORIES,
  isUpStage,
  reportPendingUpdates,
  UP_GROUPS,
  UPDATE_CHECK_AVAILABLE_EXIT,
  UPDATE_CHECK_ERROR_EXIT,
  type UpdateOptions,
  type UpGroup,
} from "./Update.js";
import { runUpStage, type UpStageResult } from "./UpStage.js";
import { restartDot } from "../lib/selfUpdate.js";
import { saveStatus } from "./Updates.js";

/** Seconds each check may take. */
const CHECK_TIMEOUT = 120;

const GROUP_INFO: Record<
  UpGroup,
  { readonly title: string; readonly description: string }
> = {
  dotfiles: {
    title: "Dotfiles",
    description:
      "Pull the public and private dotfiles and their pinned submodules, and rebuild dot",
  },
  skills: {
    title: "Skills",
    description:
      "Move the skills checkout to the latest main, rebuild skill-maintenance and relink skills",
  },
  repos: {
    title: "Repositories",
    description:
      "Pull tracked repositories that are behind, leaving any with work in progress alone",
  },
  stow: {
    title: "Stow",
    description: "Generate completions, sync MCP config and skills, and stow",
  },
  tools: {
    title: "Mise tools",
    description:
      "Install missing mise tools and upgrade the rest, with no release delay",
  },
  plugins: {
    title: "Agent plugins",
    description: "Update the Pi, Plannotator and OpenCode plugins",
  },
  "first-party": {
    title: "First-party packages",
    description:
      "Upgrade the packages from the signed [timmo] repository without a password, and restart what still runs an old binary",
  },
  containers: {
    title: "Podman containers",
    description:
      "Pull new images for the containers marked AutoUpdate=registry, restart them and prune unused images",
  },
  herdr: {
    title: "Herdr",
    description: "Sync SSH keys and saved hc machines",
  },
  agents: {
    title: "Agents",
    description:
      "Sync agent instructions, and reload running agents when skills or plugins changed",
  },
  shell: {
    title: "Shell",
    description: "Refresh shell modules and start the doctor check",
  },
  gh: {
    title: "gh extensions",
    description: "Install missing gh extensions and upgrade the installed ones",
  },
  packages: {
    title: "Missing packages",
    description: "Install packages from the public and private lists",
  },
  system: {
    title: "System",
    description:
      "Apply Station's lid, boot target and lingering settings, then upgrade the system packages with pacman -Syu",
  },
};

/** A check line for a stow package with links to apply. */
const isStowLine = (line: string) => line.endsWith(" needs stow");

/** A check line for a Herdr plugin pin to restore. */
const isHerdrPinLine = (line: string) =>
  / Herdr pin .* needs restoring$/.test(line);

/**
 * Which `dot up` stage or group handles each line of the check's work:
 * tracked repository pulls go to repos, stow and Herdr pin maintenance to
 * stow and herdr, and the rest of the dotfiles work to the dotfiles stage.
 */
const groupWork = (
  groups: readonly PendingGroup[],
  repoPulls: readonly RepoPull[],
  firstParty: readonly string[],
  containers: readonly string[],
) => {
  const byId = new Map(groups.map((group) => [group.id, group]));

  const lines = (...ids: PendingGroup["id"][]) =>
    ids.flatMap((id) => {
      const group = byId.get(id);

      return group ? groupLines(group) : [];
    });

  const packages = byId.get("packages");
  const dotfiles = lines("dotfiles");
  const isPull = (line: string) => repoPulls.some((repo) => repo.line === line);

  return {
    dotfiles: dotfiles.filter(
      (line) => !isPull(line) && !isStowLine(line) && !isHerdrPinLine(line),
    ),
    skills: lines("skills"),
    repos: dotfiles.filter(isPull),
    stow: dotfiles.filter(isStowLine),
    tools: lines("tools"),
    plugins: lines("plugins"),
    "first-party": firstParty,
    containers,
    herdr: dotfiles.filter(isHerdrPinLine),
    agents: [],
    shell: [],
    gh: lines("gh"),
    packages: (packages?.missing ?? []).map((name) => `${name} (missing)`),
    system: [
      ...(packages?.pending ?? []).filter((line) => !firstParty.includes(line)),
      ...lines("omarchy"),
    ],
  } satisfies Record<UpGroup, readonly string[]>;
};

/**
 * Whether a stage the check found no work for still needs to run, because a
 * stage before it changed something it applies: a dotfiles pull can bring
 * stow links, mise config, Herdr pins and agent instructions; a mise upgrade
 * can move the Plannotator CLI its plugins follow; changed skills or plugins
 * need running agents reloaded; and the shell refreshes after any change.
 * Stow, tools, plugins and Herdr are checked again before they run.
 */
const followsOn = (
  group: UpGroup,
  changed: ReadonlySet<UpGroup>,
  reload: boolean,
) => {
  switch (group) {
    case "stow":
    case "tools":
    case "herdr":
      return changed.has("dotfiles");
    case "plugins":
      return changed.has("tools");
    case "agents":
      return changed.has("dotfiles") || reload;
    case "shell":
      return changed.size > 0;
    default:
      return false;
  }
};

/**
 * The stow and Herdr pin work the update check finds in the dotfiles, so a
 * dotfiles pull only brings in the stages its changes need.
 */
const dotfilesMaintenance = Effect.gen(function* () {
  const repos = yield* (yield* DotDiff).getAll({
    categories: new Set(["dotfiles"]),
  });

  const pending = yield* Effect.forEach(repos, pendingUpdateMaintenance);

  return pending.flat();
}).pipe(Effect.withSpan("Up.dotfilesMaintenance"));

/** Check a follow-on stage again, now earlier stages have run, for whether it has work. */
const stillNeeded = Effect.fn("Up.stillNeeded")(function* <R>(
  group: UpGroup,
  maintenance: Effect.Effect<readonly string[] | null, never, R>,
) {
  if (group === "stow" || group === "herdr") {
    const pending = yield* maintenance;

    return (
      pending === null ||
      pending.some(group === "stow" ? isStowLine : isHerdrPinLine)
    );
  }

  if (group === "tools") {
    const status = yield* checkTools(CHECK_TIMEOUT);

    return (
      status === null || status.outdated.length > 0 || status.missing.length > 0
    );
  }

  if (group === "plugins") {
    const { plugins } = yield* agentPlugins(CHECK_TIMEOUT);

    return plugins === null || plugins.length > 0;
  }

  return true;
});

/**
 * Split a pending work line into its item and change cells by its shape,
 * leaving unknown shapes as a plain item.
 */
const workCells = (style: Styler, line: string): readonly [Cell, Cell] => {
  const blocked = /^Blocked: (.*)$/.exec(line);

  if (blocked)
    return [
      { text: blocked[1] ?? "" },
      { text: "blocked", paint: style.error },
    ];

  const missing = /^(.*) \(missing\)$/.exec(line);

  if (missing)
    return [
      { text: missing[1] ?? "", paint: style.accent },
      { text: "missing", paint: style.warn },
    ];

  const version = /^(\S+) (\S+) -> (\S+)$/.exec(line);

  if (version) {
    const [, name = "", from = "", to = ""] = version;

    return [
      { text: name, paint: style.accent },
      {
        text: `${from} -> ${to}`,
        paint: (text) => {
          const [old = "", next] = text.split(" -> ");

          return next === undefined
            ? style.warn(text)
            : `${style.warn(old)} ${style.dim("->")} ${style.success(next)}`;
        },
      },
    ];
  }

  const behind = /^(?:(.+): )?(\d+ (?:commits? )?behind)(.*)$/.exec(line);

  if (behind) {
    const [, name = "", count = "", rest = ""] = behind;

    return [
      { text: name, paint: style.accent },
      {
        text: `${count}${rest}`,
        paint: (text) =>
          text.startsWith(count)
            ? `${style.success(count)}${style.dim(text.slice(count.length))}`
            : style.success(text),
      },
    ];
  }

  return [{ text: line }, { text: "" }];
};

/** A row of the pending table: a work line, or a group's status without one. */
interface PendingRow {
  /** The group's title. */
  readonly group: string;
  /** A pending work line, split into item and change. */
  readonly line?: string;
  /** The item shown when there's no work line, such as why a check failed. */
  readonly item?: Cell;
  /** The change shown when there's no work line. */
  readonly change?: Cell;
}

/** A Group, Item and Change table of pending work rows. */
const pendingTable = (
  style: Styler,
  title: string,
  rows: readonly PendingRow[],
) =>
  renderTable({
    title,
    groupHeader: "Group",
    // Versions are worth more than full names, so only items shrink.
    columns: [{ header: "Item", flex: true }, { header: "Change" }],
    rows: rows.map((row) => ({
      group: row.group,
      cells:
        row.line === undefined
          ? [row.item ?? "", row.change ?? ""]
          : workCells(style, row.line),
    })),
    style,
  });

/** How many items a picker row has pending. */
const countLabel = (lines: readonly string[]) =>
  lines.length > 0 ? plural(lines.length, "item") : "nothing pending";

/** A tracked repository outside the dotfiles that only needs pulling. */
interface RepoPull {
  /** Checkout path. */
  readonly path: string;
  /** Its line in the update check. */
  readonly line: string;
}

/**
 * Match the check's pending lines to tracked repositories outside the
 * dotfiles, so the check's skips for local work still apply.
 */
const repoPulls = (
  repos: readonly DiffRepo[],
  pending: readonly string[],
): readonly RepoPull[] =>
  repos.flatMap((repo) => {
    if (CORE_CHECK_CATEGORIES.has(repo.category) || repo.behind === 0)
      return [];

    const line = pending.find((item) => item.startsWith(`${repo.name}: `));

    return line ? [{ path: repo.path, line }] : [];
  });

/**
 * Repositories the update check would pull: behind upstream, and not blocked
 * by local work a fast-forward would touch.
 *
 * A dotfiles restart only carries the picked group names. The repos stage
 * treats an empty path list as "every safe default-branch repository", which
 * drops feature-branch pulls the check already showed, so a restarted run
 * rebuilds this list instead of passing nothing.
 */
const pendingRepoPulls = Effect.fn("Up.pendingRepoPulls")(function* () {
  const log = yield* OutputLog;

  const repos = yield* (yield* DotDiff)
    .getAll()
    .pipe(
      Effect.catch((error) =>
        log
          .warn(
            `Could not rescan tracked repositories, so only safe default-branch checkouts will be pulled: ${error.message}`,
          )
          .pipe(Effect.as<readonly DiffRepo[]>([])),
      ),
    );

  const chosen = yield* Effect.forEach(
    repos.filter(
      (repo) => !CORE_CHECK_CATEGORIES.has(repo.category) && repo.behind > 0,
    ),
    (repo) =>
      Effect.gen(function* () {
        if (
          (yield* hasLocalUpdateWork(repo)) &&
          !(yield* pullKeepsLocalWork(repo))
        )
          return null;

        return {
          path: repo.path,
          line: `${repo.name}: ${repo.behind} behind`,
        } satisfies RepoPull;
      }).pipe(
        Effect.catch((error) =>
          log
            .warn(
              `Could not check ${repo.name}, so it won't be pulled: ${error.message}`,
            )
            .pipe(Effect.as(null)),
        ),
      ),
    { concurrency: 6 },
  );

  return chosen.flatMap((repo) => (repo === null ? [] : [repo]));
});

/**
 * Log the commits and changed files each pending pull brings in, from where
 * the checkout and its upstream split, as the Git panel shows incoming changes.
 */
const logIncoming = Effect.fn("Up.incoming")(function* (
  status: PendingStatus,
  repos: readonly DiffRepo[],
) {
  const log = yield* OutputLog;

  const behind = [
    ...repos.flatMap((repo) =>
      repo.behind > 0 ? [{ name: repo.name, path: repo.path, to: "@{u}" }] : [],
    ),
    ...(status.skills && status.skills.behind > 0
      ? [{ name: "skills", path: SKILLS_CHECKOUT, to: "origin/main" }]
      : []),
  ];

  const ranges = yield* Effect.forEach(
    behind,
    (repo) =>
      gitOutput(["merge-base", "HEAD", repo.to], { cwd: repo.path }).pipe(
        Effect.map((base) => [{ ...repo, from: base.trim() }]),
        Effect.orElseSucceed(() => []),
      ),
    { concurrency: "unbounded" },
  );

  yield* logRepoChanges(ranges.flat());

  if (ranges.some((range) => range.length > 0)) yield* log.info("");
});

/**
 * The containers `podman auto-update --dry-run` would update, as `name
 * (image)` lines. Empty without Podman or marked containers, so the picker
 * only offers the stage when there's an update to apply.
 */
const pendingContainers = Effect.gen(function* () {
  const log = yield* OutputLog;

  if (!(yield* hasPodman)) return [];

  const reports = yield* autoUpdate(true).pipe(
    Effect.catch((error) =>
      log
        .warn(`Could not check for container updates: ${error.message}`)
        .pipe(Effect.as([])),
    ),
  );

  return reports.flatMap((report) =>
    report.Updated === "pending"
      ? [`${report.ContainerName} (${report.Image})`]
      : [],
  );
}).pipe(Effect.withSpan("Up.pendingContainers"));

/** Options for `dot up`. */
export interface UpOptions extends UpdateOptions {
  /** Offer every group, even those with nothing pending. */
  readonly force?: boolean;
  /** Groups offered but not picked, carried across restart handoffs so they don't run as follow-ons. */
  readonly declined?: readonly UpGroup[];
  /** Stages that changed something before a restart handoff, so the stages that apply it follow. */
  readonly changed?: readonly UpGroup[];
}

const interactive = () =>
  process.stdin.isTTY === true && process.stdout.isTTY === true;

/**
 * Without a terminal, prompts such as the group picker and omarchy update's
 * sudo password hang, so once the check finds work, rerun `dot up` in a Herdr tab in the dotfiles
 * workspace, where the user can answer them and an agent can read the pane.
 * Fails the run when Herdr can't open one.
 */
const handOffToHerdr = Effect.fn("Up.handOffToHerdr")(function* (
  opts: UpOptions,
) {
  const config = yield* Config;
  const log = yield* OutputLog;

  const command = [
    "dot",
    "up",
    ...(opts.force ? ["--force"] : []),
    ...(opts.yes ? ["--yes"] : []),
    ...(opts.selfUpdate === false ? ["--no-self-update"] : []),
    ...(opts.reload === false ? ["--no-reload"] : []),
  ].join(" ");

  const opened = yield* openHerdrRepo({
    layout: "tab",
    label: "Dotfiles",
    directory: config.publicDotfiles,
    tabLabel: "dot up",
    command,
  }).pipe(
    Effect.map((result) => result.paneId),
    Effect.catchCause((cause) =>
      log
        .error(
          `dot up needs a terminal and could not open one in Herdr: ${formatCause(Cause.squash(cause))}`,
        )
        .pipe(Effect.as(null)),
    ),
  );

  if (opened === null) {
    yield* log.info("Run dot up in a terminal instead");
    process.exitCode = 1;

    return;
  }

  yield* log.success(`Running ${command} in Herdr terminal ${opened}`);
  yield* log.info(`Follow it with hc read ${opened}`);
});

/**
 * The checks each `dot up` group's work comes from, so a failed check shows
 * the groups it feeds as unavailable. Agents and shell have no check of their
 * own: they only run as follow-ons, so the overview leaves them out.
 */
const CHECK_SOURCES: Partial<Record<UpGroup, readonly PendingGroup["id"][]>> = {
  dotfiles: ["dotfiles"],
  skills: ["skills"],
  repos: ["dotfiles"],
  stow: ["dotfiles"],
  tools: ["tools"],
  plugins: ["plugins"],
  "first-party": ["packages"],
  containers: [],
  herdr: ["dotfiles"],
  gh: ["gh"],
  packages: ["packages"],
  system: ["packages", "omarchy"],
};

/**
 * Check everything and log one table of every checked `dot up` group, with
 * its pending items or whether it's up to date, then the incoming commits.
 * `dot up` and `dot up --check` both open with it, so they always agree.
 */
const checkOverview = Effect.gen(function* () {
  const log = yield* OutputLog;

  yield* log.section("Checking For Updates");

  const [status, containers] = yield* log.withSpinner(
    "Checking everything",
    Effect.all([checkAll(CHECK_TIMEOUT), pendingContainers], {
      concurrency: 2,
    }),
  );

  yield* saveStatus(status).pipe(Effect.ignore);

  // The check has just fetched, so this scan reads the cached upstreams.
  const repos = yield* (yield* DotDiff)
    .getAll()
    .pipe(Effect.orElseSucceed((): readonly DiffRepo[] => []));

  const pulls = repoPulls(repos, status.dot.pending);
  const groups = pendingGroups(status);

  const work = groupWork(
    groups,
    pulls,
    status.packages.firstParty ?? [],
    containers,
  );

  const failed = new Map(
    groups
      .filter((group) => group.unknown)
      .map((group) => [group.id, group.reason]),
  );

  const style = cliStyler();
  let unavailable = false;

  const rows = UP_GROUPS.flatMap((group): PendingRow[] => {
    const sources = CHECK_SOURCES[group];
    const title = GROUP_INFO[group].title;

    if (sources === undefined) return [];

    if (work[group].length > 0)
      return work[group].map((line) => ({ group: title, line }));

    if (sources.some((id) => failed.has(id))) {
      unavailable = true;

      return [
        {
          group: title,
          item: {
            text: sources.flatMap((id) => failed.get(id) ?? []).join("; "),
            paint: style.dim,
          },
          change: { text: "unavailable", paint: style.warn },
        },
      ];
    }

    return [{ group: title, change: { text: "up to date", paint: style.dim } }];
  });

  for (const line of pendingTable(style, "Updates", rows))
    yield* log.info(line);

  const hasWork = UP_GROUPS.some((group) => work[group].length > 0);

  if (
    work.dotfiles.length > 0 ||
    work.repos.length > 0 ||
    work.skills.length > 0
  )
    yield* logIncoming(status, repos);

  if (!hasWork && !unavailable) yield* log.success("Everything is up to date");

  return { work, pulls, hasWork, unavailable };
}).pipe(Effect.withSpan("Up.checkOverview"));

/** Report everything pending, exiting 10 when there is work and 2 when a check failed. */
export const upCheck = Effect.gen(function* () {
  const log = yield* OutputLog;
  const overview = yield* checkOverview;

  if (overview.hasWork) yield* log.info("Run `dot up` to apply.");

  yield* Effect.sync(() => {
    process.exitCode = overview.hasWork
      ? UPDATE_CHECK_AVAILABLE_EXIT
      : overview.unavailable
        ? UPDATE_CHECK_ERROR_EXIT
        : 0;
  });
}).pipe(Effect.withSpan("Up.check"));

/** Pick the groups to run from those with work, all ticked. */
const pickGroups = Effect.fn("Up.pick")(function* (
  work: Record<UpGroup, readonly string[]>,
  opts: UpOptions,
) {
  const offered: UpGroup[] = UP_GROUPS.filter(
    (group) => opts.force || work[group].length > 0,
  );

  if (opts.yes) return { offered, picked: offered };

  // Rows are plain padded columns: the prompt measures and underlines titles
  // itself, and the pending table above already lists the items.
  const nameWidth = Math.max(
    ...offered.map((group) => GROUP_INFO[group].title.length),
  );

  const countWidth = Math.max(
    ...offered.map((group) => countLabel(work[group]).length),
  );

  // Paging marker, checkbox and the gaps between columns.
  const room = (process.stdout.columns ?? 80) - 8 - nameWidth - countWidth - 4;

  const picked = yield* Prompt.run(
    Prompt.MultiSelect({
      message: "Choose updates:",
      choices: offered.map((group) => ({
        title: `${GROUP_INFO[group].title.padEnd(nameWidth)}  ${countLabel(work[group]).padEnd(countWidth)}  ${truncate(GROUP_INFO[group].description, room)}`,
        value: group,
        selected: true,
      })),
    }),
  ).pipe(
    // Quitting leaves the cursor at the end of the last row, so move past it.
    Effect.catchTag("QuitError", () =>
      writeText("\n").pipe(Effect.as(offered.slice(0, 0))),
    ),
    // NodeTerminal retains its raw readline resource for a 10 ms idle window.
    Effect.tap(() => Effect.sleep("20 millis")),
  );

  return { offered, picked };
});

/** Offer a Herdr agent to fix patches that no longer apply. */
const offerPatchAgent = Effect.fn("Up.offerPatchAgent")(function* (
  failing: readonly string[],
) {
  const config = yield* Config;
  const executor = yield* CommandExecutor;
  const log = yield* OutputLog;

  if (!interactive() || isAgent()) {
    yield* log.info(
      "Fix the patches in scripts/.local/share/omarchy-patches, then run dot up again",
    );

    return;
  }

  const open = yield* Prompt.run(
    Prompt.Confirm({
      message: "Open an agent in Herdr to fix them?",
      initial: true,
    }),
  ).pipe(
    Effect.catchTag("QuitError", () => Effect.succeed(false)),
    Effect.tap(() => Effect.sleep("20 millis")),
  );

  if (!open) return;

  yield* executor.inherit(DOT_BIN, [
    "herdr",
    "repo",
    "open",
    "--agent",
    "opencode2",
    "--prompt",
    `The pending Omarchy update no longer takes these dotfiles patches: ${failing.join(", ")}. Update them in scripts/.local/share/omarchy-patches against the new Omarchy, check each with \`dot up --check\`, then run \`dot up\`.`,
    "dotfiles",
    config.publicDotfiles,
  ]);
});

/** Install the first-party upgrade unit and polkit rule root-owned when they changed. */
const firstPartyRootSync = Effect.gen(function* () {
  const synced = yield* syncRootFirstParty();

  return synced === null
    ? warn("Could not install the first-party upgrade unit")
    : synced
      ? done("Installed the first-party upgrade unit")
      : skip("First-party upgrade unit already current");
}).pipe(Effect.withSpan("Up.firstPartyRootSync"));

/** Register the private pacman repo before pacman needs it, and resync its mirror when the clone has moved on. */
const ensurePrivateRepo = Effect.gen(function* () {
  const config = yield* Config;
  const log = yield* OutputLog;

  if (!config.canUsePrivate) return;

  const repo = yield* loadPrivatePackageRepoConfig(config);

  if (!repo) return;

  const registered = yield* privatePackageRepoIncludeRegistered();

  if (registered && (yield* privatePackageMirrorCurrent(repo))) return;

  yield* log.info(
    registered
      ? "Syncing the private pacman repo mirror"
      : "Registering the private pacman repo",
  );
  yield* setupPrivatePackageRepo(repo).pipe(
    Effect.catch((error) =>
      log.warn(`Could not set up the private pacman repo: ${error.message}`),
    ),
  );
}).pipe(Effect.withSpan("Up.ensurePrivateRepo"));

/**
 * Station's system step: a plain pacman upgrade, since CachyOS has no
 * `omarchy update`. Ticking System in the picker already confirmed it.
 */
const pacmanSystemUpdate = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  yield* ensurePrivateRepo;

  const exitCode = yield* executor.inherit("sudo", ["pacman", "-Syu"]);

  if (exitCode !== 0) {
    process.exitCode = exitCode;

    return warn(`pacman -Syu exited ${exitCode}`);
  }

  return notable("Ran pacman -Syu");
}).pipe(Effect.withSpan("Up.pacmanSystem"));

/** The Omarchy system step, held back when the patches no longer apply. */
const systemUpdate = Effect.gen(function* () {
  const config = yield* Config;
  const executor = yield* CommandExecutor;
  const log = yield* OutputLog;

  if (!config.omarchy.enabled) return yield* pacmanSystemUpdate;

  const drift = yield* patchDrift(CHECK_TIMEOUT);

  if (drift && drift.failing.length > 0) {
    yield* log.error(
      `Held back omarchy update: ${drift.failing.join(", ")} no longer ${drift.failing.length === 1 ? "applies" : "apply"} to the pending Omarchy`,
    );
    yield* offerPatchAgent(drift.failing);
    process.exitCode = 1;

    return warn(`System update held back (${drift.failing.join(", ")})`);
  }

  yield* ensurePrivateRepo;

  // Ticking System in the picker already confirmed it, so skip Omarchy's own
  // ready prompt. -y also makes Omarchy's later prompts unattended.
  const exitCode = yield* executor.inherit("omarchy", ["update", "-y"]);

  if (exitCode !== 0) {
    process.exitCode = exitCode;

    return warn(`omarchy update exited ${exitCode}`);
  }

  return notable("Ran omarchy update");
}).pipe(Effect.withSpan("Up.system"));

const ghUpgrade = Effect.gen(function* () {
  yield* installGhExtensions;

  const exitCode = yield* Extension.upgradeAll({
    interactive: true,
    timeout: null,
  }).pipe(
    Effect.as(0),
    Effect.catchTag("GhCommandError", (error) =>
      Effect.succeed(error.exitCode),
    ),
    Effect.orElseSucceed(() => 1),
  );

  return exitCode === 0
    ? done("Installed and upgraded gh extensions")
    : warn(`gh extension upgrade exited ${exitCode}`);
}).pipe(Effect.withSpan("Up.gh"));

/**
 * Run `dot up`. A fresh run checks everything and asks which groups to run;
 * a run restarted by the dotfiles self-update carries its groups instead.
 */
export const up = Effect.fn("Up.run")(function* (opts: UpOptions) {
  const log = yield* OutputLog;
  const startedAt = opts.startedAt ?? (yield* Clock.currentTimeMillis);
  const changed = new Set<UpGroup>(opts.changed ?? []);
  const restarted = (opts.groups?.length ?? 0) > 0 || changed.size > 0;

  let groups: readonly UpGroup[];
  let declined: ReadonlySet<UpGroup> = new Set(opts.declined ?? []);
  let pulls: readonly RepoPull[] = [];

  if (restarted) {
    groups = opts.groups ?? [];

    // The handoff keeps group names only. Rebuild the check's pull list so
    // the repos stage does not fall through to its unnamed default-branch scan.
    if (groups.includes("repos")) pulls = yield* pendingRepoPulls();
  } else {
    const overview = yield* checkOverview;

    pulls = overview.pulls;

    if (!opts.force && !overview.hasWork) return;

    // Only work that needs prompts answered opens a Herdr tab.
    if (!interactive()) return yield* handOffToHerdr(opts);

    const choice = yield* pickGroups(overview.work, opts);

    groups = choice.picked;
    declined = new Set(
      choice.offered.filter((group) => !choice.picked.includes(group)),
    );
  }

  if (groups.length === 0 && changed.size === 0) {
    yield* log.info("Nothing picked");

    return;
  }

  const picked = new Set(groups);
  const ran = new Set<UpGroup>();
  const updatedRepos: UpdatedRepo[] = [];
  const miseToolChanges: MiseToolChange[] = [];
  const actions: RecapEntry[] = [];
  let agentsNeedReload = false;

  // Only scanned when a dotfiles pull might need stow or Herdr, then reused.
  const maintenance = yield* Effect.cached(
    dotfilesMaintenance.pipe(
      Effect.catchCause((cause) =>
        log
          .warn(
            `Could not check the dotfiles for stow and Herdr work, so both run: ${formatCause(cause)}`,
          )
          .pipe(Effect.as(null)),
      ),
    ),
  );

  for (const [index, group] of UP_GROUPS.entries()) {
    if (!picked.has(group)) {
      if (
        declined.has(group) ||
        !followsOn(group, changed, agentsNeedReload) ||
        !(yield* stillNeeded(group, maintenance))
      )
        continue;
    }

    yield* log.section(GROUP_INFO[group].title);
    yield* log.info(
      picked.has(group)
        ? GROUP_INFO[group].description
        : `${GROUP_INFO[group].description}, to apply what changed`,
    );
    ran.add(group);

    // Group this stage's recap entries under its title.
    const recapFrom = actions.length;

    const stampRecap = () =>
      actions.splice(
        recapFrom,
        Infinity,
        ...actions.slice(recapFrom).map(withStage(GROUP_INFO[group].title)),
      );

    if (isUpStage(group)) {
      // The stage itself never asks for a password, so set up the unit it
      // starts first, while there's a terminal to ask in.
      if (group === "first-party") actions.push(yield* firstPartyRootSync);

      // Stages never prompt, so a spinner can hold the bottom line throughout.
      const result: UpStageResult = yield* log.withSpinner(
        GROUP_INFO[group].title,
        runUpStage(group, {
          repos: group === "repos" ? pulls.map((repo) => repo.path) : [],
          reload: opts.reload !== false && agentsNeedReload,
          refreshStatus: false,
        }),
      );

      updatedRepos.push(...result.updatedRepos);
      miseToolChanges.push(...result.miseTools);
      actions.push(...result.actions);
      agentsNeedReload ||= result.skillsChanged || result.pluginsChanged;

      if (result.changed) changed.add(group);

      if (result.failed) process.exitCode = 1;

      // The later stages run with the code the pull just brought in.
      if (group === "dotfiles" && result.restartNeeded) {
        const rest = UP_GROUPS.slice(index + 1).filter((next) =>
          picked.has(next),
        );

        stampRecap();
        yield* logUpdateSummary(
          updatedRepos,
          miseToolChanges,
          actions,
          startedAt,
        );
        yield* log.info("Restarting dot up with the rebuilt binary");
        yield* restartDot([
          "up",
          ...rest.flatMap((next) => ["--group", next]),
          ...[...declined].flatMap((next) => ["--declined", next]),
          ...[...changed].flatMap((next) => ["--changed", next]),
          ...(opts.yes ? ["--yes"] : []),
          ...(opts.reload === false ? ["--no-reload"] : []),
          "--started-at",
          String(startedAt),
        ]);

        return;
      }
    } else if (group === "gh") {
      actions.push(yield* ghUpgrade);
    } else if (group === "packages") {
      yield* installMissingArchPackages({ scope: "public" });
      yield* ensurePrivateRepo;
      yield* installMissingArchPackages({ scope: "private" });
      actions.push(done("Installed missing packages"));
    } else {
      if ((yield* Config).omarchy.enabled) {
        const synced = yield* syncRootPatches();

        actions.push(
          synced === null
            ? warn("Could not install the Omarchy patch hook")
            : synced
              ? done("Installed the Omarchy patch hook")
              : skip("Omarchy patch hook already current"),
        );
      } else {
        actions.push(...(yield* syncStationSystem));
      }

      if (!ran.has("first-party")) actions.push(yield* firstPartyRootSync);

      const lanDirect = yield* syncRootLanDirect();

      actions.push(
        lanDirect === null
          ? warn("Could not install the LAN-direct routing unit")
          : lanDirect
            ? done("Installed the LAN-direct routing unit")
            : skip("LAN-direct routing unit already current"),
      );

      const btrfsBalance = yield* syncRootBtrfsBalance();

      actions.push(
        btrfsBalance === null
          ? warn("Could not install the monthly btrfs balance timer")
          : btrfsBalance
            ? done("Installed the monthly btrfs balance timer")
            : skip("Monthly btrfs balance timer already current or not needed"),
      );

      const lidSuspend = yield* syncRootLidSuspend();

      actions.push(
        lidSuspend === null
          ? warn("Could not install the laptop lid-suspend setting")
          : lidSuspend
            ? done("Installed the laptop lid-suspend setting")
            : skip("Laptop lid-suspend setting already current or not needed"),
      );

      actions.push(yield* systemUpdate);
    }

    stampRecap();
  }

  if (!ran.has("system") && ran.has("stow")) {
    const synced = yield* syncRootPatches();
    const stow = withStage(GROUP_INFO.stow.title);

    if (synced) actions.push(stow(done("Installed the Omarchy patch hook")));
    else if (synced === null)
      actions.push(stow(warn("Could not install the Omarchy patch hook")));
  }

  yield* logUpdateSummary(updatedRepos, miseToolChanges, actions, startedAt);
  yield* reportPendingUpdates;
});

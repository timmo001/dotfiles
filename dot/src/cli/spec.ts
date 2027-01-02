import { Clock, Context, Duration, Effect, Option, Schema } from "effect";
import {
  Argument,
  CliError,
  CliOutput,
  Command,
  Flag,
  GlobalFlag,
  type HelpDoc,
  type Param,
} from "effect/cli";
import {
  agentScreenClaim,
  agentScreenBorder,
  agentScreenFlag,
  agentScreenGive,
  agentScreenLabel,
  agentScreenOff,
  agentScreenOn,
  agentScreenOpacity,
  agentScreenPadding,
  agentScreenPlace,
  agentScreenRelease,
  agentScreenSize,
  agentScreenStatus,
  agentScreenTake,
  agentScreenUnflag,
  agentScreenView,
  LABEL_STATES,
  PLACES,
  VIEW_MODES as AGENT_SCREEN_VIEW_MODES,
} from "../commands/AgentScreen.js";
import {
  OVERLAY_VIEWS,
  overlayApp,
  overlayAspect,
  overlayBorder,
  overlayCamera,
  overlayClose,
  overlayLabel,
  overlayMove,
  overlayMute,
  overlayNext,
  overlayOn,
  overlayOpen,
  overlayOpacity,
  overlayPadding,
  overlayPlace,
  overlayPlayPause,
  overlayPrevious,
  overlayReload,
  overlaySend,
  overlaySize,
  overlayStatus,
  overlayToggle,
  overlayView,
  overlayVolume,
} from "../commands/Overlay.js";
import {
  agentBrowserOff,
  agentBrowserOn,
  agentBrowserRecord,
  agentBrowserShot,
  agentBrowserStatus,
} from "../commands/AgentBrowser.js";
import { agentsSync } from "../commands/AgentsSync.js";
import { agentOxlint } from "../commands/AgentOxlint.js";
import { agentLint } from "../commands/AgentLint.js";
import { agentTools } from "../commands/AgentTools.js";
import { mcpServe } from "../mcp/commands/McpServe.js";
import { repoHook } from "../commands/RepoHook.js";
import { repoInduct } from "../commands/RepoInduct.js";
import { clean } from "../commands/Clean.js";
import { completions } from "../commands/Completions.js";
import { doctor } from "../commands/Doctor.js";
import { herdrModel, herdrRepoOpen } from "../commands/HerdrRepoOpen.js";
import { installedHerdrAgents } from "../commands/HerdrAgents.js";
import { herdrContext } from "../commands/HerdrContext.js";
import { herdrPaneMove } from "../commands/HerdrPaneMove.js";
import { herdrServerAction, herdrStart } from "../commands/HerdrServer.js";
import { init } from "../commands/Init.js";
import { install } from "../commands/Install.js";
import { isAgentCommand } from "../commands/IsAgent.js";
import { launchFloatingWebapp } from "../commands/LaunchFloatingWebapp.js";
import { linkGit } from "../commands/LinkGit.js";
import { linkNativeHost } from "../commands/LinkNativeHost.js";
import { linkOpen } from "../commands/LinkOpen.js";
import { plannotatorInbox } from "../commands/PlannotatorInbox.js";
import {
  omarchyPlugin,
  OmarchyPluginInput,
} from "../commands/OmarchyPlugin.js";
import {
  updatesRefresh,
  updatesStatus,
  updatesWatch,
} from "../commands/Updates.js";
import { daemonServe } from "../daemon/Server.js";
import { workTime } from "../commands/WorkTime.js";
import {
  servicesInvestigate,
  servicesLogs,
  servicesRunLogs,
  servicesNotify,
  servicesDismiss,
  servicesOnSchedule,
  servicesStart,
  servicesStop,
  servicesStatus,
  servicesWatch,
  servicesExport,
  servicesAct,
  servicesBusy,
} from "../commands/Services.js";
import {
  probeHttp,
  probeKopia,
  probeSyncthing,
} from "../commands/ServiceProbes.js";
import {
  backupChanged,
  backupSnapshot,
  backupTestRestore,
  backupVerify,
} from "../commands/Backup.js";
import { gitRefresh, gitWatch } from "../git/commands/Watch.js";
import { fansRun } from "../commands/Fans.js";
import { appWrittenPush } from "../commands/AppWritten.js";
import {
  gameLaunch,
  gameList,
  gameOff,
  gameOn,
  gameRun,
  gameSync,
} from "../commands/Game.js";
import { hdr } from "../commands/Hdr.js";
import {
  macropadApply,
  macropadRead,
  macropadRender,
} from "../commands/Macropad.js";
import {
  stationDesktopOff,
  stationDesktopOn,
  stationDesktopStatus,
  stationDesktopToggle,
  stationDesktopWatch,
  stationScreen,
} from "../commands/Station.js";
import {
  screenKeyboard,
  screenLast,
  screenMoonlight,
  screenMoonlightSession,
  screenOff,
  screenSteamBeta,
  screenOn,
  screenSetup,
  screenStatus,
} from "../commands/Screen.js";
import { screenSensor } from "../commands/ScreenSensor.js";
import { applyStationSystem } from "../lib/stationSystem.js";
import { tunnelRun } from "../commands/Tunnel.js";
import { privatePkgPublish } from "../commands/PrivatePkgPublish.js";
import { prQueue } from "../commands/PrQueue.js";
import { prReviews } from "../commands/PrReviews.js";
import { setupHerdrMachines } from "../commands/SetupHerdrMachines.js";
import { secretsPush } from "../commands/SecretsPush.js";
import { setupPrivateRepo } from "../commands/SetupPrivateRepo.js";
import { setupPublicRepo } from "../commands/SetupPublicRepo.js";
import { editSkillConsumer, runSkillsMaintenance } from "../commands/Skills.js";
import { runCommand } from "../commands/Run.js";
import { httpForward } from "../commands/HttpForward.js";
import {
  FRONTEND_SUITES,
  type FrontendSuite,
  coreDev,
  coreSetup,
  frontendBuild,
  frontendDev,
  frontendServe,
  frontendSuite,
  frontendTestE2e,
  homeAssistantDev,
  homeAssistantLogs,
  homeAssistantStatus,
  homeAssistantStop,
} from "../commands/HomeAssistant.js";
import { statusRun } from "../commands/StatusRun.js";
import { stow } from "../commands/Stow.js";
import { logRunSummary } from "../lib/runSummary.js";
import { cliStyler } from "../lib/ansi.js";
import { recapMessage } from "../lib/updateSummary.js";
import { snapshot } from "../commands/Snapshot.js";
import {
  sessionCurrent,
  sessionStatusOrCurrent,
} from "../commands/CurrentSession.js";
import {
  sessionCancel,
  sessionQueue,
  sessionSend,
} from "../commands/SessionMove.js";
import { sessionWatch } from "../commands/SessionWatch.js";
import { repos, searchRepos } from "../commands/Repos.js";
import { up, upCheck } from "../commands/Up.js";
import { upStage } from "../commands/UpStage.js";
import { reserveStdout } from "../lib/jsonStdout.js";
import {
  update,
  updateCheck,
  updateRepositories,
  UP_GROUPS,
  UP_STAGES,
  type UpStage,
} from "../commands/Update.js";
import { workspaceRelayout } from "../commands/WorkspaceRelayout.js";
import { RELOAD_PARTS, reload } from "../commands/Reload.js";
import { workspaceSetup } from "../commands/WorkspaceSetup.js";
import { configureFirewallRules } from "../lib/firewallSetup.js";
import { applyOmarchyShellConfig } from "../lib/omarchyShellConfig.js";
import { diffBarJson, diffPanelJson, diffRaw } from "../git/commands/Diff.js";
import { gitCommitRaw } from "../git/commands/Commit.js";
import { addToShepherd } from "../git/shepherdHandoff.js";
import { gitWeb } from "../git/commands/Web.js";
import { gitLog, gitLogShow } from "../git/commands/Log.js";
import { pullRequestsQuery } from "../git/commands/PullRequests.js";
import { issuesQuery } from "../git/commands/Issues.js";
import {
  notificationsBarJson,
  notificationsMarkRead,
} from "../git/commands/Notifications.js";
import { notificationsDismiss } from "../git/commands/NotificationDismiss.js";
import type { GitNotificationQueryOptions } from "../types.js";

/** Additional documentation sections attached to executable commands. */
export interface CliDocs {
  /** Substantive command reference prose beyond the terminal summary. */
  readonly description?: string;
  /** Named command modes rendered as preformatted lines. */
  readonly modes?: readonly string[];
  /** Extra named help sections such as exit and safety contracts. */
  readonly sections?: readonly {
    readonly title: string;
    readonly lines: readonly string[];
  }[];
}

/** Command annotation key for generated documentation extensions. */
export class CliDocsAnnotation extends Context.Service<
  CliDocsAnnotation,
  CliDocs
>()("dot/cli/CliDocs") {}

const bool = (name: string, description: string) =>
  Flag.Boolean(name).pipe(
    Flag.withDefault(false),
    Flag.withDescription(description),
  );

const text = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.optional, Flag.withDescription(description));

const optionalBool = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.optional, Flag.withDescription(description));

const pathFlag = (
  name: string,
  description: string,
  pathType: "file" | "directory" | "either",
) =>
  Flag.Path(name, { pathType }).pipe(
    Flag.optional,
    Flag.withDescription(description),
  );

const integer = (name: string, description: string, value: number) =>
  Flag.Int(name).pipe(
    Flag.withDefault(value),
    Flag.withDescription(description),
  );

const optional = <A>(value: Option.Option<A>): A | undefined =>
  Option.getOrUndefined(value);

/** Effect global flags enabled by the `dot` command runner. */
export const cliBuiltIns = [GlobalFlag.Help] as const;

const describe = <Name extends string, Input, ContextInput, E, R>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  description: string,
  examples: readonly string[] = [],
  docs?: CliDocs,
): Command.Command<Name, Input, ContextInput, E, R> => {
  const described = command.pipe(
    Command.withDescription(description),
    Command.withShortDescription(description.split("\n", 1)[0]),
    Command.withExamples(examples.map((example) => ({ command: example }))),
  );

  return docs
    ? described.pipe(Command.annotate(CliDocsAnnotation, docs))
    : described;
};

const initCommand = describe(
  Command.make(
    "init",
    {
      noninteractive: bool(
        "noninteractive",
        "Skip the Hypr host questionnaire for this run",
      ),
      interactive: bool(
        "interactive",
        "Enable the Hypr host questionnaire when no host is selected",
      ),
      force: bool("force", "Re-run init even if the machine looks initialised"),
      host: text("host", "Hypr host to link before stow"),
      log: pathFlag(
        "log",
        "Init log path (default: ~/.local/state/dot/init.log)",
        "file",
      ),
    },
    (input) =>
      init({ ...input, host: optional(input.host), log: optional(input.log) }),
  ),
  "Run one-time first-use machine setup",
  [
    "dot init --noninteractive",
    "dot init --host laptop --noninteractive",
    "dot init --force --noninteractive",
  ],
  {
    description:
      "Run the one-time first-use setup workflow for a fresh machine. Init prepares repos, stow links, mise tools, packages, and machine hooks, and trusts mise configs in tracked repos. After init completes, reboot so the Omarchy session picks up host env, then run dot doctor. Before the bounded workflow starts, init updates or clones the optional private overlay according to DOT_ALLOW_PRIVATE. Use dot up for ongoing maintenance.",
  },
);

const installCommand = describe(
  Command.make("install", {}, () =>
    install.pipe(
      Effect.flatMap((actions) => logRunSummary("Summary", actions)),
    ),
  ),
  "Ensure prerequisites, then backup/adopt dotfiles",
);

const STAGE_DESCRIPTIONS: Record<UpStage, string> = {
  dotfiles:
    "Pull the public and private dotfiles and their pinned submodules, and rebuild dot when its source moved",
  stow: "Generate completions, sync MCP config and skills, and stow",
  skills:
    "Move the skills checkout to the latest main, rebuild skill-maintenance and relink skills",
  repos:
    "Pull tracked repositories that are behind, leaving any with work in progress alone; name repositories to pull just those",
  tools: "Install missing mise tools, upgrade the rest and prune removed ones",
  plugins: "Update the Pi, Plannotator and OpenCode plugins",
  "first-party":
    "Upgrade the packages installed from the signed [timmo] repository through dot-first-party-upgrade@<user>.service, which polkit lets you start without a password, then restart the user units whose main process still runs a replaced binary; any other process still on an old binary, such as one inside the compositor's unit, is only reported. The packages' install scripts restart their own services first, so nothing restarts twice. Only [timmo] is refreshed, so it can't become a partial system upgrade. Does nothing until dot init, or ticking System in dot up, installs the unit",
  containers:
    "Keep Podman Quadlet containers current: podman auto-update pulls the image of each running container marked AutoUpdate=registry, restarts the units whose image changed and rolls back a unit that fails to start, then podman image prune --all --force removes unused images. Each container updated, rolled back or that failed to update gets its own action. It fails only when every pull failed, so one registry being down warns and is tried again next run. Without Podman or marked containers it changes nothing. Pinned images aren't touched; they change through their Quadlet file, which stow applies",
  herdr:
    "Restore pinned Herdr plugins and sync the saved Herdr and hc machines",
  agents: "Sync agent instructions and reload running agents",
  shell: "Refresh shell modules, start the doctor check and refresh the bar",
  gh: "Install missing gh extensions and upgrade the installed ones",
  packages:
    "Install the packages from the public and private lists that aren't installed: public ones with omarchy-pkg-aur-add (yay --noconfirm), private ones with pacman --noconfirm. Changed lists the packages installed. With --json or no terminal it needs passwordless sudo, and skips without it (run dot up packages by hand)",
  system:
    "Upgrade headless: apply Station's system settings (lid, boot target, lingering and the rest), the first-party and LAN-direct units, then sudo -n pacman -Syu --noconfirm. It skips, rather than fail or prompt, on an Omarchy machine, where omarchy update runs from dot up's System group, and without passwordless sudo. Changed reports the package count, and a kernel upgrade is a reboot warning. The interactive dot up's System group lists the pending packages before its picker, then runs pacman -Syu --noconfirm through sudo, which can still ask for a password",
  clean:
    "Free space without sudo: mise prune --yes, then remove old files from the folders listed in the optional ~/.config/dot/clean.yml (folders: [{ path, olderThan }], such as logs older than 14 days), leaving the folders themselves. Changed reports the space freed",
  disk: "Check every disk against this machine's limits in ~/.config/dot/disk.yml, reading statfs and btrfs's sysfs figures only, never walking a folder. A limit is reported once, again if it worsens from warn to critical, and clears once it has recovered by a margin; what's reported is kept in ~/.local/state/dot/disk-check.json. Changed means a limit was newly crossed, which is also logged to the journal at error priority",
  health:
    "Report what's newly failing: the registered services listed in the optional ~/.config/dot/health.yml (services and exclude, id patterns) that are failed, stale, stopped or not installed, their backups older than staleAfter, smartd alerts and btrfs scrub errors on this machine, and errors from the last dot doctor. Each failure is notable and logged at error priority the run it starts, then stays quiet until it clears. Changed means something new is failing; dot up itself doesn't run this stage",
};

const stageJson = bool(
  "json",
  "Print the result as JSON on stdout, with the log on stderr",
);

const upStageCommand = (stage: UpStage) =>
  describe(
    Command.make(
      stage,
      {
        json: stageJson,
        repos: Argument.String("repo").pipe(
          Argument.variadic(),
          Argument.withDescription(
            stage === "repos"
              ? "Repository paths to pull, instead of every safe one"
              : "Not used by this stage",
          ),
        ),
      },
      ({ json, repos }) =>
        Effect.suspend(() => {
          if (stage !== "repos" && repos.length > 0)
            return Effect.fail(
              new CliError.InvalidValue({
                option: "repo",
                value: repos.join(", "),
                kind: "argument",
                expected: "no arguments; only dot up repos takes repositories",
              }),
            );

          if (json) reserveStdout();

          return upStage(stage, { repos, json });
        }),
    ),
    `${STAGE_DESCRIPTIONS[stage]}. Never prompts, so it can run in the background.`,
    stage === "repos"
      ? ["dot up repos", "dot up repos ~/repos/upkeep", "dot up repos --json"]
      : [`dot up ${stage}`, `dot up ${stage} --json`],
  );

const updateCommand = describe(
  Command.make(
    "up",
    {
      repo: Flag.String("repo").pipe(
        Flag.atLeast(0),
        Flag.withDescription(
          "Fast-forward this repository when local work can be preserved, then run its post-update command; repeat for a batch. Pulled dotfiles only rebuild dot, leaving stow and the rest to dot up",
        ),
      ),
      pull: bool("pull", "Run the repository pull phase only"),
      stow: bool(
        "stow",
        "Generate completions, sync MCP configs, and stow only",
      ),
      app: bool(
        "app",
        "Install Bun dependencies and rebuild the dot binary only",
      ),
      check: bool(
        "check",
        "Report everything dot up would update or install, without changing anything",
      ),
      checkRepos: bool(
        "check-repos",
        "Report only dotfiles pulls, pending pins and stow changes, skipping local work",
      ),
      checkAll: bool(
        "check-all",
        "Also check development repos for pulls, skipping local work",
      ),
      yes: bool("yes", "Run every group with work without asking"),
      force: bool("force", "Offer every group, even with nothing pending"),
      group: Flag.Literals("group", UP_GROUPS).pipe(
        Flag.atLeast(0),
        Flag.withDescription(
          "Internal: the groups picked before a restart handoff",
        ),
      ),
      declined: Flag.Literals("declined", UP_GROUPS).pipe(
        Flag.atLeast(0),
        Flag.withDescription(
          "Internal: the groups offered but not picked before a restart handoff",
        ),
      ),
      changed: Flag.Literals("changed", UP_GROUPS).pipe(
        Flag.atLeast(0),
        Flag.withDescription(
          "Internal: the stages that changed something before a restart handoff",
        ),
      ),
      noSelfUpdate: bool(
        "no-self-update",
        "Skip the internal self-update phase, which pulls the public and private dotfiles",
      ),
      noReload: bool("no-reload", "Skip agent reload and module refresh"),
      postHookRepo: Flag.String("post-hook-repo").pipe(
        Flag.atLeast(0),
        Flag.withDescription("Internal post-hook repository"),
      ),
      startedAt: Flag.Int("started-at").pipe(
        Flag.optional,
        Flag.withDescription(
          "Internal: epoch ms the run started, for the summary timing",
        ),
      ),
    },
    ({
      app,
      changed,
      check,
      checkAll,
      checkRepos,
      declined,
      force,
      group,
      noSelfUpdate,
      noReload,
      postHookRepo,
      pull,
      repo,
      startedAt,
      stow: onlyStow,
      yes,
    }) =>
      Effect.gen(function* () {
        if (repo.length > 0) {
          if (
            check ||
            checkAll ||
            checkRepos ||
            onlyStow ||
            app ||
            noSelfUpdate ||
            postHookRepo.length > 0 ||
            group.length > 0 ||
            declined.length > 0 ||
            changed.length > 0 ||
            Option.isSome(startedAt)
          )
            return yield* new CliError.InvalidValue({
              option: "repo",
              value: repo.join(", "),
              kind: "flag",
              expected:
                "--repo with only --pull or --no-reload, without other update phase, check or internal flags",
            });

          return yield* updateRepositories(repo, pull, true);
        }

        if (checkRepos || checkAll)
          return yield* updateCheck({ all: checkAll });

        if (check) return yield* upCheck;

        const options = {
          selfUpdate: !noSelfUpdate,
          reload: !noReload,
          postHookRepos: postHookRepo,
          startedAt: optional(startedAt),
        };

        if (pull || onlyStow || app)
          return yield* update({ ...options, pull, stow: onlyStow, app });

        return yield* up({
          ...options,
          groups: group,
          declined,
          changed,
          yes,
          force,
        });
      }),
  ).pipe(Command.withSubcommands(UP_STAGES.map(upStageCommand))),
  "Check everything, pick what to update, then run it. The picker lists the stages with work (dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents, shell), then gh extensions, missing packages and the system update; each also runs on its own, headless, as `dot up <stage>`, along with the clean, disk and health stages. Phase flags (--pull, --stow, --app) run only those dotfiles phases. Internal --no-self-update, --post-hook-repo, --started-at, --group, --declined and --changed flags carry a run across the self-update restart.",
  ["dot up", "dot up --check", "dot up --yes", "dot up --stow"],
  {
    description:
      "dot up checks everything it can update or install: the dotfiles and tracked repositories, the skills checkout, global mise tools, Pi, Plannotator and OpenCode plugins, pending pacman and AUR packages, packages from the public and private lists that aren't installed, Omarchy and gh extensions. It saves the result for the bar, lists it, then asks which groups to run, offering only those with work, all ticked. --yes runs every group with work. Without a terminal, it still checks first and stops when nothing is pending; with work, it reruns itself in a Herdr tab in the dotfiles workspace and prints the pane to follow, or fails when Herdr can't open one. Groups run in order:\n\n1. Stages: dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents and shell, as `dot up <stage>` runs them. First-party offers the pending updates from the [timmo] repository, installing its unit root-owned first, and System takes the rest. Containers is offered when podman auto-update --dry-run finds a pending update. A stage that wasn't offered still runs when an earlier one changed something it applies: stow and Herdr after a dotfiles pull that brings new links or Herdr pins, tools after a dotfiles pull that brings mise changes, plugins after a tools upgrade, agents after a dotfiles pull or changed skills or plugins, and the shell after any change; stow, tools, plugins and Herdr are checked again first. A stage offered and left unticked never runs.\n2. gh extensions: installs missing ones and upgrades the rest.\n3. Missing packages: installs packages from the public and private lists.\n4. System: installs the Omarchy patch hook, the first-party upgrade unit and the LAN-direct routing unit (which sends traffic for networks the machine is on straight there rather than through Tailscale subnet routes) with its systemd-resolved setting for .local names, SMART monitoring (smartd, logging its alerts to the journal), and on a btrfs root the weekly light balance timer (which keeps unallocated space free so metadata can grow) and monthly scrub timer (which waits for mains power) root-owned, and on the laptop a logind setting that suspends on lid close while plugged in, then hands over to omarchy update -y for pacman, AUR and Omarchy updates, skipping its ready prompt and running its later prompts unattended. When a dotfiles patch no longer applies to the pending Omarchy, it holds the system update back and offers a Herdr agent to fix the patch.\n\nIt finishes with a summary of updated repositories, mise tools and every step, then runs dot up --check to report what is still pending. dot up <stage>, the phase flags and --repo end the same way, except with --json.\n\n--check reports everything without changing anything. --check-repos reports only the dotfiles repositories, and --check-all every tracked repository, as the status check uses it. Phase flags (--pull, --stow, --app) run only those dotfiles phases, without the picker.\n\nUse --repo PATH (repeatable) to pull selected repositories, restore their pinned submodules and run configured post-update commands after HEAD changes. Pulled public dotfiles also rebuild dot; stow, agent instructions and the rest of a dotfiles pull are left to dot up, which the closing check lists. Add --pull to only pull and run post-update commands.",
    sections: [
      {
        title: "Exit codes",
        lines: [
          "0   Update completed, or nothing to update",
          "1   Fatal workflow failure, or the system update was held back",
          "2   Update check could not finish",
          "10  Update check found work",
          "11  Legacy Hypr migration is required",
        ],
      },
    ],
  },
).pipe(Command.withAlias("update"));

const runDuration = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withSchema(Schema.DurationFromString),
    Flag.map(Duration.toMillis),
    Flag.filter(
      (value) => Number.isFinite(value) && value > 0,
      () => "Duration must be finite and positive",
    ),
    Flag.withDescription(description),
  );

const httpForwardCommand = describe(
  Command.make(
    "forward",
    {
      port: Flag.Int("port").pipe(
        Flag.withDescription("Local port to listen on, bound to 127.0.0.1"),
      ),
      target: Flag.String("target").pipe(
        Flag.withDescription("Origin to forward to, such as http://host:8123"),
      ),
      corsOrigin: text(
        "cors-origin",
        "Origin the target allows, presented upstream for origins under --cors-suffix",
      ),
      corsSuffix: text(
        "cors-suffix",
        "Hostname suffix of HTTPS origins to present as --cors-origin",
      ),
    },
    ({ port, target, corsOrigin, corsSuffix }) =>
      httpForward({
        port,
        target,
        corsOrigin: optional(corsOrigin),
        corsSuffix: optional(corsSuffix),
      }),
  ),
  "Forward HTTP and websockets to another server without proxy headers",
  [
    "dot http forward --port 8126 --target http://homeassistant.local:8123",
    "dot http forward --port 8126 --target http://homeassistant.local:8123 --cors-origin https://serve.ha-frontend.localhost --cors-suffix .ha-frontend.localhost",
  ],
  {
    description:
      "Listens on 127.0.0.1 and forwards HTTP requests and websockets to the target origin, dropping Host and X-Forwarded-* headers so a server that doesn't trust this machine as a proxy accepts them. Use it behind a local HTTPS proxy, such as a pitchfork daemon, to reach a plain HTTP server from an HTTPS page. With --cors-origin and --cors-suffix, requests from an HTTPS origin under the suffix reach the target as coming from --cors-origin, and the allowed origin in the response is set back to theirs, for targets whose CORS list only matches exact origins.",
  },
);

const httpCommand = describe(
  Command.make("http").pipe(Command.withSubcommands([httpForwardCommand])),
  "Local HTTP helpers",
);

const statusRunCommand = describe(
  Command.make(
    "run",
    {
      title: Flag.String("title").pipe(
        Flag.withDescription("Name shown in the header and terminal title"),
      ),
      url: text("url", "URL pinned in the header"),
      via: text(
        "via",
        "What serves the URL when it is not this command, shown beside it",
      ),
      setup: text("setup", "zsh command run first, under the Setting up state"),
      pitchfork: text(
        "pitchfork",
        "Pitchfork daemon to start and follow instead of a command",
      ),
      conflicts: Flag.String("conflicts").pipe(
        Flag.atLeast(0),
        Flag.withDescription(
          "Pitchfork daemon that cannot run alongside --pitchfork or the command; asks to stop it first. Repeat for more",
        ),
      ),
      attach: bool(
        "attach",
        "Follow an already running --pitchfork daemon instead of asking to restart it",
      ),
      background: bool(
        "background",
        "Return once the pitchfork daemon is ready, leaving it running",
      ),
      command: Argument.String("command").pipe(
        Argument.variadic(),
        Argument.withDescription("Command and arguments to run after --"),
      ),
    },
    ({ url, via, setup, pitchfork, ...input }) =>
      statusRun({
        ...input,
        url: optional(url),
        via: optional(via),
        setup: optional(setup),
        pitchfork: optional(pitchfork),
      }),
  ),
  "Run a command or pitchfork daemon under a pinned status header",
  [
    "dot status run --title 'Lint' -- pnpm lint",
    "dot status run --title 'Core' --url https://dev.example.localhost --setup 'script/bootstrap' --pitchfork core/dev",
  ],
  {
    description:
      "Pins a header to the top of the terminal with the state (Setting up, Starting, Running, Done, Stopped or Failed), the URL and the elapsed time, and keeps the terminal title in step with a spinner while work is in progress. --setup runs in an interactive zsh first. With --pitchfork, an already running daemon prompts before restarting (--attach follows it instead), its logs are followed once it is ready, and Ctrl+C stops it. --background returns once the daemon is ready. Without a TTY, state changes print as lines.",
  },
);

const statusCommand = describe(
  Command.make("status").pipe(Command.withSubcommands([statusRunCommand])),
  "Run work under a pinned terminal status header",
);

const runCommandSpec = describe(
  Command.make(
    "run",
    {
      timeout: runDuration(
        "timeout",
        "Execution deadline, for example '5 minutes' or '30 seconds'",
      ),
      killAfter: runDuration(
        "kill-after",
        "Cleanup grace period before SIGKILL (default: 5 seconds)",
      ).pipe(Flag.withDefault(5000)),
      command: Argument.String("command").pipe(
        Argument.withDescription("Executable to run after --"),
      ),
      args: Argument.String("args").pipe(
        Argument.variadic(),
        Argument.withDescription("Arguments passed unchanged to the command"),
      ),
    },
    ({ command, args, ...options }) => runCommand(command, args, options),
  ),
  "Run a command with a deadline and process-group cleanup",
  [
    "dot run --timeout '5 minutes' -- opencode2 run --standalone 'Process this capture'",
  ],
  {
    description:
      "Pass the executable and its arguments after --. Standard input, output and errors are inherited. Completion, timeout and SIGINT/SIGTERM/SIGHUP all release the owned process group, first with SIGTERM and then SIGKILL after the cleanup grace period. Use foreground commands: processes that deliberately leave the group or send work to an existing server are outside this ownership. For isolated OpenCode jobs, pass run --standalone.",
    sections: [
      {
        title: "Exit codes",
        lines: [
          "Child exit code on completion",
          "124  Execution deadline exceeded",
          "125  Process execution failed",
          "128 + signal number on interruption",
        ],
      },
    ],
  },
);

const updateRefreshFlags = {
  cacheDir: pathFlag(
    "cache-dir",
    "Status cache directory (default: XDG status-bar cache)",
    "directory",
  ),
  timeout: integer(
    "timeout",
    "Maximum seconds for each external check",
    120,
  ).pipe(
    Flag.filter(
      (value) => value > 0,
      () => "Timeout must be positive",
    ),
  ),
};

const updatesCommand = describe(
  Command.make("updates").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "status",
          {
            json: bool(
              "json",
              "Print cached dotfiles, skills and package sections, and the bar and footer output, as JSON",
            ),
          },
          ({ json }) => updatesStatus(json),
        ),
        "Print cached status-bar JSON and refresh stale data in the background",
        ["dot updates status", "dot updates status --json"],
      ),
      describe(
        Command.make(
          "refresh",
          {
            ...updateRefreshFlags,
            scheduled: bool("scheduled", "Respect the AUR request backoff"),
            quick: bool(
              "quick",
              "Skip the package and Omarchy checks, keeping their cached status",
            ),
          },
          (input) =>
            updatesRefresh(
              {
                ...input,
                cacheDir: optional(input.cacheDir),
              },
              input.scheduled,
              input.quick,
            ),
        ),
        "Refresh the update status and notify the shell",
        ["dot updates refresh", "dot updates refresh --quick"],
      ),
      describe(
        Command.make(
          "watch",
          {
            json: bool(
              "json",
              "Print the status, its groups, and the bar and footer output, as JSON",
            ),
          },
          ({ json }) => updatesWatch(json),
        ),
        "Print status-bar JSON from the dot daemon, then again after each change",
        ["dot updates watch", "dot updates watch --json"],
      ),
    ]),
  ),
  "Check everything dot up updates, for the status bar and OpenCode",
  ["dot updates status", "dot updates refresh", "dot updates watch"],
  {
    description:
      "Refresh checks the dotfiles and dot-managed repositories, the managed skills checkout against timmo001/skills main, outdated and missing mise tools, every pending pacman and AUR update, packages from the public and private lists that aren't installed, Omarchy, and missing gh extensions and their upgrades. When dot daemon is running it keeps the status, refreshes it 15 minutes after the last full check, and answers status and refresh; watch needs it and exits 1 when it can't reach it or the daemon stops. Without the daemon, status reads the cache immediately and starts a background refresh once it is 15 minutes old, and refresh writes the cache atomically under a shared lock. Either way the cache is kept up to date. The bar's updates widget and the OpenCode skill-updates plugin read the daemon's status files ($XDG_RUNTIME_DIR/dot/status/updates-bar.json and updates.json) and run status or status --json while they are missing. status --json and watch --json print the status, its groups and the bar and footer output. Scheduled refreshes respect AUR HTTP-error backoff; manual refreshes retry immediately. Use --cache-dir and --timeout to override defaults; a custom --cache-dir always refreshes without the daemon.",
  },
);

const daemonCommand = describe(
  Command.make("daemon", {}, () => daemonServe),
  "Serve status checks to the bar, OpenCode and the CLI over a Unix socket",
  ["dot daemon"],
  {
    description:
      "Run the dot daemon in the foreground, as dot-daemon.service does; dot stow enables that unit, and rebuilding dot through dot up restarts it (after mise run dot:build, restart it with systemctl --user restart dot-daemon.service). It listens on $XDG_RUNTIME_DIR/dot/daemon.sock, mode 0600, and serves over effect/rpc with NDJSON framing: the update status (dot updates status, refresh and watch, and the status dot up saves go through it when it answers), the registered services (dot services status and watch) and the Git panel (dot git watch and refresh). It loads the update status from the cache on start, refreshes it 15 minutes after the last full check and writes the cache after each change; it checks the services and reads the Git panel every minute. It also mirrors each status to $XDG_RUNTIME_DIR/dot/status/ (updates.json, updates-bar.json, services.json and git.json) for the bar and the OpenCode footer to watch; the directory only exists while the daemon runs. SIGINT, SIGTERM and SIGHUP stop it cleanly and remove the socket and the status files.",
  },
);

const serviceUnit = Argument.String("unit").pipe(
  Argument.withDescription("Registered timer or service unit"),
);

const statusFile = text(
  "status-file",
  "Status file to report progress and the result in, for dot services",
);

const backupFingerprints = Flag.String("fingerprints").pipe(
  Flag.withDescription(
    "File holding each source's fingerprint at its last snapshot",
  ),
);

const backupCommand = describe(
  Command.make("backup").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "snapshot",
          {
            sources: Argument.String("source").pipe(
              Argument.variadic({ min: 1 }),
              Argument.withDescription("Folders to snapshot, in order"),
            ),
            wait: runDuration(
              "wait",
              "Wait this long for the repository to answer, then exit 75",
            ).pipe(Flag.optional),
            statusFile,
            fingerprints: backupFingerprints.pipe(Flag.optional),
          },
          ({ sources, wait, statusFile, fingerprints }) =>
            backupSnapshot(sources, {
              wait: optional(wait),
              statusFile: optional(statusFile),
              fingerprints: optional(fingerprints),
            }),
        ),
        "Snapshot folders with Kopia, reporting progress to a status file",
        [
          "dot backup snapshot ~/Pictures ~/Videos",
          "dot backup snapshot --wait '15 minutes' --status-file ~/.local/state/kopia/kopia-snapshot.json ~/.ssh",
        ],
        {
          description:
            "Runs kopia snapshot create for each source in turn, against the repository KOPIA_CONFIG_PATH (or Kopia's default config) is connected to. With --wait it first waits for kopia repository status to answer, and exits 75 when it doesn't, so a unit can count that as skipped. With --status-file it reports busy, which source is running and how far it has got, then each source's size and file count, in the status file shape dot services reads. With --fingerprints it records a fingerprint of each source that backs up, taken just before its snapshot, for dot backup changed. Exits 1 when any source fails.",
        },
      ),
      describe(
        Command.make(
          "changed",
          {
            sources: Argument.String("source").pipe(
              Argument.variadic({ min: 1 }),
              Argument.withDescription("Folders the snapshot backs up"),
            ),
            fingerprints: backupFingerprints,
            statusFile,
          },
          ({ sources, fingerprints, statusFile }) =>
            backupChanged(sources, {
              fingerprints,
              statusFile: optional(statusFile),
            }),
        ),
        "Check whether folders changed since their last snapshot, without the repository",
        [
          "dot backup changed --fingerprints ~/.local/state/kopia/kopia-snapshot.fingerprints.json ~/Pictures ~/Videos",
        ],
        {
          description:
            "Hashes the path, type, size and modification time of everything under each source and compares it with the fingerprint dot backup snapshot --fingerprints recorded for it. Exits 0 when any source changed, has no fingerprint yet or can't be read, and 75 when none changed. With --status-file a skip says nothing changed, keeping the last backup's size and file counts.",
        },
      ),
      describe(
        Command.make(
          "verify",
          {
            percent: Argument.Finite("percent").pipe(
              Argument.withDescription("Share of the files to read back"),
            ),
          },
          ({ percent }) => backupVerify(percent),
        ),
        "Read back a share of the repository's files with Kopia",
        ["dot backup verify 10"],
        {
          description:
            "Runs kopia snapshot verify --verify-files-percent with the share given, and exits with Kopia's exit code. A snapshot over 1 TB, such as one holding a huge sparse file, only has its structure checked, and is named in the output.",
        },
      ),
      describe(
        Command.make(
          "test-restore",
          {
            files: integer("files", "Files to restore from each source", 3),
            maxSize: integer(
              "max-size",
              "Largest file to pick, in megabytes",
              50,
            ),
            statusFile,
          },
          ({ files, maxSize, statusFile }) =>
            backupTestRestore({
              files,
              maxSize: maxSize * 1_000_000,
              statusFile: optional(statusFile),
            }),
        ),
        "Restore random files from each source's newest snapshot and check them",
        [
          "dot backup test-restore",
          "dot backup test-restore --files 5 --status-file ~/.local/state/kopia/kopia-restore-test.json",
        ],
        {
          description:
            "For each source's newest snapshot, picks --files files at random, no bigger than --max-size, by walking down its directories with kopia show, and restores each with kopia snapshot restore into a scratch directory that is removed afterwards. Each restored file must have the size the snapshot lists. When the original is on this machine with the snapshot's size and modification time, its bytes must match too; otherwise the size is all there is to check. Exits 1 when any file fails.",
        },
      ),
    ]),
  ),
  "Back up with Kopia and test restores",
);

const servicesCommand = describe(
  Command.make("services").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "status",
          { json: bool("json", "Print the full snapshot as JSON") },
          ({ json }) => servicesStatus(json),
        ),
        "Show the health of registered user services",
        ["dot services status", "dot services status --json"],
        {
          description:
            "When dot daemon is running it checks the services, so watchers such as dot services watch see the result too; otherwise the check runs here.",
        },
      ),
      describe(
        Command.make("export", {}, () => servicesExport),
        "Print the services as System Bridge's provider document",
        ["dot services export"],
        {
          description:
            "Prints JSON in System Bridge's services provider schema, version 1: updated (epoch milliseconds), busy (the items whose work is under way, each with item, label and since), items (each with id, label, kind, health, summary, busy, lastRun, lastSuccess, nextRun, progress, stats, notes, lists and actions, each action with id, label, confirm and disabled) and errors (each descriptor that didn't decode, with source and message). Health keeps dot's nine values. Run history, restart counts and log paths stay in dot services status --json. Reads the dot daemon's snapshot when it runs, otherwise checks here.",
        },
      ),
      describe(
        Command.make(
          "act",
          {
            item: Argument.String("item").pipe(
              Argument.withDescription(
                "The item's id, or its timer or service unit",
              ),
            ),
            action: Argument.String("action").pipe(
              Argument.withDescription(
                "start, stop, dismiss, logs, investigate, or one of the item's own actions",
              ),
            ),
          },
          ({ item, action }) => servicesAct(item, action),
        ),
        "Run one of an item's actions, as System Bridge does",
        [
          "dot services act kopia-offsite-r2 start",
          "dot services act kopia-verify verify",
        ],
        {
          description:
            "Refuses an action the item doesn't list or that is disabled. Built in: start (run a timer's job now, restart a service, or run a check now), stop and dismiss for units, logs (print the recent runs' output) and, on a desktop with Omarchy, investigate (open the first installed Herdr agent briefed on the item). Any other action runs the command its descriptor lists, with its output passed through and its exit code returned.",
        },
      ),
      describe(
        Command.make(
          "busy",
          { json: bool("json", "Print the busy items as JSON") },
          ({ json }) => servicesBusy(json),
        ),
        "Print the items whose work is under way, exiting 1 while any is",
        ["dot services busy", "dot services busy --json"],
        {
          description:
            "A timer is busy while the job it starts runs, when its descriptor says busy: true or its status file says busy. A long-running service or a check is busy while its status says so. Scripts on the machine can wait for it to exit 0 before shutting down.",
        },
      ),
      describe(
        Command.make("probe").pipe(
          Command.withSubcommands([
            describe(
              Command.make("syncthing", {}, () => probeSyncthing),
              "Print Syncthing's folders and errors as a check status",
              ["dot services probe syncthing"],
              {
                description:
                  "Reads the folders, each folder's state and Syncthing's errors through its REST API, with the address and API key from syncthing cli. Failed when Syncthing doesn't answer, degraded when a folder has errors, a warning with Syncthing errors, otherwise ok.",
              },
            ),
            describe(
              Command.make(
                "kopia",
                {
                  config: Flag.String("config").pipe(
                    Flag.withDescription(
                      "Kopia config file of the repository (default: Kopia's own)",
                    ),
                    Flag.optional,
                  ),
                  maxAge: runDuration(
                    "max-age",
                    "Age of a source's newest snapshot that counts as out of date (default: 2 days)",
                  ).pipe(Flag.withDefault(2 * 24 * 60 * 60 * 1000)),
                  failOld: Flag.Boolean("fail-old").pipe(
                    Flag.withDescription(
                      "Report out of date sources as failed rather than a warning",
                    ),
                    Flag.withDefault(false),
                  ),
                  ignore: Flag.String("ignore").pipe(
                    Flag.atLeast(0),
                    Flag.withDescription(
                      "Source path ending to leave out of the age check; repeat for several",
                    ),
                  ),
                },
                ({ config, maxAge, failOld, ignore }) =>
                  probeKopia(optional(config), {
                    maxAge: Duration.millis(maxAge),
                    failOld,
                    ignore,
                  }),
              ),
              "Print a Kopia repository's snapshots and size as a check status",
              [
                "dot services probe kopia",
                "dot services probe kopia --config ~/.config/kopia/r2.config",
              ],
              {
                description:
                  "Lists every source's newest snapshot with kopia snapshot list --all, and the repository's size with kopia blob stats, which for an off-site repository is what it uses there. A warning when a source's newest snapshot is older than --max-age, or failed with --fail-old, and failed when the repository can't be read. A repository server's clients can't list blobs, so they get no size.",
              },
            ),
            describe(
              Command.make(
                "http",
                {
                  url: Argument.String("url").pipe(
                    Argument.withDescription("URL to check"),
                  ),
                  expect: Flag.Int("expect").pipe(
                    Flag.atLeast(0),
                    Flag.withDescription(
                      "Status code that counts as healthy; repeat for several (default: 200)",
                    ),
                  ),
                  slow: runDuration(
                    "slow",
                    "Response time that counts as a warning (default: 2 seconds)",
                  ).pipe(Flag.withDefault(2000)),
                  certWarn: runDuration(
                    "cert-warn",
                    "Time left on the certificate that counts as a warning (default: 14 days)",
                  ).pipe(Flag.withDefault(14 * 24 * 60 * 60 * 1000)),
                  timeout: runDuration(
                    "timeout",
                    "How long the request and the TLS handshake may each take (default: 10 seconds)",
                  ).pipe(Flag.withDefault(10_000)),
                  host: text(
                    "host",
                    "Host header to send instead of the URL's, such as the name a reverse proxy forwards",
                  ),
                },
                ({ url, expect, slow, certWarn, timeout, host }) =>
                  probeHttp(url, {
                    expect: expect.length > 0 ? expect : [200],
                    slow: Duration.millis(slow),
                    certWarn: Duration.millis(certWarn),
                    timeout: Duration.millis(timeout),
                    host: optional(host),
                  }),
              ),
              "Print a URL's status code, response time and certificate as a check status",
              [
                "dot services probe http https://photos.timmo.dev/api/server/ping",
                "dot services probe http --expect 302 https://bridge.timmo.dev",
                "dot services probe http --host plannotator.timmo.dev http://127.0.0.1:43007/",
              ],
              {
                description:
                  "Sends a HEAD request, or a GET when HEAD isn't allowed, without following redirects, so a site behind a sign-in can expect its redirect. For HTTPS it also reads the certificate's expiry from the TLS handshake. --host sends another Host header, to check a local upstream behind a sign-in answers on the name its proxy forwards. Failed when the URL can't be reached, answers with a status that isn't an --expect, or its certificate has expired; a warning when it's slower than --slow or the certificate expires within --cert-warn.",
              },
            ),
          ]),
        ),
        "Commands for services.d checks that print a check status",
      ),
      describe(
        Command.make("watch", {}, () => servicesWatch),
        "Print the services snapshot from the dot daemon as JSON, then again after each change",
        ["dot services watch"],
        {
          description:
            "The daemon checks the registered services every minute and whenever dot services status, dot services notify, a tunnel or the fan controller asks it to. Each line is the snapshot dot services status --json prints, which the daemon also keeps in $XDG_RUNTIME_DIR/dot/status/services.json. Exits 1 when the daemon can't be reached or stops.",
        },
      ),
      describe(
        Command.make("start", { unit: serviceUnit }, ({ unit }) =>
          servicesStart(unit),
        ),
        "Run a registered job now, or restart a long-running service",
        ["dot services start dot-doctor.timer"],
      ),
      describe(
        Command.make("stop", { unit: serviceUnit }, ({ unit }) =>
          servicesStop(unit),
        ),
        "Stop a registered job's running service, leaving its timer scheduled",
        ["dot services stop ha-bridge.service"],
      ),
      describe(
        Command.make("dismiss", { unit: serviceUnit }, ({ unit }) =>
          servicesDismiss(unit),
        ),
        "Clear a registered job's failures by hand, until it fails again",
        ["dot services dismiss dot-doctor.timer"],
        {
          description:
            "Runs that ended before now stop counting towards the job's failure streak, and systemd's failed state for its service is reset, so System Bridge shows it as healthy until the next run fails. A skipped run also clears an earlier failure by itself.",
        },
      ),
      describe(
        Command.make("logs", { unit: serviceUnit }, ({ unit }) =>
          servicesLogs(unit),
        ),
        "Open a registered job's logs in a Herdr tab for the repository that owns it",
        ["dot services logs ha-bridge.service"],
      ),
      describe(
        Command.make("run").pipe(
          Command.withSubcommands([
            describe(
              Command.make(
                "logs",
                {
                  unit: serviceUnit,
                  count: Flag.Int("count").pipe(
                    Flag.withSchema(
                      Schema.Int.check(
                        Schema.isBetween({ minimum: 1, maximum: 50 }),
                      ),
                    ),
                    Flag.withDefault(3),
                    Flag.withDescription("Number of recent runs to include"),
                  ),
                },
                ({ unit, count }) => servicesRunLogs(unit, count),
              ),
              "Print the journal output of a registered job's most recent runs, newest first, with its latest run log",
              [
                "dot services run logs dot-doctor.timer",
                "dot services run logs dot-doctor.timer --count 5 | wl-copy",
              ],
            ),
          ]),
        ),
        "Inspect a registered job's recent runs",
      ),
      describe(
        Command.make(
          "investigate",
          {
            unit: serviceUnit,
            agent: Flag.String("agent").pipe(
              Flag.withDescription(
                "Installed launcher from dot herdr agents, such as opencode2; required unless --print",
              ),
              Flag.optional,
            ),
            modifiers: Flag.Int("modifiers").pipe(
              Flag.withSchema(
                Schema.Int.check(
                  Schema.isBetween({ minimum: 0, maximum: 0x7fffffff }),
                ),
              ),
              Flag.withDescription(
                "Qt keyboard modifier bitmask, as for dot herdr repo open",
              ),
              Flag.optional,
            ),
            print: bool(
              "print",
              "Print the investigation brief instead of opening the agent",
            ),
          },
          ({ unit, agent, modifiers, print }) =>
            servicesInvestigate(
              unit,
              optional(agent),
              optional(modifiers),
              print,
            ),
        ),
        "Open an agent in a registered job's repository, briefed with its recent runs, logs, file locations and commands to investigate them",
        ["dot services investigate dot-doctor.timer --agent opencode2"],
      ),
      describe(
        Command.make("notify", { unit: serviceUnit }, ({ unit }) =>
          servicesNotify(unit),
        ),
        "Notify when a registered job has failed (used by OnFailure=)",
        ["dot services notify dot-doctor.service"],
      ),
      describe(
        Command.make("schedule").pipe(
          Command.withSubcommands([
            describe(
              Command.make(
                "check",
                {
                  grace: runDuration(
                    "grace",
                    "How long after a calendar time a catch-up run still goes ahead (default: 5 minutes)",
                  ).pipe(Flag.withDefault(300000)),
                },
                ({ grace }) => servicesOnSchedule(grace),
              ),
              "Skip a timer's catch-up run after boot or resume (used by ExecCondition=)",
              [
                "dot services schedule check",
                "dot services schedule check --grace '4 hours'",
              ],
            ),
          ]),
        ),
        "Timer schedule checks for registered jobs",
      ),
    ]),
  ),
  "Monitor registered systemd user services and timers",
  ["dot services status", "dot services logs dot-doctor.timer"],
  {
    description:
      'Each job registers itself with a YAML descriptor in ~/.config/dot/services.d/, shipped by the stow package that owns the unit. A descriptor\'s id, the stable key System Bridge and Home Assistant use, defaults to its file name. Instead of a unit, a descriptor can name a check ({ run, every, timeout, environmentFile }, default every 5 minutes with a 30 second timeout): a command, given as arguments rather than a shell string, that prints a status as JSON, with environmentFile\'s KEY=value lines added to its environment. dot runs it whenever its last result, cached in ~/.local/state/dot/services/checks/, is older than every; a non-zero exit, a timeout or output that isn\'t a status is a failed run summarised by stderr, and the dot daemon notifies when a check turns failed. A timer can add busy: true, so it counts as busy while the job it starts runs. actions lists the commands dot services act may run for the item, each with id, label, run (arguments) and an optional confirm question for clients. Status files and check output can add busy, progress (0 to 1), stats ({ id, label, value, unit, kind }), notes, lists ({ id, label, items: [{ label, value }] }) and actions ({ id, disabled }), which can only disable an action the item lists. A timer\'s status file is read from its latest run, and its busy only counts while that run is active. dot services status --json adds the busy items at the top, and dot services export prints the lot for System Bridge. A descriptor names the unit and its monitoring policy: label, history, failAfter (consecutive failures before a job counts as failed), staleAfter (a duration such as "1 hour", counted from the latest of the last completed run, the last boot or resume, and one interval before the first calendar run due after those, so sleep, power off and gaps in the schedule are not missed runs), restartLimit ({ count, within }) for long-running services, counting only restarts that follow a failed run, notify, logs ({ dir, file }) for jobs that keep their own run logs, and repository (a GitHub owner/repo slug from dot-git.yml) naming the repository that logs and agents open in. A long-running service can add status ({ file }) pointing at a JSON file it writes with health ("ok", "warning", "degraded" or "failed"), summary and updated (epoch milliseconds); while systemd sees the service as healthy, a report from its current run replaces the health and summary. Without repository, the repository containing the unit\'s executable is used, falling back to the public dotfiles. Optional exitStatuses maps non-zero exit codes to "warning" or "skipped", for example { "2": "warning", "3": "skipped" }. Warnings break the failure streak and count as completed work for staleness; skipped invocations also break the failure streak, but don\'t count as completed work. dot services dismiss <unit> clears a failure streak by hand. These are monitor classifications; systemd still records non-zero exits. Run history comes from the user journal. A job that runs and finishes (a oneshot unit, not a long-running service) can summarise each run by printing a line containing "[RESULT] " followed by a short outcome; the last such line per invocation becomes that run\'s summary in status, run logs, notifications and System Bridge. Units with OnFailure=dot-service-failed@%n.service call dot services notify, which raises a desktop notification once failAfter is reached and has the dot daemon check again. Timer services with ExecCondition=dot services schedule check run only at their calendar times, or within --grace of one, not as later catch-up runs after boot or resume; those runs show as skipped. dot services start always runs them.',
  },
);

const fansCommand = describe(
  Command.make("fans").pipe(
    Command.withSubcommands([
      describe(
        Command.make("run", {}, () => fansRun),
        "Control chassis fans from a Home Assistant temperature (used by dot-fans.service)",
        ["dot fans run"],
      ),
    ]),
  ),
  "Control chassis fans from a Home Assistant temperature",
  ["dot fans run"],
  {
    description:
      "Reads ~/.config/dot/fans.yml: entity (a Home Assistant temperature sensor), device (a liquidctl --match string), channels (a list such as fan1 and fan2), ramp ({ from, to } in °C), speed ({ min, max } in percent) and optionally cpu ({ hwmon, label, ramp }, such as k10temp and Tctl). Watches the entity through ha-bridge and ramps the channels linearly from speed.min at ramp.from to speed.max at ramp.to, in 5% steps. With cpu, it also polls that hwmon temperature every 5 seconds, ramps it on cpu.ramp from the average of the last 60 seconds of readings, and runs the fans at the higher of the two speeds; an unreadable CPU sensor sets speed.max. An unavailable or non-numeric reading, no reading within 30 seconds, or a stopped watcher sets speed.max until readings resume; the watcher restarts after 15 seconds. Health is written to $XDG_STATE_HOME/dot/fans/status.json for the status field of a dot services descriptor. Stopping hands the device back to motherboard control with liquidctl initialize.",
  },
);

const hdrCommand = describe(
  Command.make("hdr").pipe(
    Command.withSubcommands([
      describe(
        Command.make("on", {}, () => hdr("on")),
        "Switch the primary monitor to HDR",
        ["dot hdr on"],
      ),
      describe(
        Command.make("off", {}, () => hdr("off")),
        "Switch the primary monitor back to SDR",
        ["dot hdr off"],
      ),
    ]),
  ),
  "Switch the primary monitor between HDR and SDR",
  ["dot hdr on", "dot hdr off"],
  {
    description:
      "The primary monitor is HDMI-A-2 on the desktop host and the focused monitor elsewhere. On sets 10-bit output with HDR colour management and doubled SDR brightness, and saves the setting so a Hyprland reload keeps it; off restores 8-bit sRGB. Either does nothing when the monitor is already there. The hdr-on and hdr-off scripts wrap these for launchers that take a script path, such as a desktop entry for a video app. Games use dot game, which turns HDR on as part of gaming mode. On Station, which runs Plasma, it switches HDR and wide colour on every connected screen through kscreen-doctor instead, from any shell or over SSH; on also sets each screen's EDID as its colour profile in SDR and HDR, and a screen without HDR is reported and left alone. Plasma runs dot hdr on at every login through dot screen setup, and gaming mode has its own HDR switch in Steam's display settings.",
  },
);

const macropadCommand = describe(
  Command.make("macropad").pipe(
    Command.withSubcommands([
      describe(
        Command.make("read", {}, () => macropadRead),
        "Show what the macro pad holds now",
        ["dot macropad read"],
      ),
      describe(
        Command.make("apply", {}, () => macropadApply),
        "Program the macro pad from macropad/layout.yaml",
        ["dot macropad apply"],
      ),
      describe(
        Command.make("render", {}, () => macropadRender),
        "Draw macropad/layout.svg and layout.png from layout.yaml",
        ["dot macropad render"],
      ),
    ]),
  ),
  "Program and draw the 12-key, 4-knob macro pad",
  ["dot macropad read", "dot macropad apply", "dot macropad render"],
  {
    description:
      "macropad/layout.yaml in the public dotfiles lists what each key (in reading order) and knob (small left, small right, medium, big; each turned left, pressed and turned right) sends, as a wonkey command (key, media or mouse) and its value, and what it does. Apply runs wonkey once per action, so the pad needs its USB cable and udev-rules/60-ch57x-macropad.rules; wonkey is the patched copy vendored in macropad/vendor/wonkey, built by mise run macropad:build. Render draws the pad with those labels for the README, then converts it to PNG with rsvg-convert. Hyprland binds the keys' F13-F24, the middle knob's Ctrl+F16-F18 and the big knob's Ctrl+F13-F15.",
  },
);

const screenCommand = describe(
  Command.make("screen").pipe(
    Command.withSubcommands([
      describe(
        Command.make("game", {}, () => screenOn("game")),
        "Show Steam's gaming mode on the TV",
        ["dot screen game", "game"],
      ),
      describe(
        Command.make("desktop", {}, () => screenOn("desktop")),
        "Show the Plasma desktop on the TV",
        ["dot screen desktop", "desk"],
      ),
      describe(
        Command.make("off", {}, () => screenOff),
        "Close whatever is on screen, back to the text console",
        ["dot screen off", "headless"],
      ),
      describe(
        Command.make(
          "moonlight",
          {
            host: Argument.String("host").pipe(
              Argument.withDescription("Sunshine host to stream from"),
            ),
            width: integer("width", "Stream width", 2560),
            height: integer("height", "Stream height", 1440),
            fps: integer("fps", "Stream frame rate, and the TV's", 60),
            app: Flag.String("app").pipe(
              Flag.withDefault("Desktop"),
              Flag.withDescription("The host's Sunshine app to stream"),
            ),
          },
          (stream) => screenMoonlight(stream),
        ),
        "Show a Moonlight stream full screen on the TV",
        ["dot screen moonlight laptop.local --width 2560 --height 1440"],
        {
          description:
            "Logs in to the Moonlight session, which runs Moonlight in gamescope instead of Plasma or Steam, replacing whatever was on screen; closing Moonlight puts that back, or stops the login manager when nothing was on screen. gamescope tells the TV it's SDR, which KWin never does, so a TV that was in HDR on the desktop leaves it. The TV runs at the stream's frame rate in full-range colour, from the modes gaming mode saved in ~/.config/gamescope/modes.cfg, since at 4K 60 Hz Intel's driver otherwise sends limited range that the USB-C to HDMI adapter doesn't tell the TV about. dot station desktop on the laptop runs it. dot up installs the session.",
        },
      ),
      describe(
        Command.make("moonlight-session", {}, () => screenMoonlightSession),
        "Run the Moonlight session that dot screen moonlight starts",
        ["dot screen moonlight-session"],
        {
          description:
            "The command the dot-moonlight.desktop login session runs: runs the stream dot screen moonlight asked for, then goes back to what was on screen before. Not for typing.",
        },
      ),
      describe(
        Command.make("last", {}, () => screenLast),
        "Switch back to what was on screen before the latest switch",
        ["dot screen last"],
        {
          description:
            "Each switch (game, desktop, off and moonlight, and a Moonlight stream closing) keeps what was on screen before it in ~/.local/state/dot/screen-last.json, so running it twice swaps between the two. On Moonlight it closes the stream, whose session goes back by itself. The login screen isn't kept.",
        },
      ),
      describe(
        Command.make("setup", {}, () => screenSetup),
        "Make the TV the main screen and turn on HDR, as Plasma does at login",
        ["dot screen setup"],
        {
          description:
            "First reads the EDID again for any connected screen the kernel read none for, which can happen through the USB-C to HDMI link after gaming mode and leaves the TV on 640x480, then tells KWin through udev. Then makes the first connected screen that isn't the laptop's own panel Plasma's main screen (priority 1) at 250%, with the panel and new windows. With the lid shut it switches the laptop's own screen off, since logind and KWin leave it on and Plasma and Big Picture would use it, and with the lid open it switches it back on. Then it runs dot hdr on. With only the panel connected, the main screen stays as it is. Plasma runs this at every login.",
        },
      ),
      describe(
        Command.make("keyboard", {}, () => screenKeyboard),
        "Show or hide Plasma's on-screen keyboard",
        ["dot screen keyboard"],
        {
          description:
            "Shows Plasma's on-screen keyboard through KWin's virtual keyboard, or hides it when it's showing. KWin only brings it up by itself after touch input, so this is how a mouse, a controller in Steam's desktop layout, Moonlight or RDP call it up. The On-Screen Keyboard entry in the app menu and on the desktop runs it.",
        },
      ),
      describe(
        Command.make("steam-beta").pipe(
          Command.withSubcommands([
            describe(
              Command.make("game", {}, () => screenSteamBeta("game")),
              "Translate the Steam beta choice for gaming mode's client",
              ["dot screen steam-beta game"],
            ),
            describe(
              Command.make("desktop", {}, () => screenSteamBeta("desktop")),
              "Translate the Steam beta choice for the desktop's client",
              ["dot screen steam-beta desktop"],
            ),
          ]),
        ),
        "Keep the Steam beta chosen in one mode for the other",
        ["dot screen steam-beta game", "dot screen steam-beta desktop"],
        {
          description:
            "Gaming mode runs the Steam Deck client, whose betas are steamdeck_publicbeta and steamdeck_beta, and the desktop runs the normal client, whose beta is publicbeta. Both keep the choice in ~/.local/share/Steam/package/beta and reset a name they don't know to stable, so a beta chosen in one mode was lost in the other. This rewrites the file into the name the given mode's client understands: publicbeta becomes steamdeck_publicbeta for gaming mode, a Steam Deck beta becomes publicbeta for the desktop, and steamdeck_stable becomes the desktop's stable. steam-launcher.service runs the game form before gaming mode's Steam starts, and the desktop's Steam and Big Picture shortcuts run the desktop form.",
        },
      ),
      describe(
        Command.make(
          "sensor",
          {
            id: text(
              "id",
              "Publish a throwaway sensor with this object id instead",
            ),
            remove: bool(
              "remove",
              "Take the sensor out of Home Assistant and exit",
            ),
          },
          ({ id, remove }) =>
            screenSensor({ id: Option.getOrUndefined(id), remove }),
        ),
        "Publish what's on screen to Home Assistant (used by dot-screen-sensor.service)",
        ["dot screen sensor --remove"],
        {
          description:
            "Keeps sensor.station_tv_screen (desktop, game_mode, laptop, other or off) current through ha-bridge and MQTT discovery, following systemd's D-Bus signals and the Moonlight state file. moonlight is laptop when the laptop is streaming and other for any other host. Because every switch restarts the login manager, the last value is held until the new one is up: off shows once the login manager has been down for 12 seconds, or at the login screen for 45. The sensor is unavailable while the service is stopped, and expires 3 minutes after Station stops sending. --remove clears its retained messages.",
        },
      ),
      describe(
        Command.make("status", {}, () => screenStatus),
        "Say what's on screen and what the next login starts",
        ["dot screen status"],
        {
          description:
            "While the Plasma desktop is on screen it also says whether HDR is on. dot station desktop on the laptop reads the On screen line to know when Moonlight closes.",
        },
      ),
    ]),
  ),
  "Switch Station's TV between gaming mode, the desktop, a Moonlight stream and nothing",
  ["dot screen game", "dot screen desktop", "dot screen off"],
  {
    description:
      "Station boots to a text console, so Plasma Login Manager only runs while a screen is on. game, desktop and moonlight set the session it logs into with CachyOS's steam-set-session, the helper Steam's Switch to Desktop also uses, then restart it, replacing whatever was on screen; off stops it. Each works the same typed on Station or over SSH, and the game, desk and headless commands in /usr/local/bin run them. polkit lets wheel users start, stop and restart the login manager without a password.",
  },
);

const sdrFlag = bool("sdr", "Leave HDR alone, for games that look wrong in it");

const stationCommand = describe(
  Command.make("station").pipe(
    Command.withSubcommands([
      describe(
        Command.make("desktop").pipe(
          Command.withSubcommands([
            describe(
              Command.make("on", {}, () => stationDesktopOn),
              "Add the Station desktop and show it on Station",
              ["dot station desktop on"],
            ),
            describe(
              Command.make("off", {}, () => stationDesktopOff),
              "Close Moonlight on Station, back to what it showed, and remove the Station desktop",
              ["dot station desktop off"],
            ),
            describe(
              Command.make("toggle", {}, () => stationDesktopToggle),
              "Turn the Station desktop off when it's on, otherwise on",
              ["dot station desktop toggle"],
              {
                description:
                  "The laptop binds it to Super + Alt + S, and the Station Desktop app runs it.",
              },
            ),
            describe(
              Command.make("status", {}, () => stationDesktopStatus),
              "Say whether the Station desktop is on and Moonlight is showing it",
              ["dot station desktop status"],
            ),
            describe(
              Command.make("watch", {}, () => stationDesktopWatch),
              "Remove the Station desktop once Moonlight on Station closes",
              ["dot station desktop watch"],
              {
                description:
                  "Run by dot station desktop on as the station-desktop-watch user unit. One SSH connection checks on Station every 2 seconds, since Station's firewall limits new connections; when it drops, it reconnects every 10 seconds rather than taking that as Moonlight closing. Once Station has been unreachable for a minute while this machine was awake, such as when it reboots or shuts down, it removes the desktop too; a suspend here starts the minute again.",
              },
            ),
          ]),
        ),
        "Use Station's TV as an extra desktop for this machine",
        [
          "dot station desktop on",
          "dot station desktop off",
          "dot station desktop toggle",
        ],
        {
          description:
            "On adds a headless Hyprland output named STATION, whose mode comes from hypr/monitors.lua, makes sure Sunshine is running and can capture the desktop, restarting it when it started before Hyprland at login, and waits for it (it streams the output through output_name = STATION in ~/.config/sunshine/sunshine.conf), then runs dot screen moonlight on Station over SSH, to the destination in the private ~/.config/dot/station-screen.yml (ssh: user@host), at the output's size and refresh rate, with sound on both machines. That shows Moonlight full screen in gamescope instead of Station's desktop or gaming mode, which also takes the TV out of HDR, since the stream is SDR. It also starts a watcher that removes the output when Moonlight closes there, such as when another dot screen command takes the TV, or when Station has been unreachable for a minute. Off runs dot screen last on Station while Moonlight is on its TV, which closes it so the TV goes back to what it showed before, stops the watcher and removes the output, so its workspaces move back; the watcher removes it too. Each shows a notification, as does On when it can't reach Station. SSH calls share one connection, kept for 60 seconds after the last.",
        },
      ),
      describe(
        Command.make("screen").pipe(
          Command.withSubcommands([
            describe(
              Command.make("game", {}, () => stationScreen(["game"])),
              "Show Steam's gaming mode on Station's TV",
              ["dot station screen game"],
            ),
            describe(
              Command.make("desktop", {}, () => stationScreen(["desktop"])),
              "Show the Plasma desktop on Station's TV",
              ["dot station screen desktop"],
            ),
            describe(
              Command.make("off", {}, () => stationScreen(["off"])),
              "Close whatever is on Station's TV, leaving it headless",
              ["dot station screen off"],
            ),
            describe(
              Command.make(
                "moonlight",
                {
                  host: Argument.String("host").pipe(
                    Argument.withDescription("Sunshine host to stream from"),
                  ),
                  width: integer("width", "Stream width", 2560),
                  height: integer("height", "Stream height", 1440),
                  fps: integer("fps", "Stream frame rate, and the TV's", 60),
                },
                ({ host, width, height, fps }) =>
                  stationScreen([
                    "moonlight",
                    host,
                    "--width",
                    String(width),
                    "--height",
                    String(height),
                    "--fps",
                    String(fps),
                  ]),
              ),
              "Show a Moonlight stream full screen on Station's TV",
              ["dot station screen moonlight desktop.local"],
              {
                description:
                  "For any other stream: dot station desktop on already runs this for the Station desktop, and also watches for it closing.",
              },
            ),
            describe(
              Command.make("last", {}, () => stationScreen(["last"])),
              "Switch Station's TV back to what it showed before the latest switch",
              ["dot station screen last"],
            ),
            describe(
              Command.make("status", {}, () => stationScreen(["status"])),
              "Say what's on Station's TV and what its next login starts",
              ["dot station screen status"],
            ),
            describe(
              Command.make("keyboard", {}, () => stationScreen(["keyboard"])),
              "Show or hide Plasma's on-screen keyboard on Station's TV",
              ["dot station screen keyboard"],
            ),
          ]),
        ),
        "Switch what Station's TV shows",
        ["dot station screen game", "dot station screen status"],
        {
          description:
            "Each runs the matching dot screen command on Station over SSH, to the destination in the private ~/.config/dot/station-screen.yml, sharing the Station desktop's SSH connection.",
        },
      ),
    ]),
  ),
  "Work with Station from this machine",
  [
    "dot station desktop on",
    "dot station screen game",
    "dot station screen status",
  ],
);

const appWrittenCommand = describe(
  Command.make("app-written").pipe(
    Command.withSubcommands([
      describe(
        Command.make("push", {}, () => appWrittenPush),
        "Commit and push changes in app-written files",
        ["dot app-written push"],
        {
          description:
            "Looks at the files dotfiles-private marks with the dot-app-written attribute that .dot-app-written.yml lists, such as Plannotator's config.json (JSON), Solaar's config.yaml and upnext's channels.yml (YAML). A change is real when the working copy differs from HEAD once keys are sorted and the file's volatile fields (timestamps, counters, machine ids) are removed; the same edit gives the same answer on every machine. A file is committed whole through dot git commit with only that path, then fetched, rebased and pushed, so the repository never shows an app's rewrite as pending. A real change keeps its summary as the subject and sends one line to the Settings pushed from <machine> thread in the Plannotator Inbox, skipped without Plannotator. A change to volatile fields only is committed quietly with no Inbox line and a [skip ci] subject, before any real change so that one is the head of the push. If the push is rejected because upstream moved, volatile fields take upstream's values and this machine's real changes are kept; two real changes to the same setting keep the local commit and ask once, as a decision held for the machines coordinator in Upkeep's Decisions, or an Inbox question when Upkeep can't take it. dot-app-written-push.path runs it a few minutes after such a file changes, and dot update and dot git commit --push run it before pulling. A pull whose stashed changes clash with such a file is settled the same way, so no conflict markers are left behind. DOT_APP_WRITTEN_INBOX=0 turns the Inbox line off.",
        },
      ),
    ]),
  ),
  "Settings the apps on every machine write, pushed without asking",
  ["dot app-written push"],
  {
    description:
      "Apps such as Plannotator save their settings to a file in dotfiles-private on every machine. dot-app-written in its .gitattributes marks the file, so dot update takes upstream's copy when both sides changed it, and .dot-app-written.yml beside it lists the volatile fields of each marked file, which are ignored when looking for a real change.",
  },
);

const gameCommand = describe(
  Command.make("game").pipe(
    Command.withSubcommands([
      describe(
        Command.make("on", { sdr: sdrFlag }, (options) => gameOn(options)),
        "Turn gaming mode on until dot game off",
        ["dot game on", "dot game on --sdr"],
      ),
      describe(
        Command.make("off", {}, () => gameOff),
        "Turn gaming mode off now and put everything back",
        ["dot game off"],
      ),
      describe(
        Command.make(
          "run",
          {
            sdr: sdrFlag,
            command: Argument.String("command").pipe(
              Argument.withDescription("The game's executable, after --"),
            ),
            args: Argument.String("args").pipe(
              Argument.variadic(),
              Argument.withDescription(
                "Arguments passed unchanged to the game",
              ),
            ),
          },
          ({ command, args, sdr }) => gameRun(command, args, { sdr }),
        ),
        "Run a game's command in gaming mode",
        ["dot game run -- %command%", "game-run %command%"],
        {
          description:
            "Gaming mode stays on until the command exits, then everything it changed is put back. dot game run exits with the game's exit code; SIGINT, SIGTERM and SIGHUP are passed on to the game's process group. game-run wraps it for launchers: Heroic's wrapper (dot game sync sets it) and Steam's launch options (game-run %command%).",
        },
      ),
      describe(
        Command.make(
          "launch",
          {
            sdr: sdrFlag,
            url: Argument.String("url").pipe(
              Argument.withDescription(
                "A steam://rungameid/, heroic://launch? or lutris:rungameid/ URL, or app:<desktop id> for a marked app",
              ),
            ),
          },
          ({ url, sdr }) => gameLaunch(url, { sdr }),
        ),
        "Launch a game by its store URL in gaming mode",
        [
          "dot game launch steam://rungameid/1086940",
          'dot game launch "heroic://launch?appName=1495134320&runner=gog"',
        ],
        {
          description:
            "Steam games are opened through Steam, and gaming mode is held until Steam's reaper process for the app exits; a game that hasn't started within 10 minutes ends it. Heroic games are only opened, since game-run holds gaming mode for them. Lutris games run through lutris with LUTRIS_SKIP_INIT=1 and hold gaming mode until it exits. An app:<desktop id> URL opens a desktop file marked X-Dot-Game-App=true, such as Moonlight's, through uwsm-app and gtk-launch, outside gaming mode. Game desktop files and the Games panel launch through this.",
        },
      ),
      describe(
        Command.make(
          "list",
          { json: bool("json", "Print JSON for the Games panel") },
          (options) => gameList(options),
        ),
        "List game shortcuts, marked apps and whether gaming mode is on",
        ["dot game list", "dot game list --json"],
      ),
      describe(
        Command.make("sync", {}, () => gameSync),
        "Make every game shortcut and Heroic game launch in gaming mode",
        ["dot game sync"],
        {
          description:
            "Rewrites the Steam, Heroic and Lutris game desktop files in ~/.local/share/applications to run dot game launch, keeping the store URL in X-Dot-Game-Url. Sets Heroic's default and per-game wrapper to game-run, and clears hdr-on and hdr-off launch scripts that it replaces. Desktop files marked X-Dot-Game-App=true are left as they are. Only changed files are written. dot-game-sync.path runs it whenever those directories change.",
        },
      ),
    ]),
  ),
  "Pause heavy background services and turn on HDR while gaming",
  ["dot game launch steam://rungameid/1086940", "dot game on", "dot game off"],
  {
    description:
      "Gaming mode stops the user units listed in ~/.config/dot/gaming.yml that are running, waiting up to 15 seconds for them to exit, and turns HDR on unless it already is, --sdr is given or the game's desktop file sets X-Dot-Game-Sdr=true. It also switches the power profile to performance. It stays on while anything holds it: each dot game run or dot game launch process, or dot game on until dot game off. When the last holder exits it starts the stopped units again, turns HDR off if it turned it on, and puts the old power profile back unless it was changed meanwhile. Holders that died are dropped on the next call, so a killed wrapper can't keep services stopped. State lives in $XDG_RUNTIME_DIR/dot-game.json.",
  },
);

const tunnelCommand = describe(
  Command.make("tunnel").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "run",
          {
            name: Argument.String("name").pipe(
              Argument.withDescription(
                "Tunnel name, matching ~/.config/dot/tunnels/<name>.token",
              ),
            ),
          },
          ({ name }) => tunnelRun(name),
        ),
        "Run a Cloudflare tunnel on one machine at a time (used by dot-tunnel@<name>.service)",
        ["dot tunnel run timmo"],
      ),
    ]),
  ),
  "Run shared Cloudflare tunnels on one machine at a time",
  ["dot tunnel run timmo"],
  {
    description:
      "Runs cloudflared with the token in ~/.config/dot/tunnels/<name>.token, checking every 15 seconds which connectors the tunnel has, through the Cloudflare API with the token in ~/.config/dot/tunnels/cloudflare-api-token (Account > Cloudflare Tunnel > Read). The connector whose live connections opened first keeps the tunnel. A machine that finds another connector stops its own cloudflared and waits until none is left, so a laptop that wakes from sleep after another machine took over gives the tunnel back. Health is written to $XDG_STATE_HOME/dot/tunnels/<name>/status.json for the status field of a dot services descriptor: ok while serving, warning while another machine holds the tunnel or the API can't be checked. Without an answer from the API it never starts cloudflared, and keeps a running one going.",
  },
);

const stowCommand = describe(
  Command.make(
    "stow",
    {
      publicOnly: bool("public", "Stow public dotfiles only"),
      privateOnly: bool("private", "Stow private dotfiles only"),
    },
    ({ privateOnly, publicOnly }) =>
      Effect.gen(function* () {
        const startedAt = yield* Clock.currentTimeMillis;
        const result = yield* stow({ publicOnly, privateOnly });
        const style = cliStyler();

        yield* logRunSummary(
          "Summary",
          result.actions
            .filter((action) => action.status === "done")
            .map((action) => recapMessage(action, style)),
          { startedAt },
        );
      }),
  ),
  "Re-stow public/private dotfiles",
);

const pluginAdd = describe(
  Command.make(
    "add",
    {
      id: Argument.String("id").pipe(Argument.withDescription("Plugin ID")),
      url: Argument.String("url").pipe(
        Argument.withDescription("Plugin Git remote"),
      ),
      checkout: Argument.Path("checkout").pipe(
        Argument.withDescription("Validated live plugin checkout"),
      ),
      path: text(
        "path",
        "Plugin directory inside the checkout, for repositories that keep the plugin in a subfolder",
      ),
      section: Flag.Literals("section", ["left", "center", "right"]).pipe(
        Flag.optional,
      ),
      before: text("before", "Place before this plugin"),
      after: text("after", "Place after this plugin"),
    },
    (input) =>
      omarchyPlugin(
        OmarchyPluginInput.add({
          ...input,
          path: optional(input.path),
          section: optional(input.section),
          before: optional(input.before),
          after: optional(input.after),
        }),
      ),
  ),
  "Import a validated plugin checkout",
);

const pluginUpdate = describe(
  Command.make(
    "update",
    {
      id: Argument.String("id").pipe(
        Argument.withDescription("Managed plugin ID"),
        Argument.optional,
      ),
      confirm: Argument.Literals("confirm", ["0", "1"]).pipe(
        Argument.withDescription("Compatibility confirmation value"),
        Argument.optional,
      ),
      yes: bool("yes", "Update without confirmation"),
    },
    ({ confirm, id, yes }) =>
      omarchyPlugin(
        OmarchyPluginInput.update({
          id: optional(id),
          yes: yes || Option.getOrUndefined(confirm) === "1",
        }),
      ),
  ),
  "Update one or all managed plugins",
);

const pluginRemove = describe(
  Command.make(
    "remove",
    {
      id: Argument.String("id").pipe(
        Argument.withDescription("Managed plugin ID"),
      ),
      confirm: Argument.Literals("confirm", ["0", "1"]).pipe(
        Argument.withDescription("Compatibility confirmation value"),
        Argument.optional,
      ),
      save: Argument.Literals("save", ["0", "1"]).pipe(
        Argument.withDescription("Compatibility commit-offer value"),
        Argument.optional,
      ),
      yes: bool("yes", "Remove without confirmation"),
      noCommitOffer: bool(
        "no-commit-offer",
        "Do not offer the optional git commit handoff",
      ),
    },
    ({ confirm, id, noCommitOffer, save, yes }) =>
      omarchyPlugin(
        OmarchyPluginInput.remove({
          id,
          yes: yes || Option.getOrUndefined(confirm) === "1",
          offerCommit: !noCommitOffer && Option.getOrUndefined(save) !== "0",
        }),
      ),
  ),
  "Remove a managed plugin",
);

const omarchyPluginCommand = describe(
  Command.make("plugin").pipe(
    Command.withSubcommands([pluginAdd, pluginUpdate, pluginRemove]),
  ),
  "Manage Omarchy plugin submodules. The manage-omarchy-plugin compatibility wrapper may pass trailing 0/1 confirmation and commit-offer values to update and remove.",
  [
    "dot omarchy plugin update timmo.clock --yes",
    "dot omarchy plugin remove timmo.clock",
  ],
  {
    description:
      "Import, update, or remove Omarchy plugins managed as dotfiles submodules. The Omarchy plugin lifecycle hook calls this command through the manage-omarchy-plugin compatibility wrapper.\n\nFor a repository that keeps its plugin in a subfolder, pass add --path with that folder. The submodule holds the whole repository, and the registry's path entry tells stow and update which folder to validate and deploy.\n\nThe shared panel components come from Groundwork's sync (mise run sync in the groundwork repository), which copies them into omarchy/.config/omarchy/components and each standalone plugin.",
    sections: [
      {
        title: "Exit codes",
        lines: [
          "0   Managed operation completed or was skipped",
          "1   Managed operation failed",
          "20  Plugin is unmanaged; continue with Omarchy's normal operation",
        ],
      },
    ],
  },
);

const omarchyCommand = describe(
  Command.make("omarchy").pipe(
    Command.withSubcommands([
      omarchyPluginCommand,
      describe(
        Command.make("shell").pipe(
          Command.withSubcommands([
            describe(
              Command.make("config", {}, () =>
                applyOmarchyShellConfig.pipe(Effect.asVoid),
              ),
              "Regenerate the Omarchy shell layout",
              ["dot omarchy shell config"],
              {
                description:
                  "Regenerate ~/.config/omarchy/shell.json from Omarchy's shipped default and the host-specific dotfiles layout without running the full stow flow.",
              },
            ),
          ]),
        ),
        "Manage the Omarchy shell",
      ),
    ]),
  ),
  "Manage Omarchy plugins and the shell layout",
);

const gitWebCommand = describe(
  Command.make(
    "web",
    {
      path: text(
        "path",
        "Repository directory; defaults to the current directory when no URL is supplied",
      ),
      url: text("url", "Web URL; defaults to the repository's GitHub page"),
      browser: text(
        "browser",
        "Override the repository browser with a name from dot-git.yml",
      ),
      workTime: bool(
        "work-time",
        "Use the work browser during work time, otherwise the desktop default",
      ),
      actions: bool("actions", "Open the repository's GitHub Actions page"),
    },
    ({ path, url, browser, workTime, actions }) =>
      gitWeb({
        path: optional(path),
        url: optional(url),
        browser: optional(browser),
        workTime,
        actions,
      }),
  ),
  "Open a Git web action using the repository's configured browser",
  [
    "dot git web",
    "dot git web --browser work",
    "dot git web --url https://github.com/example/project/issues/1",
  ],
  {
    description:
      "Resolves repository browser settings from dot-git.yml, including linked worktrees. URL-only actions use the GitHub repository in the URL. Named browsers are argument lists under browsers; each repository can select one with browser, or work-time for links.work during work hours and links.personal otherwise. When links is set, links.sites rules come first and unselected links follow the same routing as dot link open. Without links or a selection, uses the desktop default, and --work-time selects the work browser during work hours outside calendar leave. --browser overrides the selection. The Git panel uses --work-time for web actions and --browser work for Alt+Enter and Alt+click.",
  },
);

const linkCommand = describe(
  Command.make("link").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "open",
          {
            args: Argument.String("args").pipe(
              Argument.variadic(),
              Argument.withDescription(
                "One link, or browser arguments passed after --",
              ),
            ),
            background: bool(
              "background",
              "Leave focus and the cursor where they are, for links opened by tools rather than by you",
            ),
          },
          ({ args, background }) => linkOpen(args, background),
        ),
        "Open a link in the work or personal browser, or a dot:// link on its GitHub page",
        [
          "dot link open https://github.com/home-assistant/frontend",
          "dot link open --background http://localhost:38080/",
          "dot link open dot://git/issue/timmo001/dotfiles/1076",
          "dot link open -- --incognito",
        ],
        {
          description:
            "Routes a single HTTP or HTTPS link using links in dot-git.yml: the first matching links.sites rule, then the browser of the tracked repository a GitHub link belongs to, otherwise links.personal. A site rule or repository can select work-time, which opens links.work during work time outside calendar leave and links.personal otherwise. A site rule can be limited to some OMARCHY_HOST values with hosts, and can set a Hyprland workspace: the link opens in the browser's window there that was focused last, found by its links.window_classes pattern, or in a new window moved there. With --background, a link placed on a workspace leaves focus and the cursor where they were; link-open-background runs this for PLANNOTATOR_BROWSER, so reviews Plannotator opens by itself don't pull focus. Anything else, including no arguments, goes to links.personal unchanged. The link-browser desktop entry runs this as the default web browser, so xdg-open and Omarchy's browser launcher use it. A dot://git/issue/<owner>/<repo>/<number> or dot://git/pull/... link opens that item's GitHub page through the same routing; the dot-link desktop entry handles the dot:// scheme. Failures are also sent as a desktop notification.",
        },
      ),
      describe(
        Command.make(
          "git",
          {
            urls: Argument.String("urls").pipe(
              Argument.variadic({ min: 1 }),
              Argument.withDescription("GitHub issue or pull request URLs"),
            ),
            json: bool("json", "Print JSON (the default under an AI agent)"),
          },
          ({ urls, json }) => linkGit({ urls, json }),
        ),
        "Print the dot:// links for GitHub issues and pull requests",
        [
          "dot link git https://github.com/timmo001/dotfiles/issues/1079",
          "dot link git https://github.com/timmo001/dotfiles/pull/1080 --json",
        ],
        {
          description:
            "Read-only. For each URL, reports the dot://git/<issue|pull>/<owner>/<repo>/<number> link (null when the URL isn't a GitHub issue or pull request). The Git panel no longer lists issues or pull requests, so listed is always false and markdown always null. Prints JSON with --json or when run under an AI agent, otherwise one line per URL.",
        },
      ),
      describe(
        Command.make(
          "native-host",
          {
            origin: Argument.String("origin").pipe(
              Argument.variadic(),
              Argument.withDescription(
                "The calling extension's origin, which Chromium passes and this ignores",
              ),
            ),
          },
          () => linkNativeHost,
        ),
        "Native messaging host for the dot links Chromium extension",
        [],
        {
          description:
            "Chromium runs this through the link-native-host wrapper; it isn't for running by hand. Reads one length-prefixed JSON request on stdin: resolve {url} replies with the page's dot:// link, listed (always false now that the Git panel doesn't list issues or pull requests), counting a pull request's tabs such as /changes, and the name of its tracked checkout, open {url} opens its GitHub page through dot link open, review {url} opens a pull request, from any of its tabs, in a Plannotator review through uwsm-app, agent {url} starts an OpenCode agent on an issue or pull request in its tracked checkout through dot herdr repo open, with a prompt that loads the repository's matching skills and differs for items you opened, are assigned or (for issues) own the repository of, and clear-deps queues a run of upkeep's notifications job now instead of waiting for its schedule, and route {url} opens any web link through dot link open, for links clicked in web app windows. dot stow builds the extension in chromium-extension/ and writes the host manifest into each browser in links.extension.user_data_dirs in dot-git.yml.",
        },
      ),
    ]),
  ),
  "Route links to the work or personal browser",
);

const gitDiffCommand = describe(
  Command.make(
    "diff",
    {
      barJson: bool(
        "bar-json",
        "JSON output for status bars and shell modules",
      ),
      panelJson: bool(
        "panel-json",
        "Full JSON snapshot for the native shell panel",
      ),
    },
    ({ barJson, panelJson }) =>
      Effect.gen(function* () {
        if (barJson) return yield* diffBarJson();

        if (panelJson) return yield* diffPanelJson();

        return yield* diffRaw();
      }),
  ),
  "Show repository change state across all tracked repositories.",
  ["dot git diff", "dot git diff --bar-json", "dot git diff --panel-json"],
  {
    modes: [
      "(default)       Text summary of repos with changes",
      "--bar-json      JSON output for status bars",
      "--panel-json    Full JSON panel snapshot",
    ],
  },
);

const gitLogCommand = describe(
  Command.make(
    "log",
    {
      refresh: bool("refresh", "Re-read every repository, ignoring the cache"),
      panelJson: bool(
        "panel-json",
        "Return managed repositories and their recent commits as JSON",
      ),
    },
    ({ refresh, panelJson }) => gitLog(refresh, panelJson),
  ).pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "show",
          {
            path: Flag.String("path").pipe(
              Flag.withDescription("Managed repository checkout path"),
            ),
            sha: text("sha", "Full or abbreviated commit SHA"),
            from: text(
              "from",
              "Show the net changes to --sha from this earlier commit, or from the empty tree with root",
            ),
            files: Flag.String("file").pipe(
              Flag.atLeast(0),
              Flag.withDescription(
                "Repository-relative file to limit the result to; repeatable",
              ),
            ),
            changes: Flag.Literals("changes", [
              "uncommitted",
              "unpushed",
              "incoming",
            ]).pipe(
              Flag.optional,
              Flag.withDescription(
                "Preview uncommitted changes including untracked files, commits not pushed upstream, or fetched commits not pulled yet",
              ),
            ),
          },
          ({ path, sha, from, changes, files }) =>
            gitLogShow(
              path,
              optional(sha),
              optional(changes),
              optional(from),
              files,
            ),
        ),
        "Return changed files and a diff preview as JSON for the Git panel, for one commit, a commit range or a repository's local changes",
      ),
    ]),
  ),
  "Show recent commits across managed repositories",
  [
    "dot git log",
    "dot git log --panel-json",
    "dot git log show --path ~/repos/example --sha abc1234",
    "dot git log show --path ~/repos/example --from def5678 --sha abc1234",
    "dot git log show --path ~/repos/example --changes uncommitted",
  ],
  {
    description:
      "Lists the latest commits on each managed checkout's branch, including fetched upstream commits that are not pulled yet. Results are cached per repository and only re-read when HEAD or the upstream ref moves; --refresh re-reads everything.",
  },
);

const gitPullRequestsCommand = describe(
  Command.make(
    "list",
    {
      repo: text("repo", "Select an enabled repository by name or GitHub slug"),
      refresh: bool(
        "refresh",
        "Fetch now instead of using the 15-minute cache",
      ),
      ignore: Flag.Int("ignore").pipe(
        Flag.withDescription(
          "Hide a PR locally from the list and counters; requires --repo",
        ),
        Flag.optional,
      ),
      panelJson: bool(
        "panel-json",
        "Return enabled repositories and their open pull requests as JSON",
      ),
    },
    ({ repo, refresh, ignore, panelJson }) =>
      pullRequestsQuery(
        { repo: optional(repo), refresh, ignore: optional(ignore) },
        panelJson,
      ),
  ),
  "Track open pull requests for enabled repositories, independently of GitHub notifications",
  ["dot pr list --panel-json", "dot pr list --refresh"],
  {
    description:
      "Opt in with pull_requests.enabled in private dot-git.yml. Open PRs include drafts and automation, ordered by latest update. Use --repo <repository> --ignore <number> to hide a PR locally from the list and all PR counters. Successful refreshes remove ignored entries once they close, merge or disappear. A non-draft PR is ready when at least one CI check passes and none fail, remain pending or are cancelled; failed check names are included. Queries fetch at most every 15 minutes unless --refresh is supplied. Failed fetches retain the last successful list and ignore entries, and report an error.",
  },
);

const gitIssuesCommand = describe(
  Command.make(
    "issues",
    {
      repo: text("repo", "Select an enabled repository by name or GitHub slug"),
      refresh: bool(
        "refresh",
        "Fetch now instead of using the 15-minute cache",
      ),
      panelJson: bool(
        "panel-json",
        "Return enabled repositories and their open issues as JSON",
      ),
    },
    ({ repo, refresh, panelJson }) =>
      issuesQuery({ repo: optional(repo), refresh }, panelJson),
  ),
  "Track open issues for enabled repositories, independently of GitHub notifications",
  ["dot git issues --panel-json", "dot git issues --refresh"],
  {
    description:
      "Opt in with issues.enabled in private dot-git.yml. Open issues exclude pull requests and are ordered by latest update. Rules under the top-level issues.exclude list hide matching issues, such as a Dependency Dashboard; each rule matches when every field it sets (title, author, label and optional repo) matches, case-insensitively. Queries fetch at most every 15 minutes unless --refresh is supplied. Failed fetches retain the last successful list and report an error.",
  },
);

const gitCommitCommand = describe(
  Command.make(
    "commit",
    {
      message: Flag.String("message").pipe(
        Flag.withAlias("m"),
        Flag.optional,
        Flag.withDescription("Single-line commit subject"),
      ),
      paths: Flag.Path("path").pipe(
        Flag.atLeast(0),
        Flag.withDescription("Commit only this file; repeatable"),
      ),
      amend: bool("amend", "Amend the previous commit"),
      push: bool("push", "Push after committing"),
      dryRun: bool("dry-run", "Preview without changing anything"),
      skipAgentOxlint: bool(
        "skip-agent-oxlint",
        "Commit despite agent Oxlint errors on changed lines",
      ),
      shepherd: bool(
        "shepherd",
        "After the push, hand the branch's open pull request to Upkeep's Shepherd",
      ),
    },
    ({ amend, dryRun, message, paths, push, shepherd, skipAgentOxlint }) =>
      gitCommitRaw({
        message: optional(message),
        paths,
        amend,
        push,
        dryRun,
        skipAgentOxlint,
        shepherd,
      }),
  ),
  "Commit staged changes through the guarded gateway. Subjects must be one line, have no trailing full stop, and stay within the hard length limit. Explicit --path scopes never imply git add -A; --amend keeps the existing message unless --message is supplied.",
  [
    'dot git commit -m "Add commit gateway"',
    'dot git commit -m "Scope to one file" --path src/git/commands/Status.ts',
    'dot git commit -m "Commit and push" --push',
    'dot git commit -m "Push and hand to Shepherd" --push --shepherd',
    "dot git commit --amend",
    'dot git commit --amend -m "Reword the previous commit"',
    'dot git commit -m "Preview only" --dry-run',
  ],
  {
    description:
      "Create a commit through dot's guarded gateway instead of raw git commit. The subject is validated as a single line with no trailing full stop and a length limit, then the staged set (or an explicit --path scope) is committed. It never runs git add -A.\n\nPass --amend to rewrite the previous commit instead of creating a new one; it keeps the existing message unless you pass --message. With --push, an amend force-pushes with --force-with-lease, never a plain force.\n\nUpkeep's Shepherd is opt in. With --push --shepherd on a branch other than the default, and with upkeep installed, the open pull request gh finds for the branch is handed to Shepherd with Upkeep's default setting and hours; dot git shepherd does the same after a push. With no open pull request nothing is handed over: open it, then run dot git shepherd. One Shepherd is looking after isn't added again, so its setting and hours stay; one it has stopped on is handed back with them. Without --shepherd, a push hands nothing over, and says so when Shepherd isn't looking after the branch's open pull request. It never fails the commit or push.\n\nIn repositories opted into agent Oxlint, the files being committed are linted and only findings on added or modified lines are reported. Warnings print and the commit continues; errors refuse the commit until they are fixed or --skip-agent-oxlint is passed. Agents are routed here by the dot-git-commit skill and blocked from raw git commit in the OpenCode permission config.",
    modes: [
      "(default)  Commit the staged set",
      "--path     Commit only named files",
      "--amend    Rewrite the previous commit",
      "--dry-run  Preview the plan without changes",
    ],
    sections: [
      {
        title: "Message guards",
        lines: [
          "Single line      Rejects multi-line messages",
          "No em/en-dash    Rejects em/en-dashes; use a hyphen",
          "No full stop     Rejects a trailing full stop",
          "Warn over 60     Warns on stderr, still commits",
          "Reject over 120  Fails; shorten the subject",
        ],
      },
      {
        title: "Base branch guard",
        lines: [
          "Refuses commits to the base branch of a repo you do not own.",
          "Owners you control are listed in git config dot.owner. Work on a feature branch.",
          "For a maintained fork with an owned origin, opt in one exact branch with git config --local dot.maintainedForkBranch <branch>.",
          "The exception requires owned origin fetch and push targets; global settings are ignored.",
        ],
      },
    ],
  },
);

const notificationReviewFlags = {
  repo: text(
    "repo",
    "Configured repository name/path or GitHub owner/repository",
  ),
  dryRun: bool(
    "dry-run",
    "Print repository batches and reasons without changing notifications",
  ),
};

const notificationDismissCommand = describe(
  Command.make("dismiss", notificationReviewFlags, ({ repo, dryRun }) =>
    notificationsDismiss({ scope: "all", repo: optional(repo), dryRun }),
  ).pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "dependencies",
          {
            ...notificationReviewFlags,
            mode: Flag.Literals("mode", ["all", "repos"]).pipe(
              Flag.withDescription(
                "Mark all verified dependencies done, or prompt per repository; omit to choose",
              ),
              Flag.optional,
            ),
          },
          ({ repo, dryRun, mode }) =>
            notificationsDismiss({
              scope: "dependencies",
              repo: optional(repo),
              dryRun,
              mode: optional(mode),
            }),
        ),
        "Review unread merged Renovate/Dependabot updates regardless of CI results. All-mode excludes unverifiable CI and exits 2 when some notifications could not be inspected but nothing failed. Opening GitHub returns to the review without dismissing anything. Upkeep's notifications job runs all-mode every 15 minutes; upkeep run notifications queues it now.",
      ),
      describe(
        Command.make("remaining", notificationReviewFlags, ({ repo, dryRun }) =>
          notificationsDismiss({
            scope: "remaining",
            repo: optional(repo),
            dryRun,
          }),
        ),
        "Review all other unread notifications per repository, including PRs with unresolved CI and their reasons. This pass always requires a choice before dismissal.",
      ),
    ]),
  ),
  "Show a coloured repository summary, then review merged dependencies followed by remaining unread notifications. Done queues work in the background while progress appears above the next choices. Every repository offers Done, Open on GitHub, Skip and Stop. Stop ends the questions and finishes queued work before a completion and issues summary. --repo selects a single notification stack. Bar hiding preferences do not restrict this inbox.",
  [
    "dot git notifications dismiss",
    "dot git notifications dismiss --repo owner/repository",
    "dot git notifications dismiss --dry-run",
    "dot git notifications dismiss dependencies --mode all",
    "dot git notifications dismiss remaining",
  ],
);

const gitNotificationsCommand = describe(
  Command.make(
    "notifications",
    {
      barJson: bool("bar-json", "JSON output for status bars (the default)"),
      all: bool("all", "Include read notifications"),
      participating: bool("participating", "Only participating threads"),
      markRead: text("mark-read", "Mark a thread as read"),
    },
    (input) =>
      Effect.gen(function* () {
        const options: GitNotificationQueryOptions | undefined =
          input.all || input.participating
            ? {
                ...(input.all && { all: true }),
                ...(input.participating && { participating: true }),
              }
            : undefined;

        if (Option.isSome(input.markRead))
          return yield* notificationsMarkRead(input.markRead.value);

        return yield* notificationsBarJson(options);
      }),
  ).pipe(Command.withSubcommands([notificationDismissCommand])),
  "Print the authenticated GitHub notification inbox as filtered bar JSON. --all and --participating widen the query; --mark-read marks a thread as read.",
  [
    "dot git notifications",
    "dot git notifications --bar-json",
    "dot git notifications --participating",
    "dot git notifications dismiss --dry-run",
    "dot git notifications --mark-read 12345",
  ],
  {
    modes: [
      "(default)       Status-bar JSON",
      "--mark-read      Mark a thread as read",
    ],
  },
);

const gitCommand = describe(
  Command.make("git").pipe(
    Command.withSubcommands([
      gitDiffCommand,
      gitLogCommand,
      gitWebCommand,
      gitCommitCommand,
      describe(
        Command.make("shepherd", {}, () => addToShepherd()),
        "Hand the current branch's open pull request to Upkeep's Shepherd",
        ["dot git shepherd"],
        {
          description:
            "Shepherd is opt in: run this after a push only when the user asks for it, or says yes when an agent asks. It hands Shepherd the open pull request gh finds for the current branch, with Upkeep's default setting and hours, as dot git commit --push --shepherd does. With no open pull request there's nothing to hand over, so open it first. One Shepherd is looking after isn't added again, one it has stopped on is handed back with its own setting and hours, and when Upkeep refuses one, such as someone else's fork, its reason is printed. Follow a pull request in Upkeep's dashboard, or with upkeep_github_shepherdList from an agent.",
        },
      ),
      gitNotificationsCommand,
      gitIssuesCommand,
      describe(
        Command.make("watch", {}, () => gitWatch),
        "Print the Git panel's state from the dot daemon as JSON, then again after each part changes",
        ["dot git watch"],
        {
          description:
            "The daemon reads the Git panel's parts every minute: diff (as dot git diff --bar-json prints it), panel (dot git diff --panel-json) and log (dot git log --panel-json). Each is { value } or { error }, and is missing until it has been read once. Each part is published as soon as it is read, and the daemon also keeps the whole snapshot in $XDG_RUNTIME_DIR/dot/status/git.json for the Git panel. Exits 1 when the daemon can't be reached or stops.",
        },
      ),
      describe(
        Command.make(
          "refresh",
          {
            force: bool(
              "force",
              "Fetch pull requests and issues and re-read the commit log instead of using their caches",
            ),
          },
          ({ force }) => gitRefresh(force),
        ),
        "Ask the dot daemon to read the Git panel's state again",
        ["dot git refresh", "dot git refresh --force"],
        {
          description:
            "Returns once every part has been read; dot git watch prints the changes. Exits 1 when the daemon can't be reached.",
        },
      ),
    ]),
  ),
  "Work across tracked Git repositories",
);

const sessionCommand = describe(
  Command.make("session").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "status",
          {
            sessionId: Argument.String("session-id").pipe(
              Argument.withDescription(
                "OpenCode 2 session ID; without it, the current session ($OPENCODE_SESSION_ID, or the one Herdr reports for this pane)",
              ),
              Argument.optional,
            ),
            warnAt: Flag.Finite("warn-at").pipe(
              Flag.withDefault(70),
              Flag.filter(
                (value) => value > 0 && value <= 100,
                () =>
                  "Warning percentage must be greater than 0 and at most 100",
              ),
              Flag.withDescription(
                "Context or input percentage reported as high pressure (default: 70)",
              ),
            ),
            json: bool(
              "json",
              "Print model, limits, context measurement and cumulative usage as JSON",
            ),
          },
          sessionStatusOrCurrent,
        ),
        "Query an OpenCode 2 session's model, variant and context pressure",
        [
          "dot session status",
          "dot session status ses_example --json",
          "dot session status ses_example --warn-at 80",
        ],
        {
          description:
            "Read-only OpenCode 2 session inspection through the configured launcher. Without a session ID it reads the current session: $OPENCODE_SESSION_ID, which OpenCode sets for its shell and Code Mode tools, else the OpenCode session Herdr reports for this pane. It never guesses from the focused pane or working directory. Reports the selected model and variant, supported variants, model limits, latest completed assistant token measurement, its age, the latest completed compaction, and separately labelled cumulative usage and cost. Context tokens include non-cached input, cache reads and writes, output and reasoning, matching OpenCode's display. Input usage includes non-cached and cached input. Pressure uses whichever percentage is higher: context-window usage or input-limit usage. Current usage is unknown after compaction without a new measurement, after a model/variant switch, or with a staged revert. Later tool results and messages are not counted. Looks back through at most 20 messages per type and marks incomplete lookups. --warn-at defaults to 70 percent: a workflow heuristic, not a proven cognitive degradation threshold. The command does not change models, compact or open sessions.",
        },
      ),
      describe(
        Command.make(
          "watch",
          {
            sessionId: Argument.String("session-id").pipe(
              Argument.withDescription("OpenCode 2 session ID to show"),
            ),
            closeAfter: Flag.Finite("close-after").pipe(
              Flag.withDefault(5),
              Flag.filter(
                (value) => value > 0,
                () => "Minutes must be greater than 0",
              ),
              Flag.withDescription(
                "Minutes to wait for a key once the session is idle before exiting (default: 5)",
              ),
            ),
          },
          (options) =>
            sessionWatch({
              sessionId: options.sessionId,
              closeAfter: Duration.minutes(options.closeAfter),
            }),
        ),
        "Show an OpenCode 2 session live and read-only",
        [
          "dot session watch ses_example",
          "dot session watch ses_example --close-after 1",
        ],
        {
          description:
            "Follows a session through the OpenCode service and prints its prompt, thinking, one line per tool call and each reply as rendered markdown, in the style of OpenCode's log view. It never sends input, so it is safe in a side pane. Once the session is idle it prints how to reopen it with opencode2 --session, then exits on any key or after --close-after minutes; if the session starts working again meanwhile, it carries on showing it. The subagent viewer plugin opens it in a narrow Herdr pane for each subagent.",
        },
      ),
      describe(
        Command.make(
          "send",
          {
            sessionId: Argument.String("session-id").pipe(
              Argument.withDescription(
                "OpenCode 2 session ID; without it, an agent sends its current session ($OPENCODE_SESSION_ID, or its own Herdr pane's) and a person picks an OpenCode pane from Herdr",
              ),
              Argument.optional,
            ),
            to: Flag.String("to").pipe(
              Flag.optional,
              Flag.withDescription(
                "The machine to move it to, from dot session queue; without it, a person picks one",
              ),
            ),
            json: bool("json", "Print the move as JSON"),
          },
          ({ sessionId, to, json }) =>
            sessionSend({
              sessionId: Option.getOrUndefined(sessionId),
              to: Option.getOrUndefined(to),
              json,
            }),
        ),
        "Move a session to another machine through Upkeep's Move",
        [
          "dot session send",
          "dot session send ses_example --to laptop",
          "dot session send --to station --json",
        ],
        {
          description:
            "Runs upkeep moves start, the Move in Upkeep's dashboard: the session goes to the machine you pick with its workers there and every subagent. A running turn is stopped, the checkouts' uncommitted changes and unpushed commits land in fresh worktrees at the same commit, the copy gets a handoff and carries on, and the original is archived. To a machine that's off, the move waits on the Upkeep server and lands when that machine is back; dot session cancel drops it until then. A person sees each step until it lands or waits; an agent or --json gets the move as it starts. Moving an agent's own session stops its turn. Needs upkeep with $UPKEEP_SERVER and $UPKEEP_ADMIN_TOKEN.",
        },
      ),
      describe(
        Command.make(
          "queue",
          { json: bool("json", "Print the moves and machines as JSON") },
          sessionQueue,
        ),
        "List the moves going on and the machines to move to",
        ["dot session queue", "dot session queue --json"],
        {
          description:
            "Runs upkeep moves list: each move still moving, waiting for its machine to come back, or landed with only archiving the original left, newest first, and the machines a session can move to.",
        },
      ),
      describe(
        Command.make(
          "cancel",
          {
            moveIds: Argument.String("move-id").pipe(
              Argument.atLeast(0),
              Argument.withDescription(
                "Move IDs from dot session queue; without them, a person picks one that waits",
              ),
            ),
            json: bool("json", "Print the cancelled moves as JSON"),
          },
          sessionCancel,
        ),
        "Cancel a move that waits for its machine",
        ["dot session cancel", "dot session cancel mv_example"],
        {
          description:
            "Runs upkeep moves cancel, leaving the originals where they are. Only a move waiting for its machine can be cancelled; one that has started landing finishes.",
        },
      ),
      describe(
        Command.make(
          "current",
          {
            json: bool(
              "json",
              "Print the session's ID, title and directory as JSON",
            ),
          },
          sessionCurrent,
        ),
        "Print the current OpenCode 2 session's ID",
        ["dot session current", "dot session current --json"],
        {
          description:
            "Reads $OPENCODE_SESSION_ID, which OpenCode sets for its shell and Code Mode tools, else the OpenCode session Herdr reports for this pane. Fails when neither names a session.",
        },
      ),
    ]),
  ),
  "Inspect and move agent sessions",
);

const simpleCommands = [
  describe(
    Command.make(
      "snapshot",
      {
        sort: Flag.Literals("sort", ["cpu", "mem"]).pipe(
          Flag.withDefault("mem"),
          Flag.withDescription(
            "Sort the process tree and JSON process list by CPU or memory",
          ),
        ),
        limit: integer(
          "limit",
          "Maximum visible tree processes, including parents, and entries per ranking table",
          40,
        ).pipe(
          Flag.filter(
            (value) => Number.isSafeInteger(value) && value > 0,
            () => "Limit must be a positive integer",
          ),
        ),
        minMemoryMib: Flag.Finite("min-memory-mib").pipe(
          Flag.withDefault(80),
          Flag.filter(
            (value) => Number.isFinite(value) && value >= 0,
            () => "Memory cutoff must be finite and non-negative",
          ),
          Flag.withDescription(
            "Minimum measured subtree PSS in MiB for memory sorting (default: 80)",
          ),
        ),
        minCpu: Flag.Finite("min-cpu").pipe(
          Flag.withDefault(1),
          Flag.filter(
            (value) => Number.isFinite(value) && value >= 0,
            () => "CPU cutoff must be finite and non-negative",
          ),
          Flag.withDescription(
            "Minimum measured subtree CPU percentage for CPU sorting (default: 1; 100% = one core)",
          ),
        ),
      },
      snapshot,
    ),
    "Save a CPU and memory snapshot with process rankings",
    [
      "dot snapshot",
      "dot snapshot --sort cpu",
      "dot snapshot --limit 40",
      "dot snapshot --min-memory-mib 50",
    ],
    {
      description:
        "Print a Markdown CPU and memory summary with a usage-filtered process tree. --sort mem defaults to an 80 MiB measured subtree PSS cutoff; --sort cpu defaults to 1% of one core. Adjust these with --min-memory-mib and --min-cpu. Each tree row shows aligned memory and CPU totals beside the process name. Totals include hidden children, so small workers can qualify together; parent and child totals overlap. Expand the largest remaining qualifying branch until --limit visible processes are reached (default: 40, including ancestors). Zero-usage branches are omitted. The saved report adds CPU, memory and process-name rankings with the same cutoffs and per-table limit, plus pressure measurements. Interactive human runs open it in $EDITOR (vi if unset). The internal dot agent detect check automatically selects JSON. JSON retains all sampled processes and the complete processTree, and reportSelection identifies visible PIDs, cutoffs, the limit and omitted count. Missing measurements are null; unavailable parents are marked. CPU is sampled over approximately one second; 100% per process means one logical CPU. PSS divides shared pages between processes. Reports are saved in the system temporary directory ($TMPDIR, normally /tmp), named dot-snapshot-<timestamp>.md or .json. Existing output files are never overwritten.",
    },
  ),
  describe(
    Command.make("work-time", {}, () => workTime),
    "Print whether it's work time now, as JSON",
    ["dot work-time"],
    {
      description:
        'Print {"work": true} during work hours from the private work schedule, unless calendar leave is active, otherwise {"work": false}. A missing schedule counts as outside work time. Notes go to stderr, so stdout is always the JSON line.',
    },
  ),
  describe(
    Command.make("firewall", {}, () => configureFirewallRules),
    "Reconcile managed ufw firewall rules",
    ["dot firewall"],
    {
      description:
        "Ensure the managed ufw allow rules are present with their exact source, destination, interface/direction, and purpose comment. Missing rules are added, stale-comment rules are deleted and re-added, then ufw is reloaded once. A source-restricted rule does not satisfy a managed any-source rule.",
    },
  ),
  describe(
    Command.make("doctor", {}, () => doctor),
    "Run parallel health checks for dependencies, repositories, stow integrity, services, packages, browser configuration, hardware video, firewall rules, and OpenCode/Herdr integration. A timestamped report is always written under ~/.local/state/dot/logs/.",
    [],
    {
      description:
        "Run health checks on the dotfiles system. All checks run in parallel and each section streams to the terminal as it finishes, followed by a grouped summary. A timestamped log is always written under ~/.local/state/dot/logs/.",
      sections: [
        {
          title: "Checks performed",
          lines: [
            "Dependencies and configured gh extensions",
            "Repositories, origin HEAD, git config, and stow integrity",
            "OpenCode, Herdr, notifications, timers, and UWSM integration",
            "Omarchy host links, browser flags/extensions, and hardware video",
            "Public/private packages, pacman hooks, and managed firewall rules",
          ],
        },
        {
          title: "Exit codes",
          lines: [
            "0  No critical errors (warnings may still be present)",
            "1  One or more critical errors found",
          ],
        },
      ],
    },
  ),
  describe(
    Command.make("clean", {}, () => clean),
    "Unstow managed dotfiles",
  ),
] as const;

const agentSyncCommand = describe(
  Command.make("sync", {}, () => agentsSync),
  "Mirror AGENTS.md to agent harness instruction files",
  ["dot agent sync"],
  {
    description:
      "Mirror ~/.config/opencode/AGENTS.md to each agent harness's instruction file, then trust each tracked repository from private dot-git.yml in Claude Code (~/.claude.json) so it opens without the workspace trust prompt. Each repository is trusted once, the first time its checkout exists; dot remembers it in its state directory, so untrusting it in Claude Code later sticks. Runs as part of dot update and dot init.",
  },
);

const secretsCommand = describe(
  Command.make("secrets").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "push",
          {
            target: Argument.String("target").pipe(
              Argument.withDescription(
                "SSH destination of the machine, such as aidan@arch-station.local",
              ),
            ),
            force: bool(
              "force",
              "Write every file, even ones whose template hasn't changed",
            ),
          },
          (options) => secretsPush(options),
        ),
        "Write another machine's secret files from this desktop's 1Password",
        [
          "dot secrets push aidan@arch-station.local",
          "dot secrets push --force aidan@nas.local",
        ],
        {
          description:
            "Reads the target's own descriptors from ~/.config/dot/secret-files.d/ over SSH, so it gets exactly its host's files, fills in their {{ op://... }} references with op on this machine, where 1Password unlocks through its app, and copies each file over with mode 0600. Only files that are missing or whose template changed are written, unless --force. Each written file is recorded in the target's ~/.local/state/dot/secret-files.json with the hash dot stow uses, so the target's own stow treats it as current and never needs op, and its units are enabled and restarted.",
        },
      ),
    ]),
  ),
  "Write other machines' secret files from this desktop",
  ["dot secrets push aidan@arch-station.local"],
);

const setupCommand = describe(
  Command.make("setup").pipe(
    Command.withSubcommands([
      describe(
        Command.make("private").pipe(
          Command.withSubcommands([
            describe(
              Command.make("repo", {}, () => setupPrivateRepo),
              "Sync and register the private pacman repository",
              ["dot setup private repo"],
              {
                description:
                  "Sync the private Arch package repo mirror, write the private pacman repo snippet, and add the Include line to /etc/pacman.conf when it is missing. This repairs Omarchy pacman.conf refreshes that remove local repository includes. Privileged writes prefer pkexec and fall back to sudo.",
              },
            ),
          ]),
        ),
        "Set up private package sources",
      ),
      describe(
        Command.make("public").pipe(
          Command.withSubcommands([
            describe(
              Command.make("repo", {}, () => setupPublicRepo),
              "Trust and register the public timmo pacman repository",
              ["dot setup public repo"],
              {
                description:
                  "Download the public signing key, require its pinned full fingerprint, locally sign it in pacman's keyring, and register the signed [timmo] repository before the other package repositories. The command fails before changing trust or pacman configuration when the repository is unavailable or the downloaded fingerprint does not match.",
              },
            ),
          ]),
        ),
        "Set up public package sources",
      ),
      describe(
        Command.make("herdr").pipe(
          Command.withSubcommands([
            describe(
              Command.make("machines", {}, () => setupHerdrMachines),
              "Save the Herdr SSH machines from the private machine list in Herdr and hc",
              ["dot setup herdr machines"],
              {
                description:
                  "Sync SSH authorised keys, known hosts and saved `hc` machines from the private ~/.config/dot/herdr-machines.yml. A machine whose host is this device's hostname is left out, so a device never lists itself. Each listed machine hc doesn't have yet is added with `hc machine add --install`, named from its label in lowercase (\"[HA] SSH\" is ha-ssh), and an ssh:// target with a port goes through --via. A machine that can't be reached is tried again next time. `dot up herdr` runs the same steps and only reports them when they add machines or fail.",
              },
            ),
          ]),
        ),
        "Set up Herdr",
      ),
      describe(
        Command.make("station", {}, () => applyStationSystem),
        "Apply Station's system setup",
        ["dot setup station"],
        {
          description:
            "Install Station's root-owned files when they differ: passwordless sudo for this user (checked with visudo first), the logind lid settings, the polkit rules for dot screen and the power profile, Plasma Login Manager's autologin, the mount that keeps agent scratch in /tmp/opencode on disk (enabled, so it takes effect at the next boot) and the game, desk and headless commands in /usr/local/bin, with the Moonlight login session dot screen moonlight uses. Then set the boot target to multi-user.target, turn on lingering, move Kestrel's recordings into their own btrfs subvolume so snapper's root snapshots leave them out (stopping Kestrel while they move), and enable KRdp and Sunshine so they start with a screen session (their logins are set in System Settings › Remote Desktop and Sunshine's web UI), pick Plasma's on-screen keyboard as KWin's input method, make Chromium the default browser for xdg-settings and Plasma, and turn on KWin's game controller plugin, which moves the pointer with a controller while no app has it open. dot init runs it, and dot up runs it before the system upgrade.",
        },
      ),
    ]),
  ),
  "Set up package repositories, Herdr machines and Station's system",
);

const privatePublishCommand = describe(
  Command.make(
    "publish",
    {
      packageName: Argument.String("package-name").pipe(
        Argument.withDescription("Mapped private package name"),
      ),
      noGit: bool("no-git", "Skip package repo commit and push"),
      skipBuild: bool("skip-build", "Publish an existing artifact"),
      install: bool("install", "Install after publishing"),
    },
    ({ install, noGit, packageName, skipBuild }) =>
      privatePkgPublish({
        packageName,
        publishGit: !noGit,
        buildPackage: !skipBuild,
        installPackage: install,
      }),
  ),
  "Build and publish a private package",
  [
    "dot private pkg publish my-package --install",
    "dot private pkg publish --skip-build --no-git my-package",
  ],
  {
    description:
      "Build and publish a mapped private package into the private pacman repo.",
  },
);

const privateCommand = describe(
  Command.make("private").pipe(
    Command.withSubcommands([
      describe(
        Command.make("pkg").pipe(
          Command.withSubcommands([privatePublishCommand]),
        ),
        "Manage private packages",
      ),
    ]),
  ),
  "Work with the private package repository",
);

const skillsValidate = describe(
  Command.make("validate", {}, () => runSkillsMaintenance(["validate"])),
  "Validate the standalone skills repository",
);

const skillsImport = describe(
  Command.make(
    "import",
    {
      name: Argument.String("name").pipe(
        Argument.withDescription("Imported skill name"),
      ),
      apply: bool("apply", "Apply a clean imported snapshot"),
      metadataOnly: bool("metadata-only", "Materialise metadata only"),
      reviewedSha: text("reviewed-sha", "Set the reviewed upstream SHA"),
    },
    ({ apply, metadataOnly, name, reviewedSha }) =>
      runSkillsMaintenance([
        "import",
        name,
        ...(apply ? ["--apply"] : []),
        ...(metadataOnly ? ["--metadata-only"] : []),
        ...(Option.isSome(reviewedSha)
          ? ["--reviewed-sha", reviewedSha.value]
          : []),
      ]),
  ),
  "Import or refresh a reviewed skill snapshot",
);

const skillsUpdates = describe(
  Command.make(
    "updates",
    {
      check: bool("check", "Check only"),
      update: bool("update", "Apply clean updates"),
      json: bool("json", "Report as JSON"),
      skill: text("skill", "Limit to one skill"),
      noCommit: bool("no-commit", "Apply without committing"),
      skipReview: bool("skip-review", "Skip local-edit review"),
    },
    ({ check, json, noCommit, skill, skipReview, update }) =>
      runSkillsMaintenance([
        "updates",
        ...(check ? ["--check"] : []),
        ...(update ? ["--update"] : []),
        ...(json ? ["--json"] : []),
        ...(Option.isSome(skill) ? ["--skill", skill.value] : []),
        ...(noCommit ? ["--no-commit"] : []),
        ...(skipReview ? ["--skip-review"] : []),
      ]),
  ),
  "Check/apply imported skill updates",
  [
    "dot skills updates --json",
    "dot skills updates --update --skill agentic-workflows --no-commit",
  ],
);

const skillsCheck = describe(
  Command.make(
    "check",
    {
      openOpencode: bool("open-opencode", "Attempt OpenCode analysis"),
      diffOrigin: bool("diff-origin", "Diff against upstream origins"),
      skill: text("skill", "Check one skill"),
    },
    ({ diffOrigin, openOpencode, skill }) =>
      runSkillsMaintenance([
        "check",
        ...(Option.isSome(skill) ? ["--skill", skill.value] : []),
        ...(diffOrigin ? ["--diff-origin"] : []),
        ...(openOpencode ? ["--open-opencode"] : []),
      ]),
  ),
  "Check adapted imports against upstream",
  ["dot skills check --skill agentic-workflows"],
);

const consumerRepo = text(
  "repo",
  "owner/name of the consumer repository (default: the current directory's GitHub repository)",
);

const skillsConsumersAdd = describe(
  Command.make(
    "add",
    {
      repo: consumerRepo,
      skills: Argument.String("skill").pipe(
        Argument.atLeast(1),
        Argument.withDescription("Skills to share with the repository"),
      ),
    },
    ({ repo, skills }) =>
      editSkillConsumer("add", Option.getOrUndefined(repo), skills),
  ),
  "Share skills with a repository through consumers.yml, push the change and install them there straight away",
  [
    "dot skills consumers add code-review testing",
    "dot skills consumers add --repo timmo001/ha-bridge writing-style",
  ],
);

const skillsConsumersRemove = describe(
  Command.make(
    "remove",
    {
      repo: consumerRepo,
      all: bool(
        "all",
        "Stop sharing every skill, remove the copies now and drop the repository",
      ),
      skills: Argument.String("skill").pipe(
        Argument.atLeast(0),
        Argument.withDescription("Skills to stop sharing with the repository"),
      ),
    },
    ({ all, repo, skills }) =>
      editSkillConsumer("remove", Option.getOrUndefined(repo), [
        ...(all ? ["--all"] : []),
        ...skills,
      ]),
  ),
  "Stop sharing skills with a repository through consumers.yml, push the change and remove the copies there straight away. Dropping the last skill, or --all, also drops its entry.",
  [
    "dot skills consumers remove writing-style",
    "dot skills consumers remove --repo timmo001/ha-bridge --all",
  ],
);

const skillsConsumers = describe(
  Command.make("consumers").pipe(
    Command.withSubcommands([skillsConsumersAdd, skillsConsumersRemove]),
  ),
  "Manage repositories that receive shared skill copies",
);

const skillsCommand = describe(
  Command.make("skills").pipe(
    Command.withSubcommands([
      skillsValidate,
      skillsImport,
      skillsUpdates,
      skillsCheck,
      skillsConsumers,
    ]),
  ),
  "Maintain imported agent skills",
);

const completionsCommand = describe(
  Command.make(
    "completions",
    {
      shell: Argument.Literals("shell", ["bash", "fish", "zsh"]).pipe(
        Argument.withDescription("Shell to generate completions for"),
        Argument.withDefault("zsh"),
      ),
    },
    completions,
  ),
  "Generate shell completions",
  ["dot completions zsh", "dot completions bash", "dot completions fish"],
  {
    description:
      "Generate the managed dot and skill-maintenance completion files for the selected shell so the next dot stow installs them.",
  },
);

const isAgent = describe(
  Command.make(
    "detect",
    {
      quiet: Flag.Boolean("quiet").pipe(
        Flag.withAlias("q"),
        Flag.withDefault(false),
      ),
      json: bool("json", "Print JSON"),
    },
    isAgentCommand,
  ),
  "Detect whether an AI coding agent is running dot",
  [
    "dot agent detect",
    "dot agent detect --quiet",
    "dot agent detect --json",
    "dot agent detect && echo running under an agent",
  ],
  {
    description:
      "Detect whether dot is running under an agent harness from agent environment variables, falling back to a Linux /proc process-ancestry check. Exits 0 when an agent is detected and 1 otherwise, so scripts can branch with `if dot agent detect`. Set DOT_AGENT=1 to force detection on or DOT_AGENT=0 to force it off.",
    modes: [
      "(default)  Print the detected agent, or a no-agent message",
      "--quiet    Print only the provider id (nothing when no agent)",
      "--json     Print the detection result as JSON",
    ],
  },
);

const repoInductCommand = describe(
  Command.make(
    "induct",
    {
      path: Argument.Path("path", { pathType: "directory" }).pipe(
        Argument.optional,
      ),
      preset: Flag.Literals("preset", ["normal", "home-assistant"]).pipe(
        Flag.optional,
        Flag.withDescription("Private preset (default: normal)"),
      ),
      name: text("name", "Friendly repository label"),
      github: text(
        "github",
        "GitHub owner/repository (default: origin remote when it's on GitHub, otherwise none)",
      ),
      aliases: text(
        "aliases",
        "Space- or comma-separated aliases; empty for none",
      ),
      postUpdate: text("post-update", "Post-update command; empty for none"),
      agentOxlint: optionalBool(
        "agent-oxlint",
        "Enable agent Oxlint; --no-agent-oxlint disables it",
      ),
      activityEnabled: optionalBool(
        "activity-enabled",
        "Enable activity checks; --no-activity-enabled disables them",
      ),
      activitySchedule: text(
        "activity-schedule",
        "Activity schedule: five-field cron or work",
      ),
      notificationsEnabled: optionalBool(
        "notifications-enabled",
        "Enable notifications; --no-notifications-enabled disables them",
      ),
      notificationsSchedule: text(
        "notifications-schedule",
        "Notification schedule: five-field cron or work",
      ),
      ignoreBotActivity: optionalBool(
        "ignore-bot-activity",
        "Filter bot-only activity; --no-ignore-bot-activity shows it",
      ),
      pullRequests: optionalBool(
        "pull-requests",
        "Track open pull requests for dot pr list; --no-pull-requests turns them off",
      ),
      issues: optionalBool(
        "issues",
        "Track open issues for dot git issues; --no-issues turns them off (default: the preset, for repositories you own with GitHub issues enabled)",
      ),
      browser: text(
        "browser",
        "Named browser from dot-git.yml; empty for the desktop default",
      ),
      herdrAfter: text(
        "herdr-after",
        "Herdr workspace to open after; empty for none (default: last entry with the preset prefix)",
      ),
      machines: text(
        "machines",
        "Space- or comma-separated machines that want the repository; empty for none (default: the preset's)",
      ),
      notesRemote: text(
        "notes-remote",
        "Git remote for notes; empty for none (default: upstream when present)",
      ),
      agentLint: text(
        "agent-lint",
        "Agent lint command, split on spaces; empty for none",
      ),
      opencodeMcp: text(
        "opencode-mcp",
        "Space- or comma-separated OpenCode MCP overrides: name turns a server on, !name turns it off; empty for none",
      ),
      noninteractive: bool(
        "noninteractive",
        "Use flags and preset defaults without questions; preview by default",
      ),
      commit: bool(
        "commit",
        "Commit the proposed entry with --noninteractive after reviewing its preview",
      ),
    },
    (input) =>
      repoInduct({
        path: optional(input.path),
        preset: optional(input.preset),
        name: optional(input.name),
        github: optional(input.github),
        aliases: optional(input.aliases),
        postUpdate: optional(input.postUpdate),
        agentOxlint: optional(input.agentOxlint),
        activityEnabled: optional(input.activityEnabled),
        activitySchedule: optional(input.activitySchedule),
        notificationsEnabled: optional(input.notificationsEnabled),
        notificationsSchedule: optional(input.notificationsSchedule),
        ignoreBotActivity: optional(input.ignoreBotActivity),
        pullRequests: optional(input.pullRequests),
        issues: optional(input.issues),
        browser: optional(input.browser),
        herdrAfter: optional(input.herdrAfter),
        machines: optional(input.machines),
        notesRemote: optional(input.notesRemote),
        agentLint: optional(input.agentLint),
        opencodeMcp: optional(input.opencodeMcp),
        noninteractive: input.noninteractive,
        commit: input.commit,
      }),
  ),
  "Induct a local repository into private dot git config with a preview before committing",
  [
    "dot repo induct",
    "dot repo induct ~/repos/example --noninteractive --preset normal --name Example --aliases example",
    "dot repo induct ~/repos/example --noninteractive --preset normal --name Example --aliases example --commit",
  ],
  {
    description:
      "The terminal wizard asks for Normal (first and default) or Home Assistant, then every repository field using private dot-git-presets.yml defaults and local Git identity. Flags prefill the wizard. With --noninteractive, flags override preset defaults and the command only previews; repeat the reviewed options with --commit to save. Each run validates the complete config and shows the exact diff. The config must be tracked and clean; active commit hooks are refused. Existing entries and formatting are preserved. Commits through dot git commit without pushing or including unrelated staged files. Repositories already inducted are rejected; use dot agent oxlint --opt-in to enable their agent pass.",
  },
);

const repoListCommand = describe(
  Command.make(
    "list",
    {
      query: Argument.String("query").pipe(
        Argument.withDescription(
          "Filter by name, alias, GitHub slug or path (exact matches first)",
        ),
        Argument.optional,
      ),
      open: bool("open", "Only list repositories open in Herdr"),
      json: bool("json", "Print JSON (the default under an AI agent)"),
    },
    ({ query, open, json }) => repos({ query: optional(query), open, json }),
  ),
  "List tracked repositories and shortcuts from private dot-git.yml",
  [
    "dot repo list",
    "dot repo list notes",
    "dot repo list arch-repo --json",
    "dot repo list --open --json",
  ],
  {
    description:
      "Read-only lookup of the repositories and path shortcuts configured in private dot-git.yml, the same list behind the `dot-repos` picker and repository shortcuts. Reads the config directly, so it does not depend on the generated picker cache. Each entry reports name, path, github (null for shortcuts and repositories not on GitHub), aliases, kind, whether the checkout exists and whether it is the deepest tracked path containing the working directory. Each entry also reports herdr: live state from `herdr-app` and `hc`, with open, the spaces named for the repository or inside its worktrees (id, label, focused, tabCount, paneCount, agentStatus, checkoutPath, linkedWorktree), and the agents running in them (name, agent, status, workspaceId, paneId, focused, cwd). herdr is null when Herdr cannot be reached; agent status is a snapshot. A query matches name, aliases, GitHub slug or repository name, and path, case-insensitively, with exact matches first. --open keeps only repositories with an open Herdr space, and fails when Herdr cannot be reached. Prints JSON with --json or when run under an AI agent, otherwise an aligned table. Exits 1 when a query matches nothing, and fails when private config is unavailable or invalid.",
  },
);

const repoSearchCommand = describe(
  Command.make(
    "search",
    {
      query: Argument.String("query").pipe(
        Argument.withDescription(
          "Fuzzy terms matched against name, aliases, GitHub repository name and slug, directory and path",
        ),
        Argument.variadic({ min: 1 }),
      ),
      limit: Flag.Int("limit").pipe(
        Flag.filter(
          (value) => value > 0,
          () => "Limit must be positive",
        ),
        Flag.optional,
        Flag.withDescription("Maximum results (default: 5)"),
      ),
      all: bool("all", "Return every close match instead of the top 5"),
      json: bool("json", "Print JSON (the default under an AI agent)"),
    },
    ({ query, limit, all, json }) =>
      searchRepos({
        query: query.join(" "),
        limit: optional(limit),
        all,
        json,
      }),
  ),
  "Fuzzy-search tracked repositories and shortcuts",
  [
    "dot repo search pacman",
    "dot repo search omarchy clock",
    "dot repo search notse --limit 3 --json",
    "dot repo search ha --all",
  ],
  {
    description:
      "Ranks tracked repositories from private dot-git.yml by fuzzy match on name, aliases, GitHub repository name, GitHub slug, directory name and path (path matches count for less). Each whitespace-separated term must match some field, with typo and partial-word tolerance loose enough for ambiguous queries, though a term found only inside other words (her in weather) scores lower; matches under 40 or more than 20 points below the best are dropped. Returns the top 5 by default; use --limit to change that or --all for every close match, such as a whole group of repositories. Results carry the same fields as dot repo list, including herdr, plus score (1 to 100) and matched (the fields that matched), highest score first. JSON is { results, hint }, where hint says how many more matches --limit or --all would show and is omitted when there are none; the table ends with the same hint. Prints JSON with --json or when run under an AI agent, otherwise an aligned table. Exits 1 when nothing matches.",
  },
);

const repoHookCommand = describe(
  Command.make(
    "hook",
    {
      path: Argument.Path("path", { pathType: "directory" }).pipe(
        Argument.optional,
      ),
      from: text(
        "from",
        "HEAD before the pull; skip when the pull did not move it",
      ),
    },
    ({ path, from }) =>
      repoHook({ path: optional(path), from: optional(from) }),
  ),
  "Offer to run a tracked repository's post-update command",
  [
    "dot repo hook",
    'before=$(git rev-parse HEAD); git pull && dot repo hook --from "$before"',
  ],
  {
    description:
      "Looks up the repository containing path (default: the working directory) in private dot-git.yml and, when it has a post_update command, asks whether to run it from the repository root, as dot up does after pulling. With --from, does nothing when HEAD still matches that revision. Untracked repositories and ones without a post_update command exit quietly. Outside a terminal or under an AI agent it only prints the command. The gpu shell function and lazygit's p binding run it after a plain git pull.",
  },
);

const repoCommand = describe(
  Command.make("repo").pipe(
    Command.withSubcommands([
      repoListCommand,
      repoSearchCommand,
      repoInductCommand,
      repoHookCommand,
    ]),
  ),
  "List, induct and run hooks for tracked repositories in private dot-git.yml",
);

const prQueueCommand = describe(
  Command.make(
    "queue",
    {
      repo: text("repo", "Repository slug (default: the current checkout)"),
      search: text(
        "search",
        "Pull request search overriding review_search from private dot-git.yml",
      ),
      reviewable: bool(
        "reviewable",
        "Search open non-draft PRs beyond the saved review search and include descriptions, review and PR comment text",
      ),
      since: Flag.String("since").pipe(
        Flag.withDefault("today"),
        Flag.withDescription(
          "Activity window start: today, yesterday, YYYY-MM-DD (local midnight), an ISO timestamp, or an age such as 12h, 3d or 1w",
        ),
      ),
      sort: Flag.Literals("sort", [
        "effort",
        "updated",
        "created",
        "size",
      ]).pipe(
        Flag.withDefault("effort"),
        Flag.withDescription(
          "Queue order: effort groups (small, medium, large, not ready), or one table by updated, created or size",
        ),
      ),
      only: Flag.Literals("only", ["queue", "activity"]).pipe(
        Flag.optional,
        Flag.withDescription(
          "Print only the review queue or only the activity window",
        ),
      ),
      limit: integer("limit", "Maximum queue pull requests", 200).pipe(
        Flag.filter(
          (value) => value > 0,
          () => "Limit must be positive",
        ),
      ),
      json: bool("json", "Print JSON instead of Markdown"),
      threads: bool(
        "threads",
        "Include the comments of unresolved review threads for queue pull requests",
      ),
    },
    (input) =>
      prQueue({
        ...input,
        repo: optional(input.repo),
        search: optional(input.search),
        only: optional(input.only),
      }),
  ),
  "List reviewable pull requests and what was opened, merged or closed recently",
  [
    "dot pr queue",
    "dot pr queue --only queue --reviewable --json",
    "dot pr queue --only activity --since 2026-09-19",
    "dot pr queue --sort updated --since 3d --json",
  ],
  {
    description:
      "Run the repository's review_search from private dot-git.yml (or --search) and classify each pull request deterministically: size from changed lines, failing and pending checks, latest reviews, review decision, unresolved review threads by author, labels, comment count and first-time contributors. --reviewable searches beyond the saved filter, includes PR descriptions, recent comments and thread text, and leaves judgement of those comments to the reviewer. --threads adds each unresolved thread's comments for the saved search. Effort groups are small (up to 150 changed lines), medium (up to 400) and large; a failing check or requested changes makes a pull request not ready. The activity window lists every pull request merged, closed without merging or opened since --since, newest first, with size and labels, plus the net change in open pull requests. Read-only.",
  },
);

const prReviewsCommand = describe(
  Command.make(
    "reviews",
    {
      prs: Argument.Int("pr").pipe(
        Argument.atLeast(0),
        Argument.withDescription(
          "Pull request numbers (default: the current branch's pull request)",
        ),
      ),
      repo: text("repo", "Repository slug when the PRs are elsewhere"),
      branch: text(
        "branch",
        "Read the open pull request with this head branch instead",
      ),
      json: bool("json", "Print the review state as JSON instead of Markdown"),
    },
    (input) =>
      prReviews({
        ...input,
        repo: optional(input.repo),
        branch: optional(input.branch),
      }),
  ),
  "Print a pull request's reviews and review threads once",
  [
    "dot pr reviews",
    "dot pr reviews --json",
    "dot pr reviews 54322 54325 --repo home-assistant/frontend",
    "dot pr reviews --branch fix-logs --repo home-assistant/frontend --json",
  ],
  {
    description:
      "Fetch each pull request's latest reviews, every review thread with its comments, and bot reviews still requested, then exit. Follow one Shepherd looks after in Upkeep's dashboard, or with upkeep_github_shepherdList from an agent. The Markdown lists reviews newest first, unresolved threads with every comment in full, and resolved or minimized threads with only their replies. --branch finds the open pull request whose head is that branch of the repository (not a fork's) in the same GraphQL query as its reviews, for pollers that would otherwise look the pull request up first; with no open pull request it prints none and exits 0. --json prints { pullRequests } with number, title, url, owner, name, repo, head, openThreads, botRequests, reviews and threads for each pull request (empty when --branch has no open pull request). Read-only; exits 1 when a pull request cannot be resolved or fetched.",
  },
);

const prCommand = describe(
  Command.make("pr").pipe(
    Command.withSubcommands([
      prReviewsCommand,
      prQueueCommand,
      gitPullRequestsCommand,
    ]),
  ),
  "Watch, list, read reviews on and queue pull requests",
);

const agentOxlintCommand = describe(
  Command.make(
    "oxlint",
    {
      paths: Argument.Path("path", { pathType: "either" }).pipe(
        Argument.atLeast(0),
      ),
      all: bool("all", "Lint the complete repository tree"),
      changed: bool(
        "changed",
        "Lint uncommitted changes and report only findings on changed lines; paths narrow the scope",
      ),
      optIn: bool(
        "opt-in",
        "Enable the existing private config entry and commit the single-line change",
      ),
      force: bool(
        "force",
        "Run even if the repository is not opted in or already has Oxlint",
      ),
    },
    agentOxlint,
  ),
  "Run the advisory generic Oxlint pass on JavaScript and TypeScript changes in an opted-in repository. Repository-owned Oxlint takes precedence. Use --changed normally, explicit paths to lint whole files, or --all when explicitly requested. Pass --force to run despite those skips.",
  [
    "dot agent oxlint --changed",
    "dot agent oxlint --changed src/example.ts",
    "dot agent oxlint src/example.ts",
    "dot agent oxlint src/one.ts src/two.ts",
    "dot agent oxlint --all",
    "dot agent oxlint --force src/example.ts",
    "dot agent oxlint --opt-in",
  ],
  {
    description:
      "Run the generic @timmo001/oxlint-rules recommended config from a dot-managed cache without changing the target repository. The current repository must set agent_oxlint: true in private dot-git.yml. Repositories with their own Oxlint config, dependency, script, or local binary are skipped because their local setup takes precedence. Pass --force to run anyway. Diagnostics are advisory and do not make these personal rules authoritative for the host repository. --changed compares the working tree and untracked files with HEAD, prints only findings on added or modified lines, and exits non-zero when any remain. Paths with --changed limit that comparison to those files or directories. dot git commit runs the same check on the files it commits.",
    modes: [
      "--changed  Lint uncommitted changes, reporting only changed lines; add paths to narrow",
      "<path>...  Lint explicit files or directories in full",
      "--all      Lint the complete repository tree",
      "--force    Run even if opt-in or repository Oxlint would skip",
      "--opt-in   Enable and commit the existing config entry; add paths or --all to also lint",
    ],
    sections: [
      {
        title: "Opt-in",
        lines: [
          "--opt-in adds or sets only agent_oxlint: true in an existing private repository entry, preserving all other bytes. If the entry is missing, it offers the repo induct wizard with agent Oxlint prefilled as enabled. Without a terminal it prints induction instructions. The config must be tracked and clean. Active commit hooks are refused rather than bypassed so formatters cannot expand the change. Commits through dot git commit without pushing; unrelated staged files are excluded. An existing opt-in creates no commit.",
        ],
      },
    ],
  },
);

const agentLintCommand = describe(
  Command.make(
    "lint",
    {
      paths: Argument.Path("path", { pathType: "either" }).pipe(
        Argument.atLeast(0),
      ),
      json: bool("json", "Print one JSON report instead of log lines"),
      all: bool("all", "Lint every file, not only changed ones"),
      only: Flag.String("only").pipe(
        Flag.atLeast(0),
        Flag.withDescription("Run only the command with this name; repeatable"),
      ),
    },
    agentLint,
  ),
  "Run the repository's agent_lint commands from private dot-git.yml on changed files",
  [
    "dot agent lint",
    "dot agent lint --json",
    "dot agent lint src/one.ts src/two.ts --json",
    "dot agent lint --all --only Typecheck --json",
  ],
  {
    description:
      "Collect files changed in the working tree against HEAD, plus untracked files that are not ignored, and run the configured agent_lint commands in parallel from the repository root under dot run --timeout, reporting results in config order. Deleted files and submodule changes are left out. Paths narrow the changed files. --all uses every tracked and untracked file that is not ignored instead, so commands run without changes. --only runs just the named commands and reports only those. A run argument of exactly {files} expands to the changed files matching the command's include globs; commands without it run as they are, but only when a changed file matches. Each result is passed, failed, timed-out or skipped, with the last lines of output for failures. Exits non-zero when any command fails or times out. Repositories without agent_lint print a notice and exit zero.",
  },
);

const agentToolsCommand = describe(
  Command.make(
    "tools",
    { json: bool("json", "Print the tool manifest as JSON") },
    agentTools,
  ),
  "List the dot commands exposed to agents as Code Mode tools",
  ["dot agent tools", "dot agent tools --json"],
  {
    description:
      "List the dot commands that the OpenCode cli-tools plugin exposes as typed Code Mode tools under tools.dot.*. The list is opt-in and kept in dot/src/commands/AgentTools.ts; each entry's input schema is generated from the command's arguments and flags. --json prints the manifest the plugin reads: tool name, command path, summary, read or write access, pinned state, timeout, whether the command has --json, the input JSON Schema, and how each input maps back to an argument or flag. Write tools ask for permission through dot.write.",
  },
);

const agentScreenCommand = describe(
  Command.make("screen").pipe(
    Command.withSubcommands([
      describe(
        Command.make("on", {}, () => agentScreenOn),
        "Add the agent screen that holds new browse windows off-screen",
        ["dot agent screen on"],
        {
          description:
            "Adds the AGENT headless output that holds new browse windows until a session claims a desk, and switches the agent screen view to the corner overlay, whatever view was left from before.",
        },
      ),
      describe(
        Command.make(
          "claim",
          {
            session: text(
              "session",
              "Who the desk is for (default: $OPENCODE_SESSION_ID)",
            ),
          },
          (input) => agentScreenClaim(optional(input.session)),
        ),
        "Give a session a desk of its own and move its new browse window there",
        ["dot agent screen claim", "dot agent screen claim --session ses_123"],
        {
          description:
            "Run straight after opening the session's first browse tab. The newest window waiting on AGENT moves to the session's desk, a headless output of its own (AGENT-1 to AGENT-6), which is added if needed. A session claiming again moves its next window to the same desk. browse puts every session's tabs in one window, so while another session's window is on a desk, a later session's tabs open there too: claim then says which desk they share and succeeds without moving anything. Who holds each desk is kept in $XDG_RUNTIME_DIR/dot-agent-desks.json.",
        },
      ),
      describe(
        Command.make(
          "release",
          {
            session: text(
              "session",
              "Whose desk to free (default: $OPENCODE_SESSION_ID)",
            ),
          },
          (input) => agentScreenRelease(optional(input.session)),
        ),
        "Free a session's desk and remove its output, once its tabs are closed",
        ["dot agent screen release"],
      ),
      describe(
        Command.make(
          "flag",
          {
            session: text(
              "session",
              "Whose desk needs you (default: $OPENCODE_SESSION_ID)",
            ),
            message: text("message", "What to do there, for the notification"),
          },
          (input) =>
            agentScreenFlag(optional(input.session), optional(input.message)),
        ),
        "Say a session needs you on its desk, such as for a sign-in",
        [
          'dot agent screen flag --message "Sign in to GitHub"',
          "dot agent screen flag --session ses_123",
        ],
        {
          description:
            "Flags the session's desk (AGENT when it has none): its view grows to twice its size, stops dodging the pointer and takes an accent border, and a notification says what to do. A hidden agent view comes back to show it. Taking the desk over, dot agent screen unflag or the desk emptying clears it, and dot agent screen take with no screen goes to a flagged desk first.",
        },
      ),
      describe(
        Command.make(
          "unflag",
          {
            session: text(
              "session",
              "Whose desk to clear (default: $OPENCODE_SESSION_ID)",
            ),
          },
          (input) => agentScreenUnflag(optional(input.session)),
        ),
        "Clear a session's flag once you're no longer needed there",
        ["dot agent screen unflag"],
      ),
      describe(
        Command.make("off", {}, () => agentScreenOff),
        "Remove the agent screen and its desks, once nothing is left on them",
        ["dot agent screen off"],
      ),
      describe(
        Command.make("status", {}, () => agentScreenStatus),
        "Say which agent screens are on, who holds each desk and what's on it",
        ["dot agent screen status"],
      ),
      describe(
        Command.make(
          "view",
          {
            mode: Argument.Literals("mode", AGENT_SCREEN_VIEW_MODES).pipe(
              Argument.withDescription(
                "overlay, tile, fullscreen or hidden; without it, the next one",
              ),
              Argument.optional,
            ),
          },
          (input) => agentScreenView(optional(input.mode)),
        ),
        "Show the agent screens in the corner, tiled, full screen, or not at all",
        [
          "dot agent screen view",
          "dot agent screen view overlay",
          "dot agent screen view tile",
        ],
        {
          description:
            "overlay stacks a translucent view of each agent screen with windows in the corner of the focused monitor, labelled with its desk, and they move to the opposite place when the pointer reaches them (dot agent screen place sets where); it's how they show whenever they're on. Drawn by the timmo.agent-screen Omarchy shell plugin. tile opens a wl-mirror window per screen with windows, tiled like any other, as agent-screen-mirror-<output> user services; each closes once its screen empties. fullscreen fills the focused monitor with them side by side, until Escape or a click. Once every screen is empty, tile and fullscreen go back to overlay. hidden shows nothing until the screens are next turned on. Without a mode it steps overlay, tile, fullscreen, hidden; Super + Shift + S runs that. When they're off it says so in a notification.",
        },
      ),
      describe(
        Command.make(
          "place",
          {
            place: Argument.Literals("place", PLACES).pipe(
              Argument.withDescription(
                "A corner (top-left, top-right, bottom-left, bottom-right) or the middle of an edge (top, bottom, left, right)",
              ),
            ),
          },
          (input) => agentScreenPlace(input.place),
        ),
        "Move the agent screens' corner views to another place on the monitor",
        ["dot agent screen place bottom-right", "dot agent screen place top"],
        {
          description:
            "The views sit there, stacked, and move to the opposite place while the pointer is over them. When the media screen's view shares a place with them, they stack together. The shell keeps the place across restarts.",
        },
      ),
      describe(
        Command.make(
          "size",
          {
            size: Argument.String("size").pipe(
              Argument.withDescription(
                "smaller, larger, or a percentage of the monitor's width from 10 to 100, such as 24",
              ),
            ),
          },
          (input) => agentScreenSize(input.size),
        ),
        "Make the agent screens' corner views bigger or smaller",
        ["dot agent screen size smaller", "dot agent screen size 25"],
        {
          description:
            "Each view is that share of the monitor's width, 30% at first; smaller and larger step through round sizes, every 2% from 10% to 30%, every 5% up to 60% and every 10% after, from a size between them to the nearest. A stack that would run off the monitor shrinks to fit. The shell keeps the size across restarts.",
        },
      ),
      describe(
        Command.make(
          "opacity",
          {
            opacity: Argument.String("opacity").pipe(
              Argument.withDescription(
                "less, more, or a percentage from 20 (mostly see-through) to 100 (solid), such as 70",
              ),
            ),
          },
          (input) => agentScreenOpacity(input.opacity),
        ),
        "Make the agent screens' corner views more or less see-through",
        ["dot agent screen opacity less", "dot agent screen opacity 60"],
        {
          description:
            "Sets how solid the corner views are, 70% at first; less and more step it by 10. Tile, full screen, takeover and a flagged view are always solid. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "padding",
          {
            padding: Argument.String("padding").pipe(
              Argument.withDescription(
                "less, more, or a number of pixels from 0 to 200, such as 24",
              ),
            ),
          },
          (input) => agentScreenPadding(input.padding),
        ),
        "Move the agent screens' corner views further from or nearer the monitor's edges",
        ["dot agent screen padding more", "dot agent screen padding 48"],
        {
          description:
            "Sets the gap between the corner views and the monitor's edges, 24px at first, scaled with the shell's spacing; less and more step through 0, 4, 6 and 8, then by 8. It counts from the bar, which they always keep clear of. When the media screen's view shares their place, the stack takes the larger of the two paddings. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "border",
          {
            border: Argument.String("border").pipe(
              Argument.withDescription(
                "none, default (the theme's width), less, more, or a number of pixels from 0 to 12, such as 2",
              ),
            ),
          },
          (input) => agentScreenBorder(input.border),
        ),
        "Change the border around the agent screens' views, or take it away",
        ["dot agent screen border none", "dot agent screen border 2"],
        {
          description:
            "Sets the border's width on every agent screen view, corner, full screen and takeover alike, following the theme's border width until set; less and more step it by 1, and default goes back to the theme's. A flagged view still shows its accent border, so it can be seen. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "label",
          {
            state: Argument.Literals("state", LABEL_STATES).pipe(
              Argument.withDescription("on, off, or toggle"),
            ),
          },
          (input) => agentScreenLabel(input.state),
        ),
        "Show or hide the desk and session label along the bottom of the agent screens' views",
        ["dot agent screen label off", "dot agent screen label toggle"],
        {
          description:
            "On at first. Applies to every agent screen view, corner, full screen and takeover alike. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "take",
          {
            screen: Argument.String("screen").pipe(
              Argument.withDescription(
                "The screen to take over, such as AGENT-1 or OVERLAY (the media screen); without it, the first with windows, or the next while taken over",
              ),
              Argument.optional,
            ),
          },
          (input) => agentScreenTake(optional(input.screen)),
        ),
        "Take over an agent screen with your own pointer and keyboard",
        ["dot agent screen take", "dot agent screen take AGENT-1"],
        {
          description:
            "For when an agent hands something over, such as a sign-in or 2FA, or to use what's on the media screen (dot overlay). The pointer and keyboard move onto the screen and focus its newest window, which stays where it is, and the screen shows full screen on the monitor you were on, pointer included. The headless screens sit apart from the real monitors, so the pointer stays there until you give it back. Run again to step to the next screen with windows, the media screen first; after the last it gives it back. Super + Ctrl + S runs it. It also gives it back by itself a moment after the taken screen empties.",
        },
      ),
      describe(
        Command.make("give", {}, () => agentScreenGive),
        "Give a taken over agent screen back, and your pointer and view with it",
        ["dot agent screen give"],
        {
          description:
            "Puts the pointer, focus and agent screen view back where they were before dot agent screen take. The agent's window stays on its desk.",
        },
      ),
    ]),
  ),
  "Headless screens where agents' browser windows run without showing",
  [
    "dot agent screen on",
    "dot agent screen claim",
    "dot agent screen status",
    "dot agent screen view",
    "dot agent screen take",
    "dot agent screen release",
    "dot agent screen off",
  ],
  {
    description:
      "On adds a headless Hyprland output named AGENT. A window rule in hypr/monitors.lua sends every new browse window there without focus, since browse opens each one as about:blank; page popups that start blank go there too, unless a Chromium window on one of your own workspaces had focus, which sends the popup back there. Claim then moves a session's window to a desk of its own, AGENT-1 to AGENT-6, each a headless output with one workspace, so sessions stay apart and each can be watched. All are 2560x1440 at scale 1.6, far from the real monitors so the cursor can't reach them. Hyprland draws them like real monitors, so the browser keeps rendering, but nothing shows on a real screen. Status lists each screen, who holds it and what's on it. Each screen with windows shows as a translucent corner view on the focused monitor that moves to the other corner when the pointer reaches it; view switches them to tiled windows, full screen, or nothing (Super + Shift + S steps through them). Take moves your pointer and keyboard onto one, for a sign-in or anything else an agent hands over, without moving its window off the desk (Super + Ctrl + S takes it and gives it back). Release frees a session's desk once its tabs are closed, and off removes them all, but both refuse while windows are left, since Omarchy would move them onto a real monitor.",
  },
);

const agentBrowserFile = (description: string) =>
  Argument.String("file").pipe(Argument.withDescription(description));

const agentBrowserTab = text(
  "tab",
  "The browse tab to bring to the front first: its id from navigate or browse status",
);

const agentBrowserCommand = describe(
  Command.make("browser").pipe(
    Command.withSubcommands([
      describe(
        Command.make("on", {}, () => agentBrowserOn),
        "Start the virtual screen and Chromium on it, and wait for browse",
        ["dot agent browser on"],
      ),
      describe(
        Command.make("off", {}, () => agentBrowserOff),
        "Stop Chromium, the virtual screen and its bus",
        ["dot agent browser off"],
      ),
      describe(
        Command.make("status", {}, () => agentBrowserStatus),
        "Say which parts are running and whether browse is connected",
        ["dot agent browser status"],
      ),
      describe(
        Command.make(
          "shot",
          { file: agentBrowserFile("PNG file to write"), tab: agentBrowserTab },
          (input) => agentBrowserShot(input.file, optional(input.tab)),
        ),
        "Save a PNG of the whole virtual screen, browser window included",
        [
          "dot agent browser shot /tmp/opencode/task/screen.png",
          "dot agent browser shot --tab 1681122476 /tmp/opencode/task/screen.png",
        ],
      ),
      describe(
        Command.make(
          "record",
          {
            file: agentBrowserFile("MP4 file to write"),
            seconds: integer("seconds", "How long to record, up to 600", 10),
            tab: agentBrowserTab,
          },
          (input) =>
            agentBrowserRecord(input.file, input.seconds, optional(input.tab)),
        ),
        "Record the whole virtual screen as MP4 for a number of seconds",
        [
          "dot agent browser record /tmp/opencode/task/screen.mp4",
          "dot agent browser record --seconds 30 --tab 1681122476 /tmp/opencode/task/screen.mp4",
        ],
        {
          description:
            "KWin streams the screen through PipeWire and KDE's kpipewire encodes it at the screen's full 2560x1440. KWin only sends a frame when the screen changes, so ffmpeg then fills the recording out to a steady 30 fps and holds the last frame to the full length; a still screen gives a still video rather than a single frame. It fails when nothing was written.",
        },
      ),
    ]),
  ),
  "Station's virtual screen, where agents use browse with the TV off",
  [
    "dot agent browser on",
    "dot agent browser status",
    "dot agent browser shot /tmp/opencode/task/screen.png",
    "dot agent browser off",
  ],
  {
    description:
      "Station only. On starts a private D-Bus session, a headless KWin with one 2560x1440 virtual output at scale 1 on the wayland-agent socket, and Chromium on it with its own profile and the unpacked browse extension, each as a transient user unit (agent-browser-bus, agent-browser-kwin, agent-browser-chromium) bound to the one before, then waits for browse to connect. KWin gets its own bus so it can't clash with Plasma's KWin when the TV desktop starts. Browse's own screenshots and recordings capture a page; shot and record capture the whole screen. browse opens its tabs in the background and never focuses them, so give shot or record the agent's tab with --tab: it's brought to the front through Chromium's DevTools port (9223, localhost only) first. Off stops all three.",
  },
);

const agentCommand = describe(
  Command.make("agent").pipe(
    Command.withSubcommands([
      agentSyncCommand,
      agentLintCommand,
      agentOxlintCommand,
      agentBrowserCommand,
      agentScreenCommand,
      agentToolsCommand,
      isAgent,
    ]),
  ),
  "Agent harness tooling: instruction sync, linting, tools and detection",
);

const overlayCommand = describe(
  Command.make("overlay").pipe(
    Command.withSubcommands([
      describe(
        Command.make("on", {}, () => overlayOn),
        "Turn the media screen on, empty, and show it in its corner",
        ["dot overlay on"],
      ),
      describe(
        Command.make("toggle", {}, () => overlayToggle),
        "Show or hide the media screen, turning it on or off when empty",
        ["dot overlay toggle"],
        {
          description:
            "Super + Alt + O runs it. When the media screen is off it turns it on, empty; when nothing is on it, it turns it off; otherwise it hides it or shows it in its corner again.",
        },
      ),
      describe(
        Command.make(
          "view",
          {
            view: Argument.Literals("view", OVERLAY_VIEWS).pipe(
              Argument.withDescription(
                "corner, tile, fullscreen or hidden; without it, the next of corner, tile and fullscreen",
              ),
              Argument.optional,
            ),
          },
          (input) => overlayView(optional(input.view)),
        ),
        "Show the media screen in its corner, tiled, full screen, or not at all",
        ["dot overlay view", "dot overlay view fullscreen"],
        {
          description:
            "corner shows it at its place on the focused monitor, where it stays put and shows its controls when the pointer reaches it. tile opens a wl-mirror window of it, tiled like any other, as the dot-overlay-mirror user service. fullscreen fills the focused monitor with it until Escape. hidden shows nothing until Super + Alt + O. Super + Alt + V steps corner, tile, fullscreen. Drawn by the timmo.agent-screen Omarchy shell plugin.",
        },
      ),
      describe(
        Command.make(
          "place",
          {
            place: Argument.Literals("place", PLACES).pipe(
              Argument.withDescription(
                "A corner (top-left, top-right, bottom-left, bottom-right) or the middle of an edge (top, bottom, left, right)",
              ),
            ),
          },
          (input) => overlayPlace(input.place),
        ),
        "Move the media screen's view to another place on the monitor",
        ["dot overlay place bottom-left", "dot overlay place top"],
        {
          description:
            "When the agent screens' views share the place, they stack together. The shell keeps the place across restarts. The ring of arrows on the media screen's view moves it too.",
        },
      ),
      describe(
        Command.make(
          "size",
          {
            size: Argument.String("size").pipe(
              Argument.withDescription(
                "smaller, larger, or a percentage of the monitor's width from 10 to 100, such as 24",
              ),
            ),
          },
          (input) => overlaySize(input.size),
        ),
        "Make the media screen's corner view bigger or smaller",
        ["dot overlay size larger", "dot overlay size 25"],
        {
          description:
            "The view is that share of the monitor's width, 24% at first; smaller and larger step through round sizes, every 2% from 10% to 30%, every 5% up to 60% and every 10% after, from a size between them to the nearest, as its + and − do. The shell keeps the size across restarts.",
        },
      ),
      describe(
        Command.make(
          "opacity",
          {
            opacity: Argument.String("opacity").pipe(
              Argument.withDescription(
                "less, more, or a percentage from 20 (mostly see-through) to 100 (solid), such as 80",
              ),
            ),
          },
          (input) => overlayOpacity(input.opacity),
        ),
        "Make the media screen's corner view more or less see-through",
        ["dot overlay opacity less", "dot overlay opacity 100"],
        {
          description:
            "Sets how solid the corner view is, 80% at first; less and more step it by 10, as its ○ and ● do. Its controls stay solid, and tile and full screen are always solid. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "padding",
          {
            padding: Argument.String("padding").pipe(
              Argument.withDescription(
                "less, more, or a number of pixels from 0 to 200, such as 24",
              ),
            ),
          },
          (input) => overlayPadding(input.padding),
        ),
        "Move the media screen's corner view further from or nearer the monitor's edges",
        ["dot overlay padding less", "dot overlay padding 0"],
        {
          description:
            "Sets the gap between the corner view and the monitor's edges, 24px at first, scaled with the shell's spacing; less and more step through 0, 4, 6 and 8, then by 8. It counts from the bar, which it always keeps clear of. When the agent screens' views share its place, the stack takes the larger of the two paddings. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "border",
          {
            border: Argument.String("border").pipe(
              Argument.withDescription(
                "none, default (the theme's width), less, more, or a number of pixels from 0 to 12, such as 2",
              ),
            ),
          },
          (input) => overlayBorder(input.border),
        ),
        "Change the border around the media screen's view, or take it away",
        ["dot overlay border none", "dot overlay border 2"],
        {
          description:
            "Sets the border's width on the media screen's view, in its corner, full screen and taken over alike, following the theme's border width until set; less and more step it by 1, and default goes back to the theme's. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "label",
          {
            state: Argument.Literals("state", LABEL_STATES).pipe(
              Argument.withDescription("on, off, or toggle"),
            ),
          },
          (input) => overlayLabel(input.state),
        ),
        'Show or hide the "Media screen" label along the bottom of its view',
        ["dot overlay label on", "dot overlay label toggle"],
        {
          description:
            "Off at first. With it on, the controls at the bottom of the corner view sit above it. The shell keeps it across restarts.",
        },
      ),
      describe(
        Command.make(
          "aspect",
          {
            aspect: Argument.String("aspect").pipe(
              Argument.withDescription(
                "fit (the picture in front, edge to edge), default (16:9), or width:height, such as 4:3 or 1824:1440",
              ),
            ),
          },
          (input) => overlayAspect(input.aspect),
        ),
        "Change the media screen's shape to fit what's in front, or to a ratio you give",
        ["dot overlay aspect fit", "dot overlay aspect 4:3"],
        {
          description:
            "Changes the OVERLAY output's mode, kept 1440 high (3840 wide at most), so the window in front and every view of the media screen take that shape; the corner view keeps about the same area. fit takes a screenshot of the media screen and drops the black bars a player puts around its picture, keeping the player's own controls, such as Kestrel's bar along the bottom, so the picture fills the rest edge to edge at whatever shape that takes; it measures again after each change, up to three times, since the controls don't grow with the screen. When there are no bars it keeps the shape it has. The window keeps its shape while it's in front, the link, file or camera page it shows keeps it for next time, and default goes back to 16:9 and forgets it. Other windows come to the front at their own shape.",
        },
      ),
      describe(
        Command.make("move", {}, () => overlayMove),
        "Move the focused window onto the media screen, or back off it",
        ["dot overlay move"],
        {
          description:
            "Super + O runs it. A window moved there fills the media screen with no bar or gaps, and the media screen shows if it was hidden. While you've taken the media screen over (dot agent screen take), it moves the focused window back to the monitor you came from and gives the screen back.",
        },
      ),
      describe(
        Command.make(
          "close",
          {
            window: Argument.String("window").pipe(
              Argument.withDescription(
                "The address of one window to close, as dot overlay status lists it, or front for the one in front; without it, everything, and the media screen turns off",
              ),
              Argument.optional,
            ),
          },
          (input) => overlayClose(optional(input.window)),
        ),
        "Close what's on the media screen and turn it off, or close one window",
        [
          "dot overlay close",
          "dot overlay close front",
          "dot overlay close 0x55d0c0a1b2c0",
        ],
        {
          description:
            "With no window it closes everything on the media screen, then removes it; it stays on if anything refuses to close, since Omarchy would move it onto a real monitor. With a window it closes just that one and fills the screen with the newest left; the media screen view's close this window button runs it with front. The shell runs dot overlay close by itself once the last window on it closes.",
        },
      ),
      describe(
        Command.make(
          "send",
          {
            window: Argument.String("window").pipe(
              Argument.withDescription(
                "The address of the window to send, as dot overlay status lists it; without it, the one in front",
              ),
              Argument.optional,
            ),
          },
          (input) => overlaySend(optional(input.window)),
        ),
        "Send a window on the media screen to your desktop",
        ["dot overlay send", "dot overlay send 0x55d0c0a1b2c0"],
        {
          description:
            "Moves it onto the workspace showing on your focused monitor, or the one you took the media screen over from, as a normal window with focus, and fills the media screen with the newest window left. Unlike dot overlay move it needs no focus on the window. The media screen view's send to desktop button runs it.",
        },
      ),
      describe(
        Command.make(
          "reload",
          {
            window: Argument.String("window").pipe(
              Argument.withDescription(
                "The address of the window to reload; without it, the one in front",
              ),
              Argument.optional,
            ),
          },
          (input) => overlayReload(optional(input.window)),
        ),
        "Reload what's in front on the media screen",
        ["dot overlay reload"],
        {
          description:
            "Sends the window F5 through Hyprland, so a page such as a camera whose stream froze loads again. A browser ignores keys while it doesn't have focus, so the window has focus for a moment, then your focus and pointer go back where they were. Players such as mpv ignore it. The media screen view's reload button runs it.",
        },
      ),
      describe(
        Command.make("status", {}, () => overlayStatus),
        "Say whether the media screen is on, how it shows and what's on it",
        ["dot overlay status"],
      ),
      describe(
        Command.make(
          "open",
          {
            target: Argument.String("target").pipe(
              Argument.withDescription(
                "A link with its scheme, such as https://, or a file",
              ),
            ),
            maximised: bool(
              "maximised",
              "Keep the media screen's bar and gaps instead of filling it",
            ),
            by: text(
              "by",
              "Who opened it, as dot overlay status shows (default: $OPENCODE_SESSION_ID, or you)",
            ),
          },
          (input) =>
            overlayOpen(input.target, {
              maximised: input.maximised,
              by: optional(input.by),
            }),
        ),
        "Open a link or file on the media screen",
        [
          "dot overlay open https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          "dot overlay open ~/Videos/clip.mkv",
          "dot overlay open http://localhost:4321",
        ],
        {
          description:
            "YouTube and Twitch links, and video, audio and picture files, play in mpv, through yt-dlp for links. Anything else, such as a page, a local preview or an HTML file, opens as a web app window. It lands on the media screen without taking focus and fills it, and the media screen shows if it was hidden. Prints the window's address, for dot overlay close.",
        },
      ),
      describe(
        Command.make(
          "camera",
          {
            camera: Argument.String("camera").pipe(
              Argument.withDescription(
                "A Kestrel camera id, such as reolink-front-door/1",
              ),
            ),
            hide: Flag.String("hide").pipe(
              Flag.withDefault("layout,caption"),
              Flag.withDescription(
                'Parts of the camera page to leave out, as a comma list, "all" for just the video, or "" for none',
              ),
            ),
            by: text(
              "by",
              "Who opened it (default: $OPENCODE_SESSION_ID, or you)",
            ),
          },
          (input) =>
            overlayCamera(input.camera, {
              hide: input.hide,
              by: optional(input.by),
            }),
        ),
        "Show a Kestrel camera on the media screen",
        [
          "dot overlay camera reolink-front-door/1",
          "dot overlay camera bambu/camera --hide all",
        ],
        {
          description:
            "Opens Kestrel's camera page from $KESTREL_URL (default http://arch-station.local:7380) as a web app window filling the media screen. A camera already there comes to the front instead. Prints the window's address.",
        },
      ),
      describe(
        Command.make(
          "app",
          {
            maximised: bool(
              "maximised",
              "Keep the media screen's bar and gaps instead of filling it",
            ),
            by: text(
              "by",
              "Who opened it (default: $OPENCODE_SESSION_ID, or you)",
            ),
            command: Argument.String("command").pipe(
              Argument.withDescription("The app to run, after --"),
            ),
            args: Argument.String("args").pipe(
              Argument.variadic(),
              Argument.withDescription("Its arguments"),
            ),
          },
          (input) =>
            overlayApp([input.command, ...input.args], {
              maximised: input.maximised,
              by: optional(input.by),
            }),
        ),
        "Launch an app onto the media screen",
        ["dot overlay app -- btop", "dot overlay app --maximised -- obs"],
        {
          description:
            "Runs it with its window on the media screen, filling it, without taking focus. An app that's already running and opens its window from that process lands where it likes, so this waits 10 seconds and gives up. Prints the window's address.",
        },
      ),
      describe(
        Command.make("play-pause", {}, () => overlayPlayPause),
        "Play or pause what's in front on the media screen",
        ["dot overlay play-pause"],
        {
          description:
            "A player in front, such as mpv (with mpv-mpris), goes through playerctl. A web page in front goes through its browser's player when that's playing the page, and otherwise gets Space, as Twitch and YouTube take it, through a moment's focus that then goes back, since a browser's windows share one player that could be playing another tab. A Kestrel page always gets Space. The play button on the media screen's view runs it.",
        },
      ),
      describe(
        Command.make(
          "volume",
          {
            direction: Argument.Literals("direction", ["up", "down"]).pipe(
              Argument.withDescription("up or down, by 5%"),
            ),
          },
          (input) => overlayVolume(input.direction),
        ),
        "Turn what's in front on the media screen up or down",
        ["dot overlay volume up"],
        {
          description:
            "A player, such as mpv (with mpv-mpris), goes through playerctl. A Kestrel page in front gets Shift+Up or Shift+Down, its volume keys (Kestrel 0.7.53 and later), through a moment's focus that then goes back: louder also turns its sound on, and quieter while it's off leaves it off. The volume buttons on the media screen's view run it.",
        },
      ),
      describe(
        Command.make("mute", {}, () => overlayMute),
        "Mute or unmute what's in front on the media screen",
        ["dot overlay mute"],
        {
          description:
            "A web page in front gets M, as Twitch and YouTube take it, and a Kestrel page gets U, its sound key, through a moment's focus that then goes back. Players have no mute of their own, so muting one sets the volume to 0 and keeps the old one, and unmuting puts it back (full volume when it was muted some other way). The mute button on the media screen's view runs it.",
        },
      ),
      describe(
        Command.make("next", {}, () => overlayNext),
        "Bring the next window on the media screen to the front",
        ["dot overlay next"],
      ),
      describe(
        Command.make("previous", {}, () => overlayPrevious),
        "Bring the previous window on the media screen to the front",
        ["dot overlay previous"],
      ),
    ]),
  ),
  "The media screen: one off-screen screen for videos, cameras, files and apps, shown on your monitor",
  [
    "dot overlay toggle",
    "dot overlay open https://www.twitch.tv/somechannel",
    "dot overlay camera reolink-front-door/1",
    "dot overlay move",
    "dot overlay view",
    "dot overlay place top-right",
    "dot overlay status",
    "dot overlay close",
  ],
  {
    description:
      "On adds a headless Hyprland output named OVERLAY with one workspace, set up in hypr/monitors.lua beside the agent screens. The timmo.agent-screen Omarchy shell plugin shows it on the focused monitor at one of eight places, see-through at an opacity you set (dot overlay opacity), where it stays put and shows its controls when the pointer reaches it: a ring of arrows that moves it to any place, with step aside in the middle, which sends it to the opposite place until the pointer leaves the area it covered; + and − for its size; ● and ○ for its opacity; tile, full screen, take over, hide, settings (the Overlays panel) and close; previous and next window, mute, volume and play or pause; and, for the window in front, fit, reload, send to desktop and close. Every button says what it does in a tooltip. It keeps clear of the bar. Its bar icon, after the display icon, opens the Overlays panel (Ctrl + Alt + O), which does what the keys do for both kinds of screen. If the agent screens' views share its place, they stack. Take it over with dot agent screen take (Super + Ctrl + S) to use what's on it.",
  },
);

const floating = describe(
  Command.make(
    "webapp",
    {
      url: Argument.String("url").pipe(
        Argument.withDescription("Webapp URL to launch"),
        Argument.optional,
      ),
      monitor: text("monitor", "Target monitor"),
      workspace: text("workspace", "Target workspace"),
      width: integer("width", "Window width", 380),
      height: integer("height", "Window height", 500),
      rightMargin: integer("right-margin", "Right margin", 16),
      bottomMargin: integer("bottom-margin", "Bottom margin", 6),
      address: text("address", "Existing window address"),
    },
    (input) =>
      launchFloatingWebapp({
        ...input,
        url: optional(input.url),
        monitor: optional(input.monitor),
        workspace: optional(input.workspace),
        address: optional(input.address),
      }),
  ),
  "Launch one Omarchy webapp and place its new window in the target monitor's bottom-right corner, or reposition an existing window with --address. Width and height must be positive integers; margins must be non-negative.",
  [],
  {
    sections: [
      {
        title: "Exit codes",
        lines: [
          "0  Window placed and its address printed",
          "1  Launch detection, Hyprland query, or placement failed",
          "2  Invalid arguments",
        ],
      },
    ],
  },
);

const launchCommand = describe(
  Command.make("launch").pipe(
    Command.withSubcommands([
      describe(
        Command.make("floating").pipe(Command.withSubcommands([floating])),
        "Launch floating windows",
      ),
    ]),
  ),
  "Launch desktop apps",
);

const plannotatorCommand = describe(
  Command.make("plannotator").pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "inbox",
          {
            url: text(
              "url",
              "Base address the Inbox window opens instead of the Inbox's own loopback URL",
            ),
            thread: text("thread", "Open one thread by its id"),
          },
          (input) =>
            plannotatorInbox({
              url: optional(input.url),
              thread: optional(input.thread),
            }),
        ),
        "Open the Plannotator Inbox in its own window, starting it first when it is stopped",
        [
          "dot plannotator inbox",
          "dot plannotator inbox --thread thr_01",
          "dot plannotator inbox --url https://inbox.plannotator.localhost",
        ],
        {
          description:
            "Runs plannotator inbox --background, which starts a stopped Inbox detached and prints the running one's loopback URL, then opens that address as an Omarchy web app (omarchy-launch-webapp, a Chromium app window). A running window is raised instead of duplicated. --url opens another base address, such as an HTTPS front in front of the Inbox; without it, the window opens the Inbox's own loopback URL, which needs no login. The Inbox is still started first. --thread shows one thread (the Inbox's #thread= fragment); nothing outside Chromium can navigate an app window, so a new window opens at the thread and takes the running one's place (workspace, tiling slot and tags) before the old one closes. The timmo.plannotator-inbox bar plugin, dot workspace setup and the Plannotator Inbox desktop entry run this. Failures are also sent as a desktop notification.",
        },
      ),
    ]),
  ),
  "Plannotator tooling",
);

const herdrRepoOpenCommand = describe(
  Command.make(
    "open",
    {
      layout: Flag.Literals("layout", [
        "auto",
        "vertical",
        "horizontal",
        "tab",
      ]).pipe(
        Flag.withDescription(
          "Auto reuses an idle shell pane, otherwise splits right; vertical splits right, horizontal splits below, tab opens a new tab",
        ),
        Flag.optional,
      ),
      modifiers: Flag.Int("modifiers").pipe(
        Flag.withSchema(
          Schema.Int.check(
            Schema.isBetween({ minimum: 0, maximum: 0x7fffffff }),
          ),
        ),
        Flag.withDescription(
          "Qt keyboard modifier bitmask: Ctrl new tab, Alt split below, Shift split right, otherwise auto",
        ),
        Flag.optional,
      ),
      prompt: Flag.String("prompt").pipe(
        Flag.withDescription(
          "Initial prompt to send through Herdr after the agent is ready",
        ),
        Flag.optional,
      ),
      promptFile: text(
        "prompt-file",
        "Read the initial prompt from a file; use for multi-line or shell-sensitive briefs; cannot be combined with --prompt",
      ),
      agentKind: Flag.String("agent-kind").pipe(
        Flag.withDescription(
          "Expected Herdr agent kind for an explicit command",
        ),
        Flag.optional,
      ),
      agent: text(
        "agent",
        "Installed launcher from dot herdr agents, such as opencode2",
      ),
      model: text(
        "model",
        "OpenCode 2 model or unique name match, optionally with #variant; requires --agent opencode2",
      ),
      variant: text(
        "variant",
        "Model variant such as low; requires --model and cannot be combined with #variant",
      ),
      agentName: text(
        "agent-name",
        "Unique Herdr agent name, assigned before prompting",
      ),
      afterPrefix: Flag.String("after-prefix").pipe(
        Flag.withDescription(
          "Place a newly created workspace after the last workspace whose label starts with this prefix",
        ),
        Flag.optional,
      ),
      noFocus: bool(
        "no-focus",
        "Keep the current view focused without opening a terminal client",
      ),
      json: bool(
        "json",
        "Print resource IDs, creation flags, agent details and prompt status as JSON",
      ),
      label: Argument.String("label").pipe(
        Argument.withDescription("Herdr workspace label"),
      ),
      directory: Argument.Path("directory").pipe(
        Argument.withDescription("Repository working directory"),
      ),
      tabLabel: Argument.String("tab-label").pipe(
        Argument.withDescription(
          "Optional command tab label; defaults to the selected agent label or Shell",
        ),
        Argument.optional,
      ),
      command: Argument.String("command").pipe(
        Argument.withDescription("Optional command to run"),
        Argument.optional,
      ),
    },
    ({
      command,
      prompt,
      promptFile,
      agentKind,
      agent,
      model,
      variant,
      agentName,
      tabLabel,
      layout,
      modifiers,
      afterPrefix,
      ...input
    }) =>
      herdrRepoOpen({
        ...input,
        layout: optional(layout),
        modifiers: optional(modifiers),
        afterPrefix: optional(afterPrefix),
        command: optional(command),
        prompt: optional(prompt),
        promptFile: optional(promptFile),
        agentKind: optional(agentKind),
        agent: optional(agent),
        model: optional(model),
        variant: optional(variant),
        agentName: optional(agentName),
        tabLabel: optional(tabLabel),
      }),
  ),
  "Open or focus a repository workspace in the shared Herdr session, attaching a tiled terminal when needed. Commands reuse an idle shell pane by default, checking the focused pane, other panes in its tab, then other tabs before splitting right. --layout vertical always splits right, horizontal splits below, and tab always opens a new tab. --modifiers selects the same behaviour from Qt click/Enter modifiers, with Ctrl taking priority over Alt, then Shift. Placement flags are mutually exclusive. Use --agent to resolve the launcher, label and kind from dot herdr agents; it cannot be combined with a command or --agent-kind. With --agent opencode2, --model creates an OpenCode session on a uniquely matched model before launching the full TUI and sending any prompt. Agent launches wait for readiness and verify the selected kind before naming or prompting. --prompt-file reads the prompt from a file before anything is launched and cannot be combined with --prompt. --no-focus leaves the current view alone. --after-prefix places a newly created workspace after the last workspace whose label starts with the prefix, keeping related workspaces together. Without it, a new workspace whose label starts with a [tag] joins that tag's group, and one whose label extends an existing one by a whole word (Dotfiles Private after Dotfiles) joins that group. A herdr_after label in dot-git.yml takes priority: the workspace opens straight after the nearest open workspace in its herdr_after chain, or straight before the first open workspace that chains back to it. A linked Git worktree of a checkout opens through Herdr's worktree open instead, grouped under its repository with Herdr's label, and reuses its workspace when already open. --json reports resource IDs, creation flags, agent details, model and whether the prompt was sent. Without a command or --agent, focus the workspace; an empty command opens a shell using the selected layout.",
  [],
  {
    sections: [
      {
        title: "Exit codes",
        lines: [
          "0  Repository workspace focused or opened",
          "1  Herdr operation failed",
          "2  Invalid arguments",
        ],
      },
    ],
  },
);

const herdrModelCommand = describe(
  Command.make(
    "model",
    {
      target: Argument.String("target").pipe(
        Argument.withDescription("Herdr agent name or pane ID"),
      ),
      model: Argument.String("model").pipe(
        Argument.withDescription(
          "OpenCode 2 model or unique name match, optionally with #variant",
        ),
      ),
      variant: text(
        "variant",
        "Model variant such as low; cannot be combined with #variant",
      ),
      json: bool("json", "Print the session ID and selected model as JSON"),
    },
    ({ variant, ...input }) =>
      herdrModel({ ...input, variant: optional(variant) }),
  ),
  "Switch the model and variant of an existing Herdr OpenCode 2 agent. Validates the model with opencode2 models and any #variant or --variant against the project's model catalogue before updating the session through the API. Omitting the variant selects the model's default settings. Does not send a prompt or interrupt a request already in progress.",
);

const herdrPaneMoveCommand = describe(
  Command.make(
    "move",
    {
      pane: Argument.String("pane").pipe(
        Argument.withDescription(
          "Pane ID or agent name to move (default: the focused pane)",
        ),
        Argument.optional,
      ),
      to: text(
        "to",
        "Destination tab ID, tab number in the pane's workspace, tab label, or new",
      ),
      workspace: text(
        "workspace",
        "Workspace ID or label for --to new (default: the pane's workspace)",
      ),
      target: text(
        "target",
        "Pane ID or agent name in the destination tab to split beside",
      ),
      split: Flag.Literals("split", ["auto", "right", "down"]).pipe(
        Flag.withDescription(
          "Split direction; auto picks right for wide panes and down for tall ones",
        ),
        Flag.optional,
      ),
      noFocus: bool("no-focus", "Leave focus where it is"),
      json: bool("json", "Print the moved pane, tab and split as JSON"),
    },
    ({ pane, to, workspace, target, split, ...input }) =>
      herdrPaneMove({
        ...input,
        pane: optional(pane),
        to: optional(to),
        workspace: optional(workspace),
        target: optional(target),
        split: optional(split),
      }),
  ),
  "Move a pane into another tab, beside a chosen pane",
  [
    "dot herdr pane move",
    "dot herdr pane move reviewer --to 2 --split auto",
    "dot herdr pane move --to new",
    "dot herdr pane move --to new --workspace Dotfiles",
  ],
  {
    description:
      "Moves the focused pane, or a pane ID or live agent name, into another tab or out into a new tab. On a terminal, anything the flags leave open is asked for: which pane when its tab has several, the destination (filterable across every workspace, current workspace first: each workspace's tabs with their panes and agents, then a new tab there), which pane to split beside when the destination has several, and the split direction, offering first the one that suits that pane's shape. Without a terminal, or with --json, the focused panes are used, --split defaults to auto and --to is required. --to new opens a new tab in the pane's workspace, or in --workspace. Esc, Ctrl+C or Ctrl+D cancels. Moving into another workspace gives the pane a new ID, which the output reports; agent names follow the pane.",
  },
);

const herdrStartCommand = describe(
  Command.make("start", {}, () => herdrStart),
  "Start the herdr-core (hc) server",
);

const herdrRestartCommand = describe(
  Command.make(
    "restart",
    { check: bool("check", "Report hc server status without restarting") },
    (options) => herdrServerAction("restart", options),
  ),
  "Restart the herdr-core (hc) server, or check its status with --check.",
  ["dot herdr restart --check", "dot herdr restart"],
);

const herdrStopCommand = describe(
  Command.make(
    "stop",
    { check: bool("check", "Report hc server status without stopping") },
    (options) => herdrServerAction("stop", options),
  ),
  "Stop the herdr-core (hc) server, or check its status with --check.",
  ["dot herdr stop --check", "dot herdr stop"],
);

const herdr = describe(
  Command.make("herdr").pipe(
    Command.withSubcommands([
      herdrStartCommand,
      herdrStopCommand,
      herdrRestartCommand,
      describe(
        Command.make("repo").pipe(
          Command.withSubcommands([herdrRepoOpenCommand]),
        ),
        "Open repository workspaces",
      ),
      herdrModelCommand,
      describe(
        Command.make("pane").pipe(
          Command.withSubcommands([herdrPaneMoveCommand]),
        ),
        "Move panes between tabs",
      ),
      describe(
        Command.make(
          "context",
          {
            json: bool("json", "Emit attached-session context as JSON"),
            watch: bool(
              "watch",
              "Watch context changes as newline-delimited JSON",
            ),
            session: text(
              "session",
              "Select a Herdr session (use default for the default socket)",
            ),
          },
          ({ json, session, watch }) =>
            herdrContext({ json, session: optional(session), watch }),
        ),
        "Show context for a locally attached Herdr terminal",
        [
          "dot herdr context",
          "dot herdr context --json",
          "dot herdr context --watch --json",
          "dot herdr context --session default",
        ],
        {
          description:
            "Shows the selected space, tab, terminal, directory and Git repository from the open `herdr-app` window and `hc`. Desktop window focus is not required. JSON uses attached: false and null context fields when `herdr-app` is not open. --watch emits changed context as newline-delimited JSON, following `hc events` with a 5-second fallback. Send refresh followed by a newline on stdin to collect and emit context even when unchanged.",
        },
      ),
      describe(
        Command.make("agents", {}, () =>
          installedHerdrAgents.pipe(
            Effect.tap((agents) =>
              Effect.sync(() => console.log(JSON.stringify(agents))),
            ),
          ),
        ),
        "List installed agent targets shared by repository and release pickers",
      ),
    ]),
  ),
  "Manage the shared Herdr server and repository workspaces",
);

const homeAssistantBackground = bool(
  "background",
  "Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds",
);

const homeAssistantCoreCommand = describe(
  Command.make("core").pipe(
    Command.withAlias("c"),
    Command.withSubcommands([
      describe(
        Command.make(
          "dev",
          {
            latest: bool(
              "latest",
              "Rebase dev onto upstream/dev and push it during setup. Under an agent, fast-forward dev to upstream/dev without pushing, or fail",
            ),
            fresh: bool(
              "fresh",
              "In a frontend worktree, throw its dev instance's config away and start again",
            ),
            onboarding: bool(
              "onboarding",
              "In a frontend worktree, leave its dev instance's onboarding for you to do",
            ),
            background: homeAssistantBackground,
          },
          coreDev,
        ),
        "Run Core serving the local frontend build",
        [
          "dot homeassistant core dev",
          "dot ha c dev --latest --background",
          "dot ha c dev --fresh",
        ],
        {
          description:
            "Runs setup, then starts the Core pitchfork daemon, which starts the frontend build it depends on. Stops the frontend serve daemon first after asking. Under an agent, it skips setup, Herdr and prompts, and only starts the daemon when nothing conflicts; --latest there fast-forwards Core's dev to upstream/dev and runs script/bootstrap, without pushing, and fails instead when Core has local changes, isn't on dev, has commits upstream/dev lacks or is already running from the old dev. In a linked frontend worktree, it starts a throwaway Core dev instance for that worktree instead, at https://dev.<worktree>.ha-frontend.localhost: Core from the Core checkout's virtual environment, serving the worktree's own watch build, with its config in <worktree>/.ha-dev/config copied from frontend.worktree.config, and onboarding done with the user dev and password dev. It runs in the background, and --latest is refused there.",
        },
      ),
      describe(
        Command.make(
          "setup",
          {
            latest: bool(
              "latest",
              "Rebase dev onto upstream/dev and push it after pulling",
            ),
          },
          coreSetup,
        ),
        "Update Core's dev branch and bootstrap its virtual environment",
        ["dot homeassistant core setup --latest"],
        {
          description:
            "On a clean tree, switches to dev, pulls it and fetches upstream/dev; --latest also rebases onto upstream/dev and pushes. Then creates the virtual environment if needed and runs script/bootstrap. Refuses to run under an agent.",
        },
      ),
    ]),
  ),
  "Run Home Assistant Core",
);

const homeAssistantSuiteCommand = (suite: FrontendSuite) =>
  describe(
    Command.make(suite, { background: homeAssistantBackground }, (options) =>
      frontendSuite(suite, options),
    ),
    `Run the frontend ${FRONTEND_SUITES[suite].title.toLowerCase()} dev server`,
    [`dot ha f ${suite} --background`],
  );

const homeAssistantFrontendCommand = describe(
  Command.make("frontend").pipe(
    Command.withAlias("f"),
    Command.withSubcommands([
      describe(
        Command.make(
          "dev",
          {
            background: homeAssistantBackground,
            attach: bool(
              "attach",
              "Follow an already running build instead of asking to restart it",
            ),
          },
          frontendDev,
        ),
        "Run the frontend watch build that Core serves",
        ["dot homeassistant frontend dev", "dot ha f dev --background"],
      ),
      describe(
        Command.make(
          "serve",
          {
            target: Argument.String("target").pipe(
              Argument.withDescription(
                "Serve target from homeassistant.yml, or a Core URL",
              ),
              Argument.optional,
            ),
            background: homeAssistantBackground,
          },
          ({ target, background }) =>
            frontendServe({ target: optional(target), background }),
        ),
        "Run the frontend dev server against another Core",
        [
          "dot ha f serve prod",
          "dot ha f serve https://core.example.com --background",
        ],
        {
          description:
            "Writes the Core URL for the serve daemon, starts the target's own daemon when it has one, then starts the serve daemon. Stops the frontend build daemon first after asking. In a linked frontend worktree, it starts that worktree's own serve daemon at https://serve.<worktree>.ha-frontend.localhost.",
        },
      ),
      describe(
        Command.make("build", {}, () => frontendBuild),
        "Run the frontend production build",
        ["dot ha f build"],
      ),
      homeAssistantSuiteCommand("gallery"),
      homeAssistantSuiteCommand("demo"),
      homeAssistantSuiteCommand("e2e"),
      describe(
        Command.make("test").pipe(
          Command.withSubcommands([
            describe(
              Command.make(
                "e2e",
                {
                  suite: Argument.Literals("suite", [
                    "app",
                    "demo",
                    "gallery",
                  ]).pipe(
                    Argument.withDescription("Suite to test (default: all)"),
                    Argument.optional,
                  ),
                },
                ({ suite }) => frontendTestE2e(optional(suite)),
              ),
              "Run the frontend e2e tests",
              ["dot ha f test e2e", "dot ha f test e2e app"],
            ),
          ]),
        ),
        "Run frontend tests",
      ),
    ]),
  ),
  "Run Home Assistant frontend builds and dev servers",
  [],
  {
    description:
      "Every command here takes the frontend's build lock, so each stops the frontend pitchfork daemons first after asking. Lint, format, type checks and unit tests don't take the lock; run them with pnpm directly.",
  },
);

const homeAssistantTargets = Argument.String("target").pipe(
  Argument.variadic(),
  Argument.withDescription(
    "core, build, serve, a serve target with a daemon, gallery, demo or e2e (default: all)",
  ),
);

const homeAssistantCommand = describe(
  Command.make("homeassistant").pipe(
    Command.withAlias("ha"),
    Command.withSubcommands([
      homeAssistantCoreCommand,
      homeAssistantFrontendCommand,
      describe(
        Command.make(
          "dev",
          { background: homeAssistantBackground },
          homeAssistantDev,
        ),
        "Run Core and the frontend build in their Herdr workspaces",
        ["dot ha dev", "dot ha dev --background"],
      ),
      describe(
        Command.make(
          "status",
          { targets: homeAssistantTargets },
          ({ targets }) => homeAssistantStatus(targets),
        ),
        "Show the Home Assistant dev servers",
        ["dot ha status", "dot ha status core serve"],
      ),
      describe(
        Command.make(
          "stop",
          {
            targets: Argument.String("target").pipe(
              Argument.variadic(),
              Argument.withDescription(
                "core, build, serve, a serve target with a daemon, gallery, demo, e2e, or all",
              ),
            ),
          },
          ({ targets }) => homeAssistantStop(targets),
        ),
        "Stop Home Assistant dev servers",
        ["dot ha stop", "dot ha stop gallery", "dot ha stop all"],
        {
          description:
            "With no targets, or all, stops every server the checkout owns. Under an agent, the targets must be named, or all given, so a bare stop can't take down every server.",
        },
      ),
      describe(
        Command.make(
          "logs",
          {
            target: Argument.String("target").pipe(
              Argument.withDescription(
                "core, build, serve, a serve target with a daemon, gallery, demo or e2e",
              ),
            ),
            follow: bool("follow", "Follow the logs"),
            lines: integer("lines", "Recent lines to print", 100),
          },
          ({ target, ...options }) => homeAssistantLogs(target, options),
        ),
        "Print or follow a Home Assistant dev server's logs",
        ["dot ha logs core", "dot ha logs serve --follow"],
      ),
    ]),
  ),
  "Run Home Assistant Core and frontend dev servers",
  ["dot ha c dev", "dot ha f serve prod", "dot ha status"],
  {
    description:
      "Runs the pitchfork daemons and frontend suites behind the Home Assistant dev setup, configured in $XDG_CONFIG_HOME/dot/homeassistant.yml. Interactive runs go through dot status run and, under Herdr, open in the repository's workspace. Under an agent, commands skip setup, Herdr and prompts: they reuse a running daemon and fail with a message instead of stopping a conflicting one. Commands act on the frontend checkout they run in: in a linked worktree, core, build and serve are that worktree's own daemons, under the pitchfork namespace ha-frontend-<worktree> from a generated, untracked pitchfork.local.toml, and stop with no targets only stops those. status with no targets also lists every worktree's daemons.",
  },
);

const reloadCommand = describe(
  Command.make(
    "reload",
    {
      parts: Argument.Literals("part", RELOAD_PARTS).pipe(
        Argument.variadic(),
        Argument.withDescription("Parts to reload (default: all but agents)"),
      ),
      noAutoOpen: bool(
        "no-auto-open",
        "Do not open auto-open live channels during the upnext recheck",
      ),
    },
    reload,
  ),
  "Reload the desktop shell and services, or selected parts",
  [
    "dot reload",
    "dot reload --no-auto-open",
    "dot reload shell",
    "dot reload shell updates",
    "dot reload agents",
  ],
  {
    description:
      "Reload parts of the desktop that can go stale after suspend or a change. With no parts, reloads everything except agents. agents reloads the OpenCode service's config and, through Herdr, types /reload-plugins into idle Claude Code sessions and /reload into idle Pi sessions; busy sessions are left alone, and dot update runs it after a full update. keyboard re-arms the keyboard backlight. upnext rechecks Up Next sources, restarting its service if the recheck fails; it runs alongside the other parts because the YouTube check takes several seconds. shell stops a dot workspace command stuck on a shell menu, which frees the workspace mutation lock, regenerates shell.json, restarts the Omarchy shell and refreshes shell modules. updates refreshes available updates. doctor starts the dot doctor check.",
  },
);

const relayout = describe(
  Command.make(
    "relayout",
    { edit: bool("edit", "Capture or overwrite a preset") },
    workspaceRelayout,
  ),
  "Apply or capture a Hyprland workspace layout",
);

const setupWorkspace = describe(
  Command.make(
    "setup",
    {
      sleep: Flag.Finite("sleep").pipe(
        Flag.withDefault(0),
        Flag.withDescription("Wait before running setup logic"),
      ),
      mode: Flag.Literals("mode", ["work", "normal"]).pipe(
        Flag.optional,
        Flag.withDescription(
          "Use the work or normal layout instead of detecting work time",
        ),
      ),
    },
    ({ mode, sleep }) =>
      workspaceSetup({
        startupDelay: sleep,
        mode: optional(mode),
      }),
  ),
  "Launch or reuse desktop apps and rebuild the workspace layout",
  [
    "dot workspace setup",
    "dot workspace setup --mode=work",
    "dot workspace setup --mode=normal",
  ],
);

const workspaceCommand = describe(
  Command.make("workspace").pipe(
    Command.withSubcommands([setupWorkspace, relayout]),
  ),
  "Set up and lay out desktop workspaces",
);

function showHelp(names: readonly string[]): Effect.Effect<void> {
  return Effect.gen(function* () {
    const resolved = resolveCliCommand(names);
    const formatter = yield* CliOutput.Formatter;

    const help =
      resolved.path.length === names.length
        ? commandHelp(resolved.command, ["dot", ...resolved.path])
        : commandHelp(helpCommand, ["dot", "help"]);

    process.stdout.write(`${formatter.formatHelpDoc(help)}\n`);
  });
}

const helpCommand = describe(
  Command.make(
    "help",
    {
      command: Argument.String("command").pipe(
        Argument.variadic(),
        Argument.withDescription("Command path to show help for"),
      ),
    },
    ({ command }) => showHelp(command),
  ),
  "Show this help menu",
  ["dot help", "dot help git commit"],
);

/** Executable `dot` command tree and single source of CLI truth. */
export const dotCommand = describe(
  Command.make("dot").pipe(
    Command.withSubcommands([
      initCommand,
      installCommand,
      updateCommand,
      runCommandSpec,
      httpCommand,
      statusCommand,
      updatesCommand,
      daemonCommand,
      servicesCommand,
      backupCommand,
      fansCommand,
      hdrCommand,
      macropadCommand,
      gameCommand,
      appWrittenCommand,
      stationCommand,
      screenCommand,
      tunnelCommand,
      stowCommand,
      omarchyCommand,
      sessionCommand,
      ...simpleCommands,
      agentCommand,
      overlayCommand,
      setupCommand,
      secretsCommand,
      gitCommand,
      linkCommand,
      describe(
        Command.make("mcp", {}, () => mcpServe).pipe(
          Command.withSubcommands([
            describe(
              Command.make("sync", {}, () =>
                Effect.promise(() => import("../mcp/commands/McpSync.js")).pipe(
                  Effect.flatMap((module) => module.mcpSync),
                ),
              ),
              "Regenerate MCP configs for all harnesses from the spec",
              ["dot mcp sync"],
              {
                description:
                  "Regenerate each active harness's native MCP config from the private spec (mcp.yml). Repository opencode_mcp maps in dot-git.yml turn named servers on (true) or off (false) for that checkout using generated, Git-ignored .opencode/opencode.jsonc files; unlisted servers keep their mcp.yml default. Repository opencode_skills maps allow (true) or deny (false) named skills in the same file, so skills denied globally can be listed only where they are useful. Removing every override removes the generated config. Existing unowned or tracked configs are preserved and reported as conflicts. Global configs are written into the stowed private source tree; run dot stow after. Claude Code's user scope is updated through the claude CLI instead of a file. Some agent harnesses are documented stubs and are not written.",
              },
            ),
          ]),
        ),
        "Serve dot's agent tools over MCP, or manage agent MCP server configs",
        ["dot mcp", "dot mcp sync"],
        {
          description:
            "With no subcommand, serve the commands from dot agent tools as MCP tools on stdio. Read commands are read-only tools, commands that always ask in Code Mode are marked destructive, and job-only commands are left out. Each call runs the dot command and returns its exit code, output (parsed JSON for --json commands) and stderr.",
        },
      ),
      privateCommand,
      skillsCommand,
      completionsCommand,
      repoCommand,
      prCommand,
      launchCommand,
      plannotatorCommand,
      herdr,
      homeAssistantCommand,
      reloadCommand,
      workspaceCommand,
      helpCommand,
    ]),
  ),
  "Manage dotfiles and system configuration",
);

/** Canonical top-level command names derived from the executable tree. */
export const commandNames = dotCommand.subcommands.flatMap((group) =>
  group.commands.map((command) => command.name),
);

/** Command reached by walking command-line words through the `dot` tree. */
export interface ResolvedCliCommand {
  /** Deepest command matched; the root `dot` command when none matched. */
  readonly command: Command.Command.Any;
  /** Canonical names from the root to the matched command, excluding `dot`. */
  readonly path: readonly string[];
  /** First positional word left after the match, such as an unknown command. */
  readonly rest?: string;
}

function subcommand(
  command: Command.Command.Any,
  name: string,
): Command.Command.Any | undefined {
  return command.subcommands
    .flatMap((group) => group.commands)
    .find((child) => child.name === name || child.alias === name);
}

function valueFlags(command: Command.Command.Any): ReadonlySet<string> {
  return new Set(
    commandHelp(command, [])
      .flags.filter((flag) => flag.type !== "boolean")
      .flatMap((flag) => [flag.name, ...flag.aliases])
      .map((name) => name.replace(/^-+/, "")),
  );
}

/**
 * Resolve command-line words to the deepest matching command, skipping flags
 * and the values of flags that take one. Stops at `--` or the first word that
 * is not a subcommand, which is returned as `rest`.
 */
export function resolveCliCommand(args: readonly string[]): ResolvedCliCommand {
  let command: Command.Command.Any = dotCommand;
  const path: string[] = [];

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];

    if (arg === "--") break;

    if (arg.startsWith("-")) {
      if (!arg.includes("=") && valueFlags(command).has(arg.replace(/^-+/, "")))
        index++;

      continue;
    }

    const child = subcommand(command, arg);

    if (!child) return { command, path, rest: arg };
    command = child;
    path.push(child.name);
  }

  return { command, path };
}

/** Runtime structural view exposed by Effect commands for generated consumers. */
export interface InspectableCommand extends Command.Command.Any {
  /** Build structured help for a command path. */
  readonly buildHelpDoc: (path: ReadonlyArray<string>) => HelpDoc.HelpDoc;
  /** Parsed command parameter configuration. */
  readonly config: {
    readonly flags: ReadonlyArray<Param.AnyFlag>;
    readonly arguments: ReadonlyArray<Param.AnyArgument>;
  };
}

function isInspectableCommand(
  command: Command.Command.Any,
): command is InspectableCommand {
  return (
    "buildHelpDoc" in command &&
    command.buildHelpDoc instanceof Function &&
    "config" in command &&
    command.config instanceof Object &&
    "flags" in command.config &&
    Array.isArray(command.config.flags) &&
    "arguments" in command.config &&
    Array.isArray(command.config.arguments)
  );
}

/** Read Effect's structured help directly from the executable command tree. */
export function commandHelp(
  command: Command.Command.Any,
  path: ReadonlyArray<string>,
): HelpDoc.HelpDoc {
  if (!isInspectableCommand(command))
    throw new Error("Unsupported Effect command");
  const help = command.buildHelpDoc(path);

  return {
    ...help,
    globalFlags: [
      {
        name: "help",
        aliases: ["-h"],
        type: "boolean",
        description: Option.some("Show help information"),
        required: false,
      },
    ],
  };
}

/** Read the parsed parameter configuration from an Effect command. */
export function commandConfig(
  command: Command.Command.Any,
): InspectableCommand["config"] {
  if (!isInspectableCommand(command))
    throw new Error("Unsupported Effect command");

  return command.config;
}

/** Read optional generated-documentation extensions from a command annotation. */
export function commandDocs(command: Command.Command.Any): CliDocs | undefined {
  return Option.getOrUndefined(
    Context.getOption(command.annotations, CliDocsAnnotation),
  );
}

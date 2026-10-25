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
import { agentsSync } from "../commands/AgentsSync.js";
import { agentOxlint } from "../commands/AgentOxlint.js";
import { agentLint } from "../commands/AgentLint.js";
import { agentTools } from "../commands/AgentTools.js";
import { mcpServe } from "../mcp/commands/McpServe.js";
import { repoInduct } from "../commands/RepoInduct.js";
import { clean } from "../commands/Clean.js";
import { completions } from "../commands/Completions.js";
import { doctor } from "../commands/Doctor.js";
import {
  importRenovate,
  previewDependencies,
  serviceDependencies,
} from "../commands/Dependencies.js";
import { herdrModel, herdrRepoOpen } from "../commands/HerdrRepoOpen.js";
import { installedHerdrAgents } from "../commands/HerdrAgents.js";
import { herdrContext } from "../commands/HerdrContext.js";
import { herdrPaneMove } from "../commands/HerdrPaneMove.js";
import { herdrServerAction, herdrStart } from "../commands/HerdrServer.js";
import { init } from "../commands/Init.js";
import { install } from "../commands/Install.js";
import { isAgentCommand } from "../commands/IsAgent.js";
import { updatesRefresh, updatesStatus } from "../commands/Updates.js";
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
import { fansRun } from "../commands/Fans.js";
import { appWrittenPush } from "../commands/AppWritten.js";
import { tunnelRun } from "../commands/Tunnel.js";
import { prQueue } from "../commands/PrQueue.js";
import { prReviews } from "../commands/PrReviews.js";
import { secretsPush } from "../commands/SecretsPush.js";
import { setupHerdrMachines } from "../commands/SetupHerdrMachines.js";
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
import { branchUpdate } from "../commands/BranchUpdate.js";
import {
  update,
  updateCheck,
  updateRepositories,
  UP_GROUPS,
} from "../commands/Update.js";
import { RELOAD_PARTS, reload } from "../commands/Reload.js";
import { configureFirewallRules } from "../lib/firewallSetup.js";
import { diffBarJson, diffPanelJson, diffRaw } from "../git/commands/Diff.js";
import { gitCommitRaw } from "../git/commands/Commit.js";
import { addToShepherd } from "../git/shepherdHandoff.js";
import { gitLog, gitLogShow } from "../git/commands/Log.js";
import { pullRequestsQuery } from "../git/commands/PullRequests.js";
import { issuesQuery } from "../git/commands/Issues.js";
import {
  releasesAction,
  releasesPublish,
  releasesQuery,
} from "../git/commands/Releases.js";
import {
  notificationsBarJson,
  notificationsMarkRead,
} from "../git/commands/Notifications.js";
import { notificationsDismiss } from "../git/commands/NotificationDismiss.js";
import type { GitNotificationQueryOptions } from "../types.js";
import { resolve } from "path";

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
      force: bool("force", "Re-run init even if the machine looks initialised"),
      log: pathFlag(
        "log",
        "Init log path (default: ~/.local/state/dot/init.log)",
        "file",
      ),
    },
    (input) => init({ force: input.force, log: optional(input.log) }),
  ),
  "Run one-time first-use machine setup",
  ["dot init", "dot init --force"],
  {
    description:
      "Run the one-time first-use setup workflow for a fresh machine. Init prepares repos and stow links, checks the app's packages and tools, installs gh extensions, adds the managed Git config include, and trusts mise configs in tracked repos. The app owns the locale, login shell, firewall and services, so init leaves them alone. After init completes, run dot doctor. Before the bounded workflow starts, init updates or clones the optional private overlay according to DOT_ALLOW_PRIVATE. Use dot update for ongoing maintenance.",
  },
);

const installCommand = describe(
  Command.make("install", {}, () =>
    install.pipe(
      Effect.flatMap((actions) => logRunSummary("Summary", actions)),
    ),
  ),
  "Ensure prerequisites, backup/adopt dotfiles and install the pinned OpenCode release",
);

const branchUpdateCommand = describe(
  Command.make("branch", {}, () => Effect.asVoid(branchUpdate)),
  "Open an agent to rebase the distro branches when they are behind",
  ["dot up branch"],
  {
    description:
      "Runs only on the distro/ubuntu-server checkout. It fetches origin, creates or fast-forwards the permanent distro/cloud and distro/opencode-app worktrees at ~/.local/share/dot/dotfiles-cloud and ~/.local/share/dot/dotfiles-opencode-app, then checks whether distro/ubuntu-server is behind distro/arch-omarchy-quattro or either of those is behind distro/ubuntu-server, ignoring commits that only regenerate the distro diff page. When one is, it opens an OpenCode agent named branch-update in Herdr to follow the rebase steps in AGENTS.md, check and push. Nothing opens when all are up to date, a rebase is already in progress, the agent is already open, or dot runs under an agent. dot up runs it last; --no-branch skips it.",
  },
);

const updateCommand = describe(
  Command.make(
    "up",
    {
      repo: Flag.String("repo").pipe(
        Flag.atLeast(0),
        Flag.withDescription(
          "Fast-forward this repository when local work can be preserved, then run its post-update command; repeat for a batch. Changed dotfiles also rebuild and stow",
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
      check,
      checkAll,
      checkRepos,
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
            Option.isSome(startedAt)
          )
            return yield* new CliError.InvalidValue({
              option: "repo",
              value: repo.join(", "),
              kind: "flag",
              expected:
                "--repo with only --pull or --no-reload, without other update phase, check or internal flags",
            });

          return yield* updateRepositories(repo, !noReload, pull);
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

        return yield* up({ ...options, groups: group, yes, force });
      }),
  ).pipe(Command.withSubcommands([branchUpdateCommand])),
  "Check everything, pick what to update, then run it: dotfiles and gh extensions. Phase flags (--pull, --stow, --app) run only those dotfiles phases. Internal --no-self-update, --post-hook-repo, --started-at and --group flags carry a run across the self-update restart.",
  ["dot up", "dot up --check", "dot up --yes", "dot up --stow"],
  {
    description:
      "dot up checks everything it can update or install: the dotfiles and tracked repositories, the skills checkout and gh extensions. System packages and tools come from the OpenCode app, which updates them itself. It saves the result for the status cache, lists it, then asks which groups to run, all ticked. --yes runs every group with work. Without a terminal, it still checks first and stops when nothing is pending; with work, it reruns itself in a Herdr tab in the dotfiles workspace and prints the pane to follow, or fails when Herdr can't open one. Groups run in order, each numbered with a one-line description:\n\n1. Dotfiles: pulls the public dotfiles, rebuilds and relaunches dot, scans and pulls tracked repositories, moves the skills checkout to the latest skills main, syncs MCP config, stows, installs mise tools, refreshes agent runtimes, syncs agent instructions, reloads agents and starts the doctor check. Pulls are fast-forward-only and never stash or rebase.\n2. gh extensions: installs missing ones and upgrades the rest.\n\nIt then runs dot up branch unless --no-branch is given. It finishes with a summary of updated repositories, mise tools and every step.\n\n--check reports everything without changing anything. --check-repos reports only the dotfiles repositories, as the status check uses it. Phase flags (--pull, --stow, --app) run only those dotfiles phases, without the picker.\n\nUse --repo PATH (repeatable) to pull selected repositories, restore their pinned submodules and run configured post-update commands after HEAD changes. Changed public or private dotfiles also rebuild, stow and sync agent instructions once per batch. Add --pull to only pull and run post-update commands. --no-reload skips the agent reload and doctor check.",
    sections: [
      {
        title: "Exit codes",
        lines: [
          "0   Update completed, or nothing to update",
          "1   Fatal workflow failure, or a group failed",
          "2   Update check could not finish",
          "10  Update check found work",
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

const dependenciesCommand = describe(
  Command.make(
    "deps",
    {
      repository: Argument.String("repository").pipe(Argument.withDefault("")),
      dryRun: bool(
        "dry-run",
        "Discover updates without running scripts, installing packages or publishing",
      ),
      all: bool(
        "all",
        "Bypass open-PR inventory and exclusion only; leave PRs untouched",
      ),
      target: Flag.String("target").pipe(
        Flag.withDefault(""),
        Flag.withDescription(
          "Remote target branch (default: repository default branch)",
        ),
      ),
      timeout: runDuration(
        "timeout",
        "Deadline per command/provider lookup (default: 30 seconds)",
      ).pipe(Flag.withDefault(30000)),
      concurrency: Flag.Int("concurrency").pipe(
        Flag.withDefault(4),
        Flag.filter(
          (value) => value >= 1 && value <= 16,
          () => "Concurrency must be between 1 and 16",
        ),
        Flag.withDescription(
          "Maximum concurrent groups, lookups, PR inspections or check commands, 1-16 (default: 4)",
        ),
      ),
    },
    (input) =>
      previewDependencies({
        ...input,
        directory: process.cwd(),
        ...(input.repository
          ? { repository: input.repository }
          : { repository: undefined }),
        ...(input.target ? { target: input.target } : { target: undefined }),
      }),
  ).pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "service",
          {
            config: Flag.String("config").pipe(
              Flag.withDefault(""),
              Flag.withDescription(
                "Service YAML config (default: $XDG_CONFIG_HOME/dot/dependency-service.yml)",
              ),
            ),
            dryRun: bool(
              "dry-run",
              "Validate local service configuration and trust without running updates or writing to Git",
            ),
            noCooldown: bool(
              "no-cooldown",
              "Run even if the shared interval is not due; an active claim still blocks the run",
            ),
          },
          serviceDependencies,
        ),
        "Run one cross-machine dependency service interval",
        [
          "dot deps service --dry-run",
          "dot deps service",
          "dot deps service --no-cooldown",
        ],
        {
          description:
            "Run configured repositories sequentially under one Git-backed service claim. Configuration supplies coordinationRepository, repositories, intervalMinutes and concurrency. Every repository requires host trust. Shared state prevents overlapping machine runs and records the next eligible interval. Repository/target claims also cover manual dot deps runs. Claims renew every 30 seconds and expire after two minutes; a lost claim interrupts work, and dependency publication atomically checks its target claim. State is stored on dedicated dot-deps-state branches. The user timer runs hourly at ten past, except between 01:00 and 07:00. Exit status 2 means completed with unsuccessful update groups (warning); 3 means the shared interval was skipped. --no-cooldown ignores the shared interval and each repository's interval but never an active claim; `dot services start dot-deps.timer` applies it to that one start automatically. Startup, policy and service failures exit 1. Local configuration validation with --dry-run performs no remote writes. Policy is read from published target commits, so repository policies must be pushed before enabling the service.",
        },
      ),
      describe(
        Command.make("import").pipe(
          Command.withSubcommands([
            describe(
              Command.make(
                "renovate",
                {
                  directory: Argument.String("directory").pipe(
                    Argument.withDefault("."),
                  ),
                  source: Flag.String("source").pipe(
                    Flag.withDefault("renovate.json"),
                    Flag.withDescription(
                      "Repository-relative Renovate JSON file (default: renovate.json)",
                    ),
                  ),
                  timeout: runDuration(
                    "timeout",
                    "Deadline per import pass (default: 5 minutes)",
                  ).pipe(Flag.withDefault(5 * 60 * 1000)),
                },
                importRenovate,
              ),
              "Import Renovate policy into dot-deps.yml with an editor schema",
              [
                "dot deps import renovate",
                "dot deps import renovate /path/to/repository",
              ],
              {
                description:
                  "Create dot-deps.yml and its editor schema from a repository's JSON Renovate config, migrating an existing dot-deps.json policy. The first import resolves presets with an isolated, pinned Renovate runtime. Later imports replace explicit override sections, including edits within them, while preserving the native base policy and local check mappings. Unsupported settings are recorded as publication blockers. Importing creates no commits or PRs. Ordinary previews use the saved native policy without running Renovate or refreshing presets.",
              },
            ),
          ]),
        ),
        "Import dependency policy from other tools",
      ),
    ]),
  ),
  "Validate and publish grouped native dependency updates",
  [
    "dot deps --dry-run",
    "dot deps owner/repository --dry-run",
    "dot deps --dry-run --all --target main",
  ],
  {
    description:
      "Read native policy and manifests from a pinned remote target, preserving the caller's checkout. Exclude whole groups covered by any open dependency PR, including failed, pending and draft PRs. --all bypasses only PR inventory and exclusion. --dry-run discovers updates without repository scripts, installs, checks or writes to Git. Bare dot deps starts groups by priority and prepares and validates them concurrently in isolated worktrees, bounded by --concurrency. Check commands share the same concurrency cap across groups; setup and shared Git operations are serialised. A command's optional skipFor exclusions apply only when every updated dependency matches; mixed or unknown groups retain checks. The first ready group takes the publication slot and publishes one checked commit without creating PRs or waiting for hosted CI. Host permissions are read from $XDG_CONFIG_HOME/dot/dependencies.yml (default ~/.config/dot/dependencies.yml), keyed by owner/repository with trusted and allowBypass booleans. Required hosted checks must have equivalent validation.checks mappings; protected direct pushes require explicit allowBypass permission and existing account rights. Workflow edits require a credential with workflow write access. Unsupported policy remains blocking. Git-backed claims serialise each repository/target across machines and service or manual runs. Publication atomically advances the ownership record and target; target movement rebuilds and revalidates, up to three attempts per group. Failed work and per-group logs remain under $XDG_STATE_HOME/dot/dependencies. Clean published worktrees are removed, including submodules. Setup/check mutations and commit-hook mutations prevent publication. Independent groups continue after failures, including groups sharing files; a partial run exits non-zero. A normal invocation authorises passing updates, regardless of Renovate automerge policy.",
  },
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
            quick: bool(
              "quick",
              "Keep the previous full check's time, so the background refresh stays on schedule",
            ),
          },
          (input) =>
            updatesRefresh(
              {
                ...input,
                cacheDir: optional(input.cacheDir),
              },
              input.quick,
            ),
        ),
        "Refresh the update status",
        ["dot updates refresh", "dot updates refresh --quick"],
      ),
    ]),
  ),
  "Check everything dot up updates, for status readers and OpenCode",
  ["dot updates status", "dot updates refresh"],
  {
    description:
      "Read cached status immediately and refresh it in the background after 15 minutes. Refresh checks the dotfiles and dot-managed repositories, the managed skills checkout against timmo001/skills main and missing gh extensions. It writes the cache atomically under a shared lock. status --json prints the cached status, its groups and the bar and footer output for other readers such as the OpenCode skill-updates plugin. Use --cache-dir and --timeout to override defaults.",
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
      ),
      describe(
        Command.make("export", {}, () => servicesExport),
        "Print the services as System Bridge's provider document",
        ["dot services export"],
        {
          description:
            "Prints JSON in System Bridge's services provider schema, version 1: updated (epoch milliseconds), busy (the items whose work is under way, each with item, label and since), items (each with id, label, kind, health, summary, busy, lastRun, lastSuccess, nextRun, progress, stats, notes, lists and actions, each action with id, label, confirm and disabled) and errors (each descriptor that didn't decode, with source and message). Health keeps dot's nine values. Run history, restart counts and log paths stay in dot services status --json. Checks the services each time it runs, as the server has no dot daemon.",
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
                },
                ({ url, expect, slow, certWarn, timeout }) =>
                  probeHttp(url, {
                    expect: expect.length > 0 ? expect : [200],
                    slow: Duration.millis(slow),
                    certWarn: Duration.millis(certWarn),
                    timeout: Duration.millis(timeout),
                  }),
              ),
              "Print a URL's status code, response time and certificate as a check status",
              [
                "dot services probe http https://photos.timmo.dev/api/server/ping",
                "dot services probe http --expect 302 https://bridge.timmo.dev",
              ],
              {
                description:
                  "Sends a HEAD request, or a GET when HEAD isn't allowed, without following redirects, so a site behind a sign-in can expect its redirect. For HTTPS it also reads the certificate's expiry from the TLS handshake. Failed when the URL can't be reached, answers with a status that isn't an --expect, or its certificate has expired; a warning when it's slower than --slow or the certificate expires within --cert-warn.",
              },
            ),
          ]),
        ),
        "Commands for services.d checks that print a check status",
      ),
      describe(
        Command.make("start", { unit: serviceUnit }, ({ unit }) =>
          servicesStart(unit),
        ),
        "Run a registered job now, or restart a long-running service",
        ["dot services start dot-deps.timer"],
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
                "dot services run logs dot-deps.timer",
                "dot services run logs skill-updates-agent.timer --count 5 | wl-copy",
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
        [
          "dot services investigate skill-updates-agent.timer --agent opencode2",
        ],
      ),
      describe(
        Command.make("notify", { unit: serviceUnit }, ({ unit }) =>
          servicesNotify(unit),
        ),
        "Notify when a registered job has failed (used by OnFailure=)",
        ["dot services notify dot-deps.service"],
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
  ["dot services status", "dot services logs dot-deps.timer"],
  {
    description:
      'Each job registers itself with a YAML descriptor in ~/.config/dot/services.d/, shipped by the stow package that owns the unit. A descriptor\'s id, the stable key System Bridge and Home Assistant use, defaults to its file name. Instead of a unit, a descriptor can name a check ({ run, every, timeout, environmentFile }, default every 5 minutes with a 30 second timeout): a command, given as arguments rather than a shell string, that prints a status as JSON, with environmentFile\'s KEY=value lines added to its environment. dot runs it whenever its last result, cached in ~/.local/state/dot/services/checks/, is older than every; a non-zero exit, a timeout or output that isn\'t a status is a failed run summarised by stderr, and the dot daemon notifies when a check turns failed. A timer can add busy: true, so it counts as busy while the job it starts runs. actions lists the commands dot services act may run for the item, each with id, label, run (arguments) and an optional confirm question for clients. Status files and check output can add busy, progress (0 to 1), stats ({ id, label, value, unit, kind }), notes, lists ({ id, label, items: [{ label, value }] }) and actions ({ id, disabled }), which can only disable an action the item lists. A timer\'s status file is read from its latest run, and its busy only counts while that run is active. dot services status --json adds the busy items at the top, and dot services export prints the lot for System Bridge. A descriptor names the unit and its monitoring policy: label, history, failAfter (consecutive failures before a job counts as failed), staleAfter (a duration such as "1 hour", counted from the latest of the last completed run, the last boot or resume, and one interval before the first calendar run due after those, so sleep, power off and gaps in the schedule are not missed runs), restartLimit ({ count, within }) for long-running services, counting only restarts that follow a failed run, notify, logs ({ dir, file }) for jobs that keep their own run logs, and repository (a GitHub owner/repo slug from dot-git.yml) naming the repository that logs and agents open in. A long-running service can add status ({ file }) pointing at a JSON file it writes with health ("ok", "warning", "degraded" or "failed"), summary and updated (epoch milliseconds); while systemd sees the service as healthy, a report from its current run replaces the health and summary. Without repository, the repository containing the unit\'s executable is used, falling back to the public dotfiles. Optional exitStatuses maps non-zero exit codes to "warning" or "skipped", for example { "2": "warning", "3": "skipped" }. Warnings break the failure streak and count as completed work for staleness; skipped invocations also break the failure streak, but don\'t count as completed work. dot services dismiss <unit> clears a failure streak by hand. These are monitor classifications; systemd still records non-zero exits. Run history comes from the user journal. A job can summarise each run by printing a line containing "[RESULT] " followed by a short outcome; the last such line per invocation becomes that run\'s summary in status, run logs, notifications and the timmo.services panel. Units with OnFailure=dot-service-failed@%n.service call dot services notify, which raises a desktop notification once failAfter is reached and refreshes the timmo.services panel. Timer services with ExecCondition=dot services schedule check run only at their calendar times, or within --grace of one, not as later catch-up runs after boot or resume; those runs show as skipped. dot services start always runs them.',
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
      "Reads ~/.config/dot/fans.yml: entity (a Home Assistant temperature sensor), device (a liquidctl --match string), channels (a list such as fan1 and fan2), ramp ({ from, to } in °C) and speed ({ min, max } in percent). Watches the entity through ha-bridge and ramps the channels linearly from speed.min at ramp.from to speed.max at ramp.to, in 5% steps. An unavailable or non-numeric reading, no reading within 30 seconds, or a stopped watcher sets speed.max until readings resume; the watcher restarts after 15 seconds. Health is written to $XDG_STATE_HOME/dot/fans/status.json for the status field of a dot services descriptor. Stopping hands the device back to motherboard control with liquidctl initialize.",
  },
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

const releaseActionFlags = {
  repo: Flag.String("repo").pipe(
    Flag.withDescription("Configured repository name or GitHub slug"),
  ),
  snapshot: Flag.String("snapshot").pipe(
    Flag.withDescription(
      "Exact displayed snapshot ID; stale selections are rejected",
    ),
  ),
  panelJson: bool("panel-json", "Return the updated complete JSON snapshot"),
};

const gitReleasesCommand = describe(
  Command.make(
    "releases",
    {
      repo: text("repo", "Select an enabled repository by name or GitHub slug"),
      scheduled: bool(
        "scheduled",
        "Check only in a due cron minute, once per minute",
      ),
      refresh: bool("refresh", "Fetch now, bypassing the schedule and cache"),
      notify: bool(
        "notify",
        "Send eligible desktop notifications with review actions",
      ),
      panelJson: bool(
        "panel-json",
        "Complete JSON review snapshots, including quiet changes and errors",
      ),
    },
    ({ repo, scheduled, refresh, notify, panelJson }) =>
      releasesQuery(
        { repo: optional(repo), scheduled, refresh, notify },
        panelJson,
      ),
  ).pipe(
    Command.withSubcommands([
      describe(
        Command.make(
          "review",
          {
            ...releaseActionFlags,
            findings: Flag.String("finding").pipe(
              Flag.atLeast(0),
              Flag.withDescription(
                "Finding ID, or overall for the current release-relevant comparison (default); repeatable to set several findings at once",
              ),
            ),
            impact: Flag.Literals("impact", [
              "none",
              "patch",
              "minor",
              "major",
              "auto",
            ]).pipe(
              Flag.withDescription(
                "Local release impact; auto clears the override",
              ),
            ),
          },
          ({ repo, snapshot, findings, impact, panelJson }) =>
            releasesAction(
              {
                repo,
                snapshot,
                targets: findings.length ? findings : ["overall"],
                impact,
              },
              panelJson,
            ),
        ),
        "Review exact local release evidence without publishing anything",
      ),
      describe(
        Command.make(
          "publish",
          {
            ...releaseActionFlags,
            interactive: bool(
              "interactive",
              "Explain, confirm and run the release in this terminal, with an optional log pager",
            ),
            panelJson: bool(
              "panel-json",
              "Stream JSON progress and the final plan or release result",
            ),
            confirm: text(
              "confirm",
              "Execute the exact plan ID returned by the preview",
            ),
            notesFile: text(
              "notes-file",
              "Markdown file with hand-written release notes, read at preview and again at confirmation",
            ),
            notesMode: Flag.Literals("notes-mode", ["prepend", "replace"]).pipe(
              Flag.optional,
              Flag.withDescription(
                "Put --notes-file before the generated notes (prepend, default) or use it alone (replace)",
              ),
            ),
          },
          ({
            repo,
            snapshot,
            confirm,
            panelJson,
            interactive,
            notesFile,
            notesMode,
          }) =>
            releasesPublish(
              {
                repo,
                snapshot,
                confirm: optional(confirm),
                notesFile: optional(notesFile),
                notesMode: optional(notesMode),
              },
              panelJson,
              interactive,
            ),
        ),
        "Preview version changes, validation, pushes and release notes. --interactive explains and confirms in the terminal; --confirm PLAN executes a reviewed plan with live progress. --notes-file supplies hand-written notes.",
        [],
        {
          description:
            "Requires an explicit private releases.publish recipe. The preview is read-only. Confirmation binds the reviewed snapshot, version files, commands and target. Preparation runs in an isolated worktree. Only agreed version changes, plus any releases.publish.generated_files the commands regenerate (such as a lockfile), are committed through dot git commit, then the version commit and tag are pushed atomically. GitHub release notes are generated from the previous stable release (or the full history for a first release), unless --notes-file supplies hand-written notes. The file must exist and not be empty; its text is shown in the preview and bound to the plan, so pass the same --notes-file on confirmation and an edited file needs a new preview. --notes-mode prepend (default) puts the file before the generated notes, editing the release straight after creation; replace uses only the file. Progress includes command output and a saved log. Release creation does not wait for GitHub publication jobs; follow the returned Actions URL. Failed preparation is retained for inspection. Refresh and preview again after resolving a failure.",
        },
      ),
    ]),
  ),
  "Compare enabled repositories with their latest published stable release, explain impact and retain local reviews.",
  [
    "dot git releases",
    "dot git releases --refresh --panel-json",
    "dot git releases --scheduled --notify --panel-json",
    "dot git releases --open --repo example/project",
    "dot git releases review --repo example/project --snapshot ID --finding FINDING --impact patch",
    "dot git releases review --repo example/project --snapshot ID --finding ONE --finding TWO --impact none",
    "dot git releases review --repo example/project --snapshot ID --impact auto",
    "dot git releases publish --repo example/project --snapshot ID --notes-file notes.md",
    "dot git releases publish --repo example/project --snapshot ID --notes-file notes.md --notes-mode replace --confirm PLAN",
  ],
  {
    description:
      "Read the last local snapshot, collecting one on first use. --refresh fetches immutable release and branch refs immediately; --scheduled follows each repository's local-time cron and records attempted minutes. Draft and prerelease releases are excluded. Before the first stable release, the comparison covers the full history with the same quiet rules, and the first version is 0.1.0 (1.0.0 for a major impact), today's CalVer or the upstream fork base. Failed checks retain previous evidence marked stale; with --refresh the output is still printed, then the command exits non-zero naming each repository that could not be refreshed. Quiet changes remain inspectable. Desktop notifications require --notify and honour configured minimum impact and cooldown. --open opens the release review, optionally selected by --repo, without fetching.\n\nLocal reviews require the displayed snapshot ID. Finding overrides follow exact evidence; an overall override follows the release-relevant comparison. Changed evidence invalidates its review. Use --impact auto to clear an override. Extra CI-only commits do not repeat delivery. Incomplete or stale evidence cannot be reviewed.",
    sections: [
      {
        title: "Policy",
        lines: [
          "Optional releases config selects oxlint-rules or system-bridge and a watched branch.",
          "Private overrides precede preset rules; the first match wins for each fact.",
          "Match paths with globs, change_types, exact dependencies, roles, submodules or explicit subjects regexes.",
          "Selectors are ANDed; values within each selector are ORed. Explicit path overrides match either rename endpoint.",
          "Preset rename impact is the highest affected old/new boundary; both endpoints must be quiet for a quiet rename.",
          "Subject selectors follow surviving source lines or individual structured values, excluding reverted intent.",
          "Each net fact is classified once; any attributed subject can match the first applicable ordered rule.",
          "Every override supplies impact (none/patch/minor/major) and a readable reason.",
          "Dependency versions never imply consumer minor or major changes.",
          "Notification enabled/minimum_impact/cooldown_minutes are stored for future explicit delivery.",
        ],
      },
    ],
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
        "After the push, hand the pull request to Upkeep's Shepherd",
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
      "Create a commit through dot's guarded gateway instead of raw git commit. The subject is validated as a single line with no trailing full stop and a length limit, then the staged set (or an explicit --path scope) is committed. It never runs git add -A.\n\nPass --amend to rewrite the previous commit instead of creating a new one; it keeps the existing message unless you pass --message. With --push, an amend force-pushes with --force-with-lease, never a plain force.\n\nUpkeep's Shepherd is opt in. With --push --shepherd on a branch other than the default, and with upkeep installed, the pull request gh finds for the branch, or else the branch until its pull request opens, is handed to Shepherd, with an export of the OpenCode session in $OPENCODE_SESSION_ID, that session's newest Plannotator Inbox thread and this machine; dot git shepherd does the same after a push. Without --shepherd, a push sends Shepherd only a pull request it already looks after, so its fixes start from the latest session, and says so when it isn't looking after one. Someone else's pull request goes with --theirs. It never fails the commit or push. Every push from a session also lets go of the stacks it held from Shepherd while it worked on them (upkeep shepherd hold), so Shepherd carries on with them.\n\nIn repositories opted into agent Oxlint, the files being committed are linted and only findings on added or modified lines are reported. Warnings print and the commit continues; errors refuse the commit until they are fixed or --skip-agent-oxlint is passed. Agents are routed here by the dot-git-commit skill and blocked from raw git commit in the OpenCode permission config.",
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
        "Review unread merged Renovate/Dependabot updates regardless of CI results. All-mode excludes unverifiable CI and exits 2 when some notifications could not be inspected but nothing failed. Opening GitHub returns to the review without dismissing anything. The dot-notifications-dismiss.timer user timer runs all-mode every 15 minutes; dot services start dot-notifications-dismiss.timer runs it now.",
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
  "Read the authenticated GitHub notification inbox as JSON. --all and --participating filter it.",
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
      gitCommitCommand,
      describe(
        Command.make("shepherd", {}, () => addToShepherd()),
        "Hand the current branch's pull request to Upkeep's Shepherd, with this session",
        ["dot git shepherd"],
        {
          description:
            "Shepherd is opt in: run this after a push only when the user asks for it, or says yes when an agent asks. It hands Shepherd the pull request gh finds for the current branch, or else the branch until its pull request opens, with an export of the OpenCode session in $OPENCODE_SESSION_ID, that session's newest Plannotator Inbox thread and this machine, as dot git commit --push --shepherd does. Someone else's pull request goes with --theirs. While Shepherd is paused it hands over nothing.",
        },
      ),
      gitNotificationsCommand,
      gitReleasesCommand,
      gitIssuesCommand,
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
    "Run parallel health checks for dependencies, repositories, stow integrity, services, apt packages, firewall rules, and OpenCode/Herdr integration. A timestamped report is always written under ~/.local/state/dot/logs/.",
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
            "OpenCode, Herdr, notifications, timers, and registered services",
            "Public/private apt packages, managed firewall rules, and Syncthing",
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
        Command.make("herdr").pipe(
          Command.withSubcommands([
            describe(
              Command.make("machines", {}, () => setupHerdrMachines),
              "Save the Herdr SSH machines from the private machine list",
              ["dot setup herdr machines"],
              {
                description:
                  "Write the machines in the private ~/.config/dot/herdr-machines.yml into Herdr's saved-machine catalog (~/.local/state/herdr/client/endpoints.json), in the list's order and with its profile IDs, labels, SSH targets and sessions, so every device has the same machines. A machine whose host is this device's hostname is left out, so a device never lists itself. Herdr keeps the catalog in client state rather than config, so dot stow can't link it. A machine this device already has keeps its enabled state, so toggles survive; enabled in the list only applies when it's added. Machines the list doesn't name are kept after it. Open Herdr clients pick up the change. dot up runs the same step and only reports it when it saves machines or fails, so a device without the list, or whose machines already match, sees nothing. Host keys and remote installs stay with Herdr: run herdr machine reconnect <label> once for a new machine.",
              },
            ),
          ]),
        ),
        "Set up Herdr",
      ),
    ]),
  ),
  "Set up Herdr machines",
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

const skillsAgentGitHub = describe(
  Command.make(
    "github",
    {
      skillsDir: pathFlag(
        "skills-dir",
        "Use this Skills checkout",
        "directory",
      ),
    },
    ({ skillsDir }) =>
      runSkillsMaintenance([
        "updates-agent",
        "github",
        ...(Option.isSome(skillsDir)
          ? ["--skills-dir", resolve(skillsDir.value)]
          : []),
      ]),
  ),
  "Run GitHub skill update automation",
);

const skillsAgentDevice = describe(
  Command.make(
    "device",
    {
      configPath: Flag.Path("config", { pathType: "file" }).pipe(
        Flag.withDescription("Use this YAML config"),
      ),
      runId: text("run-id", "Wait for this workflow run"),
    },
    ({ configPath, runId }) =>
      runSkillsMaintenance([
        "updates-agent",
        "device",
        "--config",
        resolve(configPath),
        ...(Option.isSome(runId) ? ["--run-id", runId.value] : []),
      ]),
  ),
  "Run local device skill update automation",
);

const skillsUpdatesAgent = describe(
  Command.make("agent").pipe(
    Command.withSubcommands([skillsAgentGitHub, skillsAgentDevice]),
  ),
  "Run skill update automation",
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
  ).pipe(Command.withSubcommands([skillsUpdatesAgent])),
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
      releaseTemplate: text(
        "release-template",
        "Private release template name from dot-git-presets.yml, or none",
      ),
      releaseBranch: text(
        "release-branch",
        "Branch compared with the published release (default: the template's branch, then origin's default branch)",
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
        releaseTemplate: optional(input.releaseTemplate),
        releaseBranch: optional(input.releaseBranch),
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
      "The terminal wizard asks for Normal (first and default) or Home Assistant, then every repository field using private dot-git-presets.yml defaults and local Git identity, including an optional release watching template from its release_templates. Flags prefill the wizard. With --noninteractive, flags override preset defaults and the command only previews; repeat the reviewed options with --commit to save. Each run validates the complete config and shows the exact diff. The config must be tracked and clean; active commit hooks are refused. Existing entries and formatting are preserved. Commits through dot git commit without pushing or including unrelated staged files. Repositories already inducted are rejected; use dot agent oxlint --opt-in to enable their agent pass.",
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
    "dot repo search dotfiles",
    "dot repo search home assistant",
    "dot repo search notse --limit 3 --json",
    "dot repo search ha --all",
  ],
  {
    description:
      "Ranks tracked repositories from private dot-git.yml by fuzzy match on name, aliases, GitHub repository name, GitHub slug, directory name and path (path matches count for less). Each whitespace-separated term must match some field, with typo and partial-word tolerance loose enough for ambiguous queries, though a term found only inside other words (her in weather) scores lower; matches under 40 or more than 20 points below the best are dropped. Returns the top 5 by default; use --limit to change that or --all for every close match, such as a whole group of repositories. Results carry the same fields as dot repo list, including herdr, plus score (1 to 100) and matched (the fields that matched), highest score first. JSON is { results, hint }, where hint says how many more matches --limit or --all would show and is omitted when there are none; the table ends with the same hint. Prints JSON with --json or when run under an AI agent, otherwise an aligned table. Exits 1 when nothing matches.",
  },
);

const repoCommand = describe(
  Command.make("repo").pipe(
    Command.withSubcommands([
      repoListCommand,
      repoSearchCommand,
      repoInductCommand,
    ]),
  ),
  "List and induct tracked repositories in private dot-git.yml",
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
      json: bool("json", "Print the review state as JSON instead of Markdown"),
    },
    (input) => prReviews({ ...input, repo: optional(input.repo) }),
  ),
  "Print a pull request's reviews and review threads once",
  [
    "dot pr reviews",
    "dot pr reviews --json",
    "dot pr reviews 54322 54325 --repo home-assistant/frontend",
  ],
  {
    description:
      "Fetch each pull request's latest reviews, every review thread with its comments, and bot reviews still requested, then exit. Watching a pull request is Upkeep's: upkeep shepherd watch. The Markdown lists reviews newest first, unresolved threads with every comment in full, and resolved or minimized threads with only their replies. --branch finds the open pull request whose head is that branch of the repository (not a fork's) in the same GraphQL query as its reviews, for pollers that would otherwise look the pull request up first; with no open pull request it prints none and exits 0. --json prints { pullRequests } with number, title, url, owner, name, repo, head, openThreads, botRequests, reviews and threads for each pull request (empty when --branch has no open pull request). Read-only; exits 1 when a pull request cannot be resolved or fetched.",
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

const agentCommand = describe(
  Command.make("agent").pipe(
    Command.withSubcommands([
      agentSyncCommand,
      agentLintCommand,
      agentOxlintCommand,
      agentToolsCommand,
      isAgent,
    ]),
  ),
  "Agent harness tooling: instruction sync, linting, tools and detection",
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
  "Open or focus a repository workspace in the shared Herdr session, attaching a tiled terminal when needed. Commands reuse an idle shell pane by default, checking the focused pane, other panes in its tab, then other tabs before splitting right. --layout vertical always splits right, horizontal splits below, and tab always opens a new tab. --modifiers selects the same behaviour from Qt click/Enter modifiers, with Ctrl taking priority over Alt, then Shift. Placement flags are mutually exclusive. Use --agent to resolve the launcher, label and kind from dot herdr agents; it cannot be combined with a command or --agent-kind. With --agent opencode2, --model creates an OpenCode session on a uniquely matched model before launching the full TUI and sending any prompt. Agent launches wait for readiness and verify the selected kind before naming or prompting. --prompt-file reads the prompt from a file before anything is launched and cannot be combined with --prompt. --no-focus leaves the current view alone. --after-prefix places a newly created workspace after the last workspace whose label starts with the prefix, keeping related workspaces together. Without it, a new workspace whose label starts with a [tag] joins that tag's group, and one whose label extends an existing one by a whole word (Dotfiles Private after Dotfiles) joins that group. A herdr_after label in dot-git.yml takes priority: the workspace opens straight after the nearest open workspace in its herdr_after chain, or straight before the first open workspace that chains back to it. --json reports resource IDs, creation flags, agent details, model and whether the prompt was sent. Without a command or --agent, focus the workspace; an empty command opens a shell using the selected layout.",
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
        Command.make("stop", { targets: homeAssistantTargets }, ({ targets }) =>
          homeAssistantStop(targets),
        ),
        "Stop Home Assistant dev servers",
        ["dot ha stop", "dot ha stop gallery"],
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
    },
    reload,
  ),
  "Reload services, or selected parts",
  ["dot reload", "dot reload updates", "dot reload agents"],
  {
    description:
      "Reload parts that can go stale after a change. With no parts, reloads everything except agents. agents reloads the OpenCode service's config and, through Herdr, types /reload-plugins into idle Claude Code sessions and /reload into idle Pi sessions; busy sessions are left alone, and dot update runs it after a full update. updates refreshes available updates. doctor starts the dot doctor check.",
  },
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
      dependenciesCommand,
      runCommandSpec,
      httpCommand,
      statusCommand,
      updatesCommand,
      servicesCommand,
      backupCommand,
      fansCommand,
      appWrittenCommand,
      tunnelCommand,
      stowCommand,
      sessionCommand,
      ...simpleCommands,
      agentCommand,
      secretsCommand,
      setupCommand,
      gitCommand,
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
      skillsCommand,
      completionsCommand,
      repoCommand,
      prCommand,
      herdr,
      homeAssistantCommand,
      reloadCommand,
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

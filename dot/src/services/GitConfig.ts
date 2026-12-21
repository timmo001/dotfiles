import { join } from "path";
import { Duration, Effect, FileSystem, Option, Schema } from "effect";
import { displayPath, expandHomePath } from "../lib/paths.js";
import {
  decodeJson,
  formatCause,
  isJsonObject,
  isString,
  type JsonValue,
} from "../lib/schema.js";
import {
  optionalString,
  pushUnknownKeyDiagnostics,
  requiredBoolean,
  requiredString,
} from "../lib/configDiagnostics.js";

const TOP_LEVEL_KEYS = new Set([
  "schema_version",
  "repositories",
  "shortcuts",
  "browsers",
  "links",
  "issues",
]);

const REPO_KEYS = new Set([
  "name",
  "path",
  "github",
  "aliases",
  "post_update",
  "agent_oxlint",
  "agent_lint",
  "notes_remote",
  "opencode_mcp",
  "opencode_skills",
  "browser",
  "review_search",
  "activity",
  "notifications",
  "pull_requests",
  "issues",
  "herdr_after",
  "machines",
]);

const CHECK_KEYS = new Set(["enabled", "schedule"]);

const NOTIFICATION_KEYS = new Set(["enabled", "schedule", "bar"]);

const NOTIFICATION_BAR_KEYS = new Set(["ignore_bot_activity"]);

const SHORTCUT_KEYS = new Set(["name", "path", "aliases", "herdr_after"]);

/** A shell shortcut target generated from private git configuration. */
export interface GitRepoShortcut {
  /** Friendly Herdr workspace label. */
  readonly name: string;
  /** Absolute filesystem path. */
  readonly path: string;
  /** Generated shell function names. */
  readonly aliases: readonly string[];
  /** Workspace label a new Herdr workspace for this entry opens after. */
  readonly herdrAfter?: string;
}

/** Git checks that can be independently toggled and scheduled. */
export type GitRepoCheckName = "activity";

/** Explicit per-check config for a managed git repository. */
export interface GitRepoCheckConfig {
  /** Whether this check is enabled for the repository. */
  readonly enabled: boolean;
  /** Five-field local cron expression or the shared `work` schedule. */
  readonly schedule: string;
}

/** Status-bar output filters for a managed repository. */
export interface GitRepoNotificationBarConfig {
  /** Hide bot-only activity from bar JSON outputs for this repository. */
  readonly ignoreBotActivity: boolean;
}

/** GitHub notification check config for a managed repository. */
export interface GitRepoNotificationConfig extends GitRepoCheckConfig {
  /** Status-bar output filters. */
  readonly bar: GitRepoNotificationBarConfig;
}

/** One fallback lint command run by `dot agent lint`. */
export const AgentLintCommand = Schema.Struct({
  /** Display name shown in results, such as `Typecheck` or `GitHub Actions`. */
  name: Schema.String.check(Schema.isPattern(/^\S(?:.*\S)?$/)),
  /** Argv run from the repository root; a `{files}` argument expands to the matching changed files. */
  run: Schema.NonEmptyArray(Schema.NonEmptyString),
  /** Repository-relative globs; the command only runs when a changed file matches. */
  include: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString)),
  /** Deadline for the command, such as `60 seconds`. */
  timeout: Schema.optionalKey(Schema.DurationFromString),
});

/** Decoded {@link AgentLintCommand}. */
export type AgentLintCommand = typeof AgentLintCommand.Type;

/** Per-repository fallback lint commands for agent sessions. */
export const AgentLintSettings = Schema.Struct({
  /** Commands run in parallel; results keep this order. */
  commands: Schema.NonEmptyArray(AgentLintCommand),
  /** Closing line of the lint message, naming the repository's own checks. */
  message: Schema.optionalKey(Schema.NonEmptyString),
});

/** Decoded {@link AgentLintSettings}. */
export type AgentLintSettings = typeof AgentLintSettings.Type;

/** Hides matching issues from dot git issues; every field set must match, case-insensitively. */
export const IssueExclusion = Schema.Struct({
  /** Exact issue title. */
  title: Schema.optionalKey(Schema.NonEmptyString),
  /** Issue author login, such as `renovate[bot]`. */
  author: Schema.optionalKey(Schema.NonEmptyString),
  /** Label the issue carries. */
  label: Schema.optionalKey(Schema.NonEmptyString),
  /** GitHub owner/repo slug; omitted applies to every repository. */
  repo: Schema.optionalKey(Schema.NonEmptyString),
});

/** Decoded {@link IssueExclusion}. */
export type IssueExclusion = typeof IssueExclusion.Type;

const IssueSettings = Schema.Struct({
  exclude: Schema.Array(
    IssueExclusion.check(
      Schema.makeFilter((rule) =>
        rule.title || rule.author || rule.label
          ? undefined
          : "an exclusion needs a title, author or label",
      ),
    ),
  ),
});

/** Browser name that resolves to `links.work` during work time, otherwise `links.personal`. */
export const WORK_TIME_BROWSER = "work-time";

/** Sends links for one site to a named browser, ahead of repository browsers. */
export const LinkSiteRule = Schema.Struct({
  /** Host with an optional path prefix, such as `github.com/home-assistant`; `*.` matches subdomains. */
  match: Schema.String.check(
    Schema.isPattern(/^(\*\.)?[a-z0-9.-]+(:\d+)?(\/\S*)?$/i),
  ),
  /** Browser name from `browsers`, or `work-time` for `work` during work time and `personal` otherwise. */
  browser: Schema.NonEmptyString,
  /** Hyprland workspace the link opens on, in a window of the browser already there or a new one moved there. */
  workspace: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
  /** `OMARCHY_HOST` values the rule applies on; omitted applies on every host. */
  hosts: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString)),
});

/** Decoded {@link LinkSiteRule}. */
export type LinkSiteRule = typeof LinkSiteRule.Type;

/** Default browser routing for links opened through `dot link open`. */
export const LinkSettings = Schema.Struct({
  /** Browser for links no site rule or repository selects, and for anything that is not a single link. */
  personal: Schema.NonEmptyString,
  /** Browser that `work-time` selects during work time; required to use `work-time`. */
  work: Schema.optionalKey(Schema.NonEmptyString),
  /** Per-site overrides, checked in order before repository browsers. */
  sites: Schema.optionalKey(Schema.Array(LinkSiteRule)),
  /** Window class pattern for each browser, used to find its windows on a site rule's workspace. */
  window_classes: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.NonEmptyString.check(
        Schema.makeFilter((pattern) => {
          try {
            new RegExp(pattern);

            return undefined;
          } catch {
            return "must be a valid regular expression";
          }
        }),
      ),
    ),
  ),
  /** The dot links Chromium extension. */
  extension: Schema.optionalKey(
    Schema.Struct({
      /** Browser user data directories, such as `~/.config/chromium`, that get the extension's native messaging host. */
      user_data_dirs: Schema.Array(Schema.NonEmptyString),
    }),
  ),
});

/** Decoded {@link LinkSettings}. */
export type LinkSettings = typeof LinkSettings.Type;

/** Pull request or issue tracking for one repository. */
const TrackingSettings = Schema.Struct({
  /** Include this repository in polling and panel pages. */
  enabled: Schema.Boolean,
  /** `mine` lists only items you authored or are assigned to; omitted lists all open items. */
  scope: Schema.optionalKey(Schema.Literals(["all", "mine"])),
});

/** Decoded {@link TrackingSettings}. */
export type TrackingSettings = typeof TrackingSettings.Type;

/** A repository managed by the private dot git config. */
export interface GitManagedRepo {
  /** Short display name. */
  readonly name: string;
  /** Absolute filesystem path. */
  readonly path: string;
  /** Normalised GitHub owner/repo slug; omitted for repositories not on GitHub, which skip every GitHub feature. */
  readonly github?: string;
  /** Shell shortcuts generated for this repository. */
  readonly aliases: readonly string[];
  /** Machines that want this repository, such as `desktop` and `server`. */
  readonly machines?: readonly string[];
  /** Workspace label a new Herdr workspace for this repository opens after. */
  readonly herdrAfter?: string;
  /** Command run from the repository root after `dot update` pulls a new HEAD. */
  readonly postUpdate: string | null;
  /** Whether the dot-managed generic Oxlint pass may run without a local setup. */
  readonly agentOxlint: boolean;
  /** Fallback lint commands `dot agent lint` runs on changed files; omitted means disabled. */
  readonly agentLint?: AgentLintSettings;
  /** Git remote notes resolves this checkout against, written to its local `notes.remote` config. */
  readonly notesRemote?: string;
  /** OpenCode MCP servers turned on (true) or off (false) for this repository; unlisted servers keep their mcp.yml default. */
  readonly opencodeMcp?: Readonly<Record<string, boolean>>;
  /** OpenCode skills allowed (true) or denied (false) for this repository; unlisted skills keep the global permission. */
  readonly opencodeSkills?: Readonly<Record<string, boolean>>;
  /** Named browser for repository web actions; omitted uses the desktop default. */
  readonly browser?: string;
  /** GitHub pull request search used by dot pr queue; the repository qualifier is added when missing. */
  readonly reviewSearch?: string;
  /** Local activity check used by git diff and repository updates. */
  readonly activity: GitRepoCheckConfig;
  /** GitHub notification check and status-bar filters. */
  readonly notifications: GitRepoNotificationConfig;
  /** Whether open pull requests are tracked for dot pr list; omitted means disabled. */
  readonly pullRequests?: TrackingSettings;
  /** Whether open issues are tracked for dot git issues; omitted means disabled. */
  readonly issues?: TrackingSettings;
}

/** Loaded private dot git config and validation diagnostics. */
export interface DotGitConfig {
  /** Path the config was loaded from. */
  readonly filePath: string;
  /** Whether the YAML file exists. */
  readonly present: boolean;
  /** Whether the YAML file parsed and validated cleanly. */
  readonly valid: boolean;
  /** Normalised managed repositories. Empty when invalid. */
  readonly repositories: readonly GitManagedRepo[];
  /** Additional shell shortcut targets that are not managed repositories. */
  readonly shortcuts: readonly GitRepoShortcut[];
  /** Named browser commands, with the URL appended as one argument. */
  readonly browsers: Readonly<Record<string, readonly string[]>>;
  /** Link browser routing; omitted when links are not routed by dot. */
  readonly links?: LinkSettings;
  /** Issues hidden from dot git issues across tracked repositories. */
  readonly issueExclusions: readonly IssueExclusion[];
  /** Validation diagnostics for missing or malformed config. */
  readonly diagnostics: readonly string[];
}

interface ParsedGitConfig {
  readonly browsers: Readonly<Record<string, readonly string[]>>;
  readonly links?: LinkSettings;
  readonly issueExclusions: readonly IssueExclusion[];
  readonly repositories: readonly GitManagedRepo[];
  readonly shortcuts: readonly GitRepoShortcut[];
  readonly diagnostics: readonly string[];
}

/** Return the default private git config path for a private dotfiles repo. */
export function defaultDotGitConfigPath(privateDotfiles: string): string {
  return join(privateDotfiles, "dot-git.yml");
}

/** Return an empty git config with the supplied availability diagnostics. */
export function emptyDotGitConfig(
  filePath: string,
  diagnostics: readonly string[] = [],
): DotGitConfig {
  return {
    filePath,
    present: false,
    valid: diagnostics.length === 0,
    repositories: [],
    shortcuts: [],
    browsers: {},
    issueExclusions: [],
    diagnostics,
  };
}

/** Load and strictly validate the private dot git YAML config. */
export const loadDotGitConfig = Effect.fn("GitConfig.load")(function* (
  filePath: string,
) {
  const fs = yield* FileSystem.FileSystem;

  if (!(yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false)))) {
    return emptyDotGitConfig(filePath, [
      `Missing private git config: ${displayPath(filePath)}`,
    ]);
  }

  return yield* fs.readFileString(filePath).pipe(
    Effect.flatMap((text) =>
      Effect.try(() => parseDotGitConfigText(text, filePath)),
    ),
    Effect.catch((error) =>
      Effect.succeed<DotGitConfig>({
        filePath,
        present: true,
        valid: false,
        repositories: [],
        shortcuts: [],
        browsers: {},
        issueExclusions: [],
        diagnostics: [
          `Could not read private git config ${displayPath(filePath)}: ${formatError(error.cause)}`,
        ],
      }),
    ),
  );
});

/** Validate a proposed config in memory using the same rules as the file loader. */
export function parseDotGitConfigText(
  source: string,
  filePath: string,
): DotGitConfig {
  try {
    const result = parseDotGitConfig(decodeJson(Bun.YAML.parse(source)));

    return {
      filePath,
      present: true,
      valid: result.diagnostics.length === 0,
      repositories: result.diagnostics.length === 0 ? result.repositories : [],
      shortcuts: result.diagnostics.length === 0 ? result.shortcuts : [],
      browsers: result.diagnostics.length === 0 ? result.browsers : {},
      ...(result.diagnostics.length === 0 &&
        result.links && { links: result.links }),
      issueExclusions:
        result.diagnostics.length === 0 ? result.issueExclusions : [],
      diagnostics: result.diagnostics,
    };
  } catch (error) {
    return {
      ...emptyDotGitConfig(filePath, [formatError(error)]),
      present: true,
    };
  }
}

/** Return every managed repository when the config is valid. */
export function managedGitRepos(
  gitConfig: DotGitConfig,
): readonly GitManagedRepo[] {
  return gitConfig.valid ? gitConfig.repositories : [];
}

/** A managed repository with a GitHub slug. */
export type GitHubManagedRepo = GitManagedRepo & { readonly github: string };

/** Check whether a managed repository is on GitHub. */
export function isGitHubManagedRepo(
  repo: GitManagedRepo,
): repo is GitHubManagedRepo {
  return repo.github !== undefined;
}

/** Return the managed repositories that are on GitHub. */
export function managedGitHubRepos(
  gitConfig: DotGitConfig,
): readonly GitHubManagedRepo[] {
  return managedGitRepos(gitConfig).filter(isGitHubManagedRepo);
}

/** Return repositories with an enabled check whose schedule is currently active. */
export function activeGitReposForCheck(
  gitConfig: DotGitConfig,
  check: GitRepoCheckName,
  now: Date = new Date(),
  workTimeActive = false,
): readonly GitManagedRepo[] {
  return enabledGitReposForCheck(gitConfig, check).filter((repo) =>
    gitRepoCheckActive(repo, check, now, workTimeActive),
  );
}

/** Return repositories with the selected check enabled, regardless of schedule. */
export function enabledGitReposForCheck(
  gitConfig: DotGitConfig,
  check: GitRepoCheckName,
): readonly GitManagedRepo[] {
  return managedGitRepos(gitConfig).filter((repo) => repo[check].enabled);
}

/** Return the managed repository for an absolute path, when present. */
export function managedGitRepoForPath(
  gitConfig: DotGitConfig,
  path: string,
): GitManagedRepo | undefined {
  return managedGitRepos(gitConfig).find((repo) => repo.path === path);
}

/** Return the managed repository for a GitHub owner/repo slug, when present. */
export function managedGitRepoForGitHub(
  gitConfig: DotGitConfig,
  github: string,
): GitManagedRepo | undefined {
  const normalized = github.toLowerCase();

  return managedGitRepos(gitConfig).find(
    (repo) => repo.github?.toLowerCase() === normalized,
  );
}

/** Check whether a repository check is enabled and currently in schedule. */
export function gitRepoCheckActive(
  repo: GitManagedRepo,
  check: GitRepoCheckName,
  now: Date = new Date(),
  workTimeActive = false,
): boolean {
  const config = repo[check];

  return (
    config.enabled &&
    (config.schedule === "work"
      ? workTimeActive
      : cronScheduleActive(config.schedule, now))
  );
}

/** Check whether a repository notification check is enabled and currently in schedule. */
export function gitRepoNotificationsActive(
  repo: GitManagedRepo,
  now: Date = new Date(),
  workTimeActive = false,
): boolean {
  return (
    repo.notifications.enabled &&
    (repo.notifications.schedule === "work"
      ? workTimeActive
      : cronScheduleActive(repo.notifications.schedule, now))
  );
}

function parseDotGitConfig(value: JsonValue): ParsedGitConfig {
  const diagnostics: string[] = [];

  if (!isRecord(value)) {
    return {
      repositories: [],
      shortcuts: [],
      diagnostics: ["dot-git.yml must contain a YAML object"],
      browsers: {},
      issueExclusions: [],
    };
  }

  pushUnknownKeyDiagnostics(diagnostics, value, TOP_LEVEL_KEYS, "root");

  if (value.schema_version !== 2) {
    diagnostics.push("root.schema_version must be 2");
  }

  if (!Array.isArray(value.repositories)) {
    diagnostics.push("root.repositories must be an array");

    return {
      repositories: [],
      shortcuts: [],
      browsers: {},
      issueExclusions: [],
      diagnostics,
    };
  }

  const repositories = value.repositories.flatMap((repo, index) =>
    parseRepo(repo, index, diagnostics),
  );

  const shortcuts = parseShortcuts(value.shortcuts, diagnostics);
  const browsers: Record<string, readonly string[]> = {};

  if (value.browsers !== undefined) {
    if (!isRecord(value.browsers))
      diagnostics.push("root.browsers must be an object");
    else
      for (const [name, command] of Object.entries(value.browsers)) {
        if (
          !/^[a-z][a-z0-9_-]*$/.test(name) ||
          !Array.isArray(command) ||
          command.length === 0 ||
          !command.every(
            (arg): arg is string => isString(arg) && arg.trim().length > 0,
          )
        ) {
          diagnostics.push(
            `root.browsers.${name} must be a non-empty command argument list with a lowercase name`,
          );
        } else browsers[name] = command;
      }
  }

  if (Object.hasOwn(browsers, WORK_TIME_BROWSER))
    diagnostics.push(
      `root.browsers.${WORK_TIME_BROWSER} is reserved for work time routing`,
    );

  let links: LinkSettings | undefined;

  if (value.links !== undefined) {
    try {
      links = Schema.decodeUnknownSync(LinkSettings)(value.links, {
        onExcessProperty: "error",
      });

      for (const [location, browser] of [
        ["root.links.personal", links.personal],
        ["root.links.work", links.work],
        ...Object.keys(links.window_classes ?? {}).map(
          (name) => [`root.links.window_classes.${name}`, name] as const,
        ),
      ] as const) {
        if (browser !== undefined && !Object.hasOwn(browsers, browser))
          diagnostics.push(
            `${location} references unknown browser: ${browser}`,
          );
      }

      for (const [index, rule] of (links.sites ?? []).entries()) {
        if (rule.workspace === undefined) continue;

        const placed =
          rule.browser === WORK_TIME_BROWSER
            ? [links.personal, ...(links.work ? [links.work] : [])]
            : [rule.browser];

        for (const browser of placed)
          if (!Object.hasOwn(links.window_classes ?? {}, browser))
            diagnostics.push(
              `root.links.sites[${index}] sets a workspace, which needs root.links.window_classes.${browser}`,
            );
      }
    } catch (error) {
      diagnostics.push(`root.links: ${formatError(error)}`);
    }
  }

  const selectable = (browser: string) =>
    Object.hasOwn(browsers, browser) ||
    (browser === WORK_TIME_BROWSER && links?.work !== undefined);

  for (const [location, browser] of [
    ...repositories.map(
      (repo) => [`Repository ${repo.name}`, repo.browser] as const,
    ),
    ...(links?.sites ?? []).map(
      (rule, index) => [`root.links.sites[${index}]`, rule.browser] as const,
    ),
  ]) {
    if (browser !== undefined && !selectable(browser))
      diagnostics.push(
        browser === WORK_TIME_BROWSER
          ? `${location} uses ${WORK_TIME_BROWSER}, which needs root.links.work`
          : `${location} references unknown browser: ${browser}`,
      );
  }

  let issueExclusions: readonly IssueExclusion[] = [];

  if (value.issues !== undefined) {
    try {
      issueExclusions = Schema.decodeUnknownSync(IssueSettings)(value.issues, {
        onExcessProperty: "error",
      }).exclude;
    } catch (error) {
      diagnostics.push(`root.issues: ${formatError(error)}`);
    }
  }

  pushDuplicateDiagnostics(diagnostics, repositories, "name");
  pushDuplicateDiagnostics(diagnostics, repositories, "path");
  pushDuplicateDiagnostics(diagnostics, repositories, "github");
  pushDuplicateAliasDiagnostics(diagnostics, [...repositories, ...shortcuts]);

  return {
    repositories,
    shortcuts,
    browsers,
    ...(links && { links }),
    issueExclusions,
    diagnostics,
  };
}

function parseShortcuts(
  value: JsonValue,
  diagnostics: string[],
): readonly GitRepoShortcut[] {
  if (value === undefined) return [];

  if (!Array.isArray(value)) {
    diagnostics.push("root.shortcuts must be an array");

    return [];
  }

  return value.flatMap((shortcut, index) => {
    const location = `root.shortcuts[${index}]`;

    if (!isRecord(shortcut)) {
      diagnostics.push(`${location} must be an object`);

      return [];
    }

    pushUnknownKeyDiagnostics(diagnostics, shortcut, SHORTCUT_KEYS, location);
    const name = requiredString(shortcut.name, `${location}.name`, diagnostics);
    const path = requiredString(shortcut.path, `${location}.path`, diagnostics);

    const aliases = optionalAliases(
      shortcut.aliases,
      `${location}.aliases`,
      diagnostics,
    );

    const herdrAfter = optionalString(
      shortcut.herdr_after,
      `${location}.herdr_after`,
      diagnostics,
    );

    return name && path
      ? [
          {
            name,
            path: expandHomePath(path),
            aliases,
            ...(herdrAfter && { herdrAfter }),
          },
        ]
      : [];
  });
}

function parseRepo(
  value: JsonValue,
  index: number,
  diagnostics: string[],
): readonly GitManagedRepo[] {
  const location = `root.repositories[${index}]`;

  if (!isRecord(value)) {
    diagnostics.push(`${location} must be an object`);

    return [];
  }

  pushUnknownKeyDiagnostics(diagnostics, value, REPO_KEYS, location);
  const name = requiredString(value.name, `${location}.name`, diagnostics);
  const rawPath = requiredString(value.path, `${location}.path`, diagnostics);

  const rawGithub = optionalString(
    value.github,
    `${location}.github`,
    diagnostics,
  );

  const postUpdate = optionalString(
    value.post_update,
    `${location}.post_update`,
    diagnostics,
  );

  const aliases = optionalAliases(
    value.aliases,
    `${location}.aliases`,
    diagnostics,
  );

  const herdrAfter = optionalString(
    value.herdr_after,
    `${location}.herdr_after`,
    diagnostics,
  );

  const machines =
    value.machines === undefined
      ? []
      : Option.getOrUndefined(
          Schema.decodeUnknownOption(Schema.Array(Schema.NonEmptyString))(
            value.machines,
          ),
        );

  if (machines === undefined)
    diagnostics.push(`${location}.machines must be a list of machine names`);

  const agentOxlint = optionalBoolean(
    value.agent_oxlint,
    `${location}.agent_oxlint`,
    diagnostics,
  );

  const agentLint = parseAgentLint(
    value.agent_lint,
    `${location}.agent_lint`,
    diagnostics,
  );

  const notesRemote = optionalString(
    value.notes_remote,
    `${location}.notes_remote`,
    diagnostics,
  );

  if (notesRemote && !/^[A-Za-z0-9._-]+$/.test(notesRemote))
    diagnostics.push(`${location}.notes_remote must be a Git remote name`);

  const opencodeMcp =
    value.opencode_mcp === undefined
      ? {}
      : Schema.decodeUnknownSync(
          Schema.Record(Schema.NonEmptyString, Schema.Boolean),
        )(value.opencode_mcp);

  const opencodeSkills =
    value.opencode_skills === undefined
      ? {}
      : Schema.decodeUnknownSync(
          Schema.Record(Schema.NonEmptyString, Schema.Boolean),
        )(value.opencode_skills);

  const browser = optionalString(
    value.browser,
    `${location}.browser`,
    diagnostics,
  );

  const reviewSearch = optionalString(
    value.review_search,
    `${location}.review_search`,
    diagnostics,
  );

  const activity = parseCheck(
    value.activity,
    `${location}.activity`,
    diagnostics,
  );

  const notifications = parseNotifications(
    value.notifications,
    `${location}.notifications`,
    diagnostics,
  );

  const github = rawGithub ? normalizeGitHubSlug(rawGithub) : null;

  const pullRequests =
    value.pull_requests === undefined
      ? undefined
      : Schema.decodeUnknownSync(TrackingSettings)(value.pull_requests, {
          onExcessProperty: "error",
        });

  const issues =
    value.issues === undefined
      ? undefined
      : Schema.decodeUnknownSync(TrackingSettings)(value.issues, {
          onExcessProperty: "error",
        });

  if (rawGithub && !github) {
    diagnostics.push(`${location}.github must be a GitHub owner/repo slug`);
  }

  if (value.github === undefined)
    for (const [key, enabled] of [
      ["notifications", notifications?.enabled],
      ["pull_requests", pullRequests?.enabled],
      ["issues", issues?.enabled],
      ["review_search", reviewSearch !== null],
    ] as const)
      if (enabled)
        diagnostics.push(`${location}.${key} needs ${location}.github`);

  if (!name || !rawPath || !activity || !notifications) return [];

  if (value.github !== undefined && !github) return [];

  return [
    {
      name,
      path: expandHomePath(rawPath),
      ...(github && { github }),
      aliases,
      ...(machines && machines.length > 0 && { machines }),
      ...(herdrAfter && { herdrAfter }),
      postUpdate,
      agentOxlint,
      ...(agentLint && { agentLint }),
      ...(notesRemote && { notesRemote }),
      ...(Object.keys(opencodeMcp).length > 0 && { opencodeMcp }),
      ...(Object.keys(opencodeSkills).length > 0 && { opencodeSkills }),
      ...(browser && { browser }),
      ...(reviewSearch && { reviewSearch }),
      activity,
      notifications,
      ...(pullRequests && { pullRequests }),
      ...(issues && { issues }),
    },
  ];
}

function parseAgentLint(
  value: JsonValue,
  location: string,
  diagnostics: string[],
): AgentLintSettings | undefined {
  if (value === undefined) return undefined;

  try {
    const settings = Schema.decodeUnknownSync(AgentLintSettings)(value, {
      onExcessProperty: "error",
    });

    const names = settings.commands.map((command) => command.name);

    if (new Set(names).size !== names.length)
      throw new Error("command names must be unique");

    for (const command of settings.commands) {
      if (command.run.some((arg) => !arg.trim()))
        throw new Error(`${command.name}: run arguments must not be blank`);

      if (
        command.timeout !== undefined &&
        !(
          Duration.isFinite(command.timeout) &&
          Duration.isPositive(command.timeout)
        )
      )
        throw new Error(`${command.name}: timeout must be finite and positive`);
    }

    return settings;
  } catch (error) {
    diagnostics.push(`${location}: ${formatError(error)}`);

    return undefined;
  }
}

function optionalBoolean(
  value: JsonValue,
  location: string,
  diagnostics: string[],
): boolean {
  if (value === undefined) return false;
  const parsed = requiredBoolean(value, location, diagnostics);

  return parsed ?? false;
}

function optionalAliases(
  value: JsonValue,
  location: string,
  diagnostics: string[],
): readonly string[] {
  if (value === undefined) return [];

  if (!Array.isArray(value)) {
    diagnostics.push(`${location} must be an array`);

    return [];
  }

  return value.flatMap((alias, index) => {
    if (!isString(alias) || !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(alias)) {
      diagnostics.push(`${location}[${index}] must be a valid shell alias`);

      return [];
    }

    return [alias];
  });
}

function parseNotifications(
  value: JsonValue,
  location: string,
  diagnostics: string[],
): GitRepoNotificationConfig | null {
  if (!isRecord(value)) {
    diagnostics.push(`${location} must be an object`);

    return null;
  }

  pushUnknownKeyDiagnostics(diagnostics, value, NOTIFICATION_KEYS, location);

  const enabled = requiredBoolean(
    value.enabled,
    `${location}.enabled`,
    diagnostics,
  );

  const schedule = requiredString(
    value.schedule,
    `${location}.schedule`,
    diagnostics,
  );

  if (schedule && !validGitSchedule(schedule)) {
    diagnostics.push(
      `${location}.schedule must be a five-field cron expression or work`,
    );
  }

  const bar = parseNotificationBar(value.bar, `${location}.bar`, diagnostics);

  return enabled === null || !schedule || !bar
    ? null
    : { enabled, schedule, bar };
}

function parseNotificationBar(
  value: JsonValue,
  location: string,
  diagnostics: string[],
): GitRepoNotificationBarConfig | null {
  if (!isRecord(value)) {
    diagnostics.push(`${location} must be an object`);

    return null;
  }

  pushUnknownKeyDiagnostics(
    diagnostics,
    value,
    NOTIFICATION_BAR_KEYS,
    location,
  );

  const ignoreBotActivity = requiredBoolean(
    value.ignore_bot_activity,
    `${location}.ignore_bot_activity`,
    diagnostics,
  );

  return ignoreBotActivity === null ? null : { ignoreBotActivity };
}

function parseCheck(
  value: JsonValue,
  location: string,
  diagnostics: string[],
): GitRepoCheckConfig | null {
  if (!isRecord(value)) {
    diagnostics.push(`${location} must be an object`);

    return null;
  }

  pushUnknownKeyDiagnostics(diagnostics, value, CHECK_KEYS, location);

  const enabled = requiredBoolean(
    value.enabled,
    `${location}.enabled`,
    diagnostics,
  );

  const schedule = requiredString(
    value.schedule,
    `${location}.schedule`,
    diagnostics,
  );

  if (schedule && !validGitSchedule(schedule)) {
    diagnostics.push(
      `${location}.schedule must be a five-field cron expression or work`,
    );
  }

  return enabled === null || !schedule ? null : { enabled, schedule };
}

function pushDuplicateDiagnostics(
  diagnostics: string[],
  repositories: readonly GitManagedRepo[],
  key: "name" | "path" | "github",
): void {
  const seen = new Set<string>();

  for (const repo of repositories) {
    const value = repo[key];

    if (value === undefined) continue;

    if (seen.has(value))
      diagnostics.push(`Duplicate repository ${key}: ${value}`);
    seen.add(value);
  }
}

function pushDuplicateAliasDiagnostics(
  diagnostics: string[],
  repositories: readonly GitRepoShortcut[],
): void {
  const seen = new Set<string>();

  for (const repo of repositories) {
    for (const alias of repo.aliases) {
      if (seen.has(alias))
        diagnostics.push(`Duplicate repository alias: ${alias}`);
      seen.add(alias);
    }
  }
}

function validGitSchedule(schedule: string): boolean {
  return schedule === "work" || parseCronSchedule(schedule) !== null;
}

/** One cron(5) field's range and, for months and weekdays, its names. */
interface CronFieldSpec {
  readonly min: number;
  readonly max: number;
  /** Three-letter names, the first standing for `min`. */
  readonly names?: readonly string[];
}

const CRON_FIELDS: readonly CronFieldSpec[] = [
  { min: 0, max: 59 },
  { min: 0, max: 23 },
  { min: 1, max: 31 },
  {
    min: 1,
    max: 12,
    names: [
      "jan",
      "feb",
      "mar",
      "apr",
      "may",
      "jun",
      "jul",
      "aug",
      "sep",
      "oct",
      "nov",
      "dec",
    ],
  },
  // 0 and 7 are both Sunday.
  { min: 0, max: 7, names: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] },
];

/** A parsed five-field schedule: the values each field allows. */
interface CronSchedule {
  readonly minutes: ReadonlySet<number>;
  readonly hours: ReadonlySet<number>;
  readonly days: ReadonlySet<number>;
  readonly months: ReadonlySet<number>;
  readonly weekdays: ReadonlySet<number>;
  /** Both day fields are restricted, so either one matching is enough. */
  readonly eitherDay: boolean;
}

const CRON_ITEM = /^(\*|\?|[a-z0-9]+(?:-[a-z0-9]+)?)(?:\/([0-9]+))?$/i;

/** A field value as a number, from digits or a name; null when invalid. */
function cronValue(text: string, spec: CronFieldSpec): number | null {
  if (/^[0-9]+$/.test(text)) return Number(text);

  const index = spec.names?.indexOf(text.toLowerCase()) ?? -1;

  return index === -1 ? null : spec.min + index;
}

/** The values one field allows, or null when it isn't valid cron(5). */
function parseCronField(
  text: string,
  spec: CronFieldSpec,
): ReadonlySet<number> | null {
  const values = new Set<number>();

  for (const item of text.split(",")) {
    const match = CRON_ITEM.exec(item);

    if (!match) return null;
    const [, range = "", stepText] = match;
    const step = stepText === undefined ? 1 : Number(stepText);
    let start = spec.min;
    let end = spec.max;

    if (range !== "*" && range !== "?") {
      const [from = "", to] = range.split("-");
      const first = cronValue(from, spec);
      const last = to === undefined ? null : cronValue(to, spec);

      if (first === null || (to !== undefined && last === null)) return null;

      // A bare value with a step (`N/step`) runs from N through max.
      start = first;
      end = last ?? (stepText === undefined ? first : spec.max);
    }

    if (step < 1 || start < spec.min || end > spec.max || start > end)
      return null;

    for (let value = start; value <= end; value += step) values.add(value);
  }

  return values;
}

/** Parse a five-field cron(5) schedule, or return null when it isn't valid. */
function parseCronSchedule(schedule: string): CronSchedule | null {
  const parts = schedule.trim().split(/\s+/);

  if (parts.length !== CRON_FIELDS.length) return null;

  const fields = parts.map((part, index) => {
    const spec = CRON_FIELDS[index];

    return spec ? parseCronField(part, spec) : null;
  });

  const [minutes, hours, days, months, weekdays] = fields;

  if (!minutes || !hours || !days || !months || !weekdays) return null;

  const restricted = (part: string | undefined) =>
    part !== undefined && !part.startsWith("*") && !part.startsWith("?");

  return {
    minutes,
    hours,
    days,
    months,
    weekdays: weekdays.has(7) ? new Set([...weekdays, 0]) : weekdays,
    eitherDay: restricted(parts[2]) && restricted(parts[4]),
  };
}

/**
 * Whether `now` falls in a cron(5) schedule. As in cron, when both the day of
 * month and the weekday are restricted, either one matching is enough.
 */
function cronScheduleActive(schedule: string, now: Date): boolean {
  const cron = parseCronSchedule(schedule);

  if (!cron) return false;

  const day = cron.days.has(now.getDate());
  const weekday = cron.weekdays.has(now.getDay());

  return (
    cron.minutes.has(now.getMinutes()) &&
    cron.hours.has(now.getHours()) &&
    cron.months.has(now.getMonth() + 1) &&
    (cron.eitherDay ? day || weekday : day && weekday)
  );
}

/** Hosts a github.com remote can name, including SSH over the HTTPS port. */
const GITHUB_HOSTS = new Set([
  "github.com",
  "www.github.com",
  "ssh.github.com",
]);

/** `scheme://[user[:password]@]host[:port]/path` */
const REMOTE_URL =
  /^(?:ssh|git\+ssh|https?|git):\/\/(?:[^@/]*@)?([^/:]+)(?::\d+)?\/(.*)$/i;

/** scp-like `[user@]host:path` */
const REMOTE_SCP = /^(?:[^@/:]+@)?([^/:]+):(.*)$/;

/**
 * Normalise a GitHub remote URL or owner/repo string to an owner/repo slug.
 * Any github.com URL or scp-style remote counts, whatever its user, password
 * or port, since the commit guard relies on recognising every one.
 */
export function normalizeGitHubSlug(value: string): string | null {
  const trimmed = value.trim();
  const remote = REMOTE_URL.exec(trimmed) ?? REMOTE_SCP.exec(trimmed);

  if (remote && !GITHUB_HOSTS.has((remote[1] ?? "").toLowerCase())) return null;

  const slug = (remote ? (remote[2] ?? "") : trimmed)
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");

  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug) ? slug : null;
}

const formatError = formatCause;

const isRecord = isJsonObject;

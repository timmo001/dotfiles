import { Effect, FileSystem, Option, Schema } from "effect";
import { basename, relative, resolve } from "node:path";
import { isAgent } from "../lib/agent.js";
import {
  hcList,
  herdrAppList,
  type HcTerminalSummary,
  type HerdrAppSpace,
} from "../lib/hc.js";
import { Config } from "../services/Config.js";
import type { GitRepoShortcut } from "../services/GitConfig.js";
import { Search, type SearchKey } from "../services/Search.js";

/** Tracked repositories could not be read from private `dot-git.yml`. */
class ReposError extends Schema.TaggedError<ReposError>()("ReposError", {
  message: Schema.String,
}) {}

/** A Herdr space opened for a tracked repository. */
export interface TrackedRepoWorkspace {
  /** Herdr space ID. */
  readonly id: string;
  /** Space name. */
  readonly label: string;
  /** Whether this is the focused space. */
  readonly focused: boolean;
  /** Number of tabs in the space. */
  readonly tabCount: number;
  /** Number of panes in the space. */
  readonly paneCount: number;
  /** Aggregate agent status reported for the space. */
  readonly agentStatus: string;
  /** Folder the space is in, when known. */
  readonly checkoutPath: string | null;
  /** Whether that checkout is a linked worktree under `~/.herdr/worktrees`. */
  readonly linkedWorktree: boolean;
}

/** An agent running in a space opened for a tracked repository. */
export interface TrackedRepoAgent {
  /** Unique terminal name, when assigned. */
  readonly name: string | null;
  /** Detected agent kind, such as `opencode`. */
  readonly agent: string | null;
  /** Agent status snapshot; not proof that work has completed. */
  readonly status: string;
  /** Space containing the agent. */
  readonly workspaceId: string;
  /** Terminal address (`t7`). */
  readonly paneId: string;
  /** Whether the agent's space and tab are active. */
  readonly focused: boolean;
  /** Working directory, when known. */
  readonly cwd: string | null;
}

/** Live Herdr state for a tracked repository. */
export interface TrackedRepoHerdr {
  /** Whether any Herdr space is open for the repository. */
  readonly open: boolean;
  /** Spaces named for the repository or in its checkout/worktrees. */
  readonly workspaces: readonly TrackedRepoWorkspace[];
  /** Agents running in those spaces. */
  readonly agents: readonly TrackedRepoAgent[];
}

/** One tracked repository or shortcut from private `dot-git.yml`. */
export interface TrackedRepo {
  /** Picker label, also used as the Herdr space name. */
  readonly name: string;
  /** Absolute checkout path. */
  readonly path: string;
  /** GitHub `owner/repo` slug, or null for a path-only shortcut. */
  readonly github: string | null;
  /** Zsh shortcut aliases that open this repository. */
  readonly aliases: readonly string[];
  /** Whether the entry is a managed repository or a path-only shortcut. */
  readonly kind: "repository" | "shortcut";
  /** Whether the checkout path currently exists. */
  readonly exists: boolean;
  /** Whether this is the deepest tracked path containing the working directory. */
  readonly current: boolean;
  /** Live Herdr state, or null when Herdr could not be reached. */
  readonly herdr: TrackedRepoHerdr | null;
}

function isInside(path: string, cwd: string): boolean {
  const offset = relative(path, cwd);

  return offset === "" || (!offset.startsWith("..") && !offset.startsWith("/"));
}

/** Rank a repository against a query: 0 exact, 1 partial, undefined no match. */
function matchRank(repo: TrackedRepo, query: string): number | undefined {
  const needle = query.toLowerCase();

  const keys = [
    repo.name,
    ...repo.aliases,
    basename(repo.path),
    ...(repo.github ? [repo.github, repo.github.split("/")[1] ?? ""] : []),
  ].map((key) => key.toLowerCase());

  if (keys.includes(needle)) return 0;

  if ([...keys, repo.path.toLowerCase()].some((key) => key.includes(needle)))
    return 1;

  return undefined;
}

interface HerdrLiveSnapshot {
  readonly spaces: readonly HerdrAppSpace[];
  readonly terminals: readonly HcTerminalSummary[];
}

/** Read open spaces from `herdr-app` and live terminals from `hc`, if reachable. */
const herdrSnapshot = Effect.gen(function* () {
  const [app, core] = yield* Effect.all(
    [
      herdrAppList("2 seconds").pipe(Effect.option),
      hcList("2 seconds").pipe(Effect.option),
    ],
    { concurrency: 2 },
  );

  if (Option.isNone(app) && Option.isNone(core)) return undefined;

  return {
    spaces: Option.isSome(app)
      ? app.value.spaces.filter((space) => !space.machine)
      : [],
    terminals: Option.isSome(core)
      ? core.value.terminals.filter((t) => !t.address.includes("/"))
      : [],
  } satisfies HerdrLiveSnapshot;
}).pipe(Effect.withSpan("repos.herdrSnapshot"));

function aggregateStatus(
  statuses: readonly (string | null | undefined)[],
): string {
  for (const priority of ["blocked", "error", "working", "done", "idle"]) {
    if (statuses.includes(priority)) return priority;
  }

  return "unknown";
}

function repoHerdr(
  repo: Pick<TrackedRepo, "name" | "path">,
  snapshot: HerdrLiveSnapshot,
): TrackedRepoHerdr {
  const byAddress = new Map(
    snapshot.terminals.map((terminal) => [terminal.address, terminal]),
  );

  const workspaces: TrackedRepoWorkspace[] = [];
  const agents: TrackedRepoAgent[] = [];

  for (const space of snapshot.spaces) {
    const folder = space.folder ?? null;

    const isLinked =
      folder !== null &&
      folder.includes("/.herdr/worktrees/") &&
      folder.includes(`/${basename(repo.path)}/`);

    if (space.name !== repo.name && folder !== repo.path && !isLinked) continue;

    const terminals = space.tabs.flatMap((tab) =>
      tab.terminals.map((term) => ({ tab, term })),
    );

    const statuses = terminals.map(
      ({ term }) => term.status ?? byAddress.get(term.terminal)?.status,
    );

    workspaces.push({
      id: space.id,
      label: space.name,
      focused: space.active,
      tabCount: space.tabs.length,
      paneCount: terminals.length,
      agentStatus: aggregateStatus(statuses),
      checkoutPath: folder,
      linkedWorktree: isLinked,
    });

    for (const { tab, term } of terminals) {
      const summary = byAddress.get(term.terminal);
      const kind = term.app ?? summary?.agent ?? null;

      if (!kind || kind === "zsh" || kind === "bash" || kind === "sh") continue;

      agents.push({
        name: term.name ?? summary?.name ?? null,
        agent: kind,
        status: term.status ?? summary?.status ?? "unknown",
        workspaceId: space.id,
        paneId: term.terminal,
        focused: space.active && tab.active,
        cwd: summary?.cwd ?? folder,
      });
    }
  }

  return { open: workspaces.length > 0, workspaces, agents };
}

/** Searchable fields with their weight in fuzzy search ranking. */
const SEARCH_KEYS = [
  { name: "name", weight: 1, getFn: (repo: TrackedRepo) => repo.name },
  { name: "alias", weight: 1, getFn: (repo: TrackedRepo) => repo.aliases },
  {
    name: "repo",
    weight: 1,
    getFn: (repo: TrackedRepo) => repo.github?.split("/")[1],
  },
  { name: "github", weight: 0.9, getFn: (repo: TrackedRepo) => repo.github },
  {
    name: "directory",
    weight: 0.9,
    getFn: (repo: TrackedRepo) => basename(repo.path),
  },
  {
    name: "path",
    weight: 0.5,
    getFn: (repo: TrackedRepo) => repo.path.split("/").filter(Boolean),
  },
] as const satisfies readonly SearchKey<TrackedRepo>[];

/** Name of a field that matched a fuzzy search term. */
export type SearchField = (typeof SEARCH_KEYS)[number]["name"];

/** A tracked repository ranked by fuzzy search. */
export interface TrackedRepoMatch extends TrackedRepo {
  /** Relevance from 1 to 100; higher is closer. */
  readonly score: number;
  /** Fields that matched the query. */
  readonly matched: readonly SearchField[];
}

function renderTable(repos: readonly TrackedRepo[]): string {
  const width = Math.max(...repos.map((repo) => repo.name.length));

  return repos
    .map((repo) => {
      const agents = repo.herdr?.agents.length ?? 0;

      const notes = [
        repo.github,
        repo.current ? "current" : null,
        repo.exists ? null : "missing",
        repo.herdr?.open ? "open in Herdr" : null,
        agents > 0 ? `${agents} agent${agents === 1 ? "" : "s"}` : null,
      ].filter((note) => note !== null);

      return `${repo.name.padEnd(width)}  ${repo.path}${notes.length ? `  (${notes.join(", ")})` : ""}`;
    })
    .join("\n");
}

/** Load tracked repositories and shortcuts from private `dot-git.yml`. */
export const loadTracked = Effect.gen(function* () {
  const config = yield* Config;
  const fs = yield* FileSystem.FileSystem;

  if (!config.canUsePrivate)
    return yield* new ReposError({
      message: `Tracked repositories are unavailable: ${config.privateReason}`,
    });

  if (!config.gitConfig.present)
    return yield* new ReposError({
      message: `No tracked repositories: ${config.gitConfig.filePath} is missing`,
    });

  if (!config.gitConfig.valid)
    return yield* new ReposError({
      message: config.gitConfig.diagnostics.join("; "),
    });

  const cwd = resolve(process.cwd());

  const currentPath = [
    ...config.gitConfig.repositories,
    ...config.gitConfig.shortcuts,
  ]
    .flatMap((entry) => (isInside(entry.path, cwd) ? [entry.path] : []))
    .sort((a, b) => b.length - a.length)[0];

  const entries: readonly (readonly [GitRepoShortcut, string | null])[] = [
    ...config.gitConfig.repositories.map(
      (repo) => [repo, repo.github ?? null] as const,
    ),
    ...config.gitConfig.shortcuts.map((shortcut) => [shortcut, null] as const),
  ];

  return yield* Effect.forEach(entries, ([entry, github]) =>
    fs.exists(entry.path).pipe(
      Effect.orElseSucceed(() => false),
      Effect.map((exists): TrackedRepo => ({
        name: entry.name,
        path: entry.path,
        github,
        aliases: entry.aliases,
        kind: github === null ? "shortcut" : "repository",
        exists,
        current: entry.path === currentPath,
        herdr: null,
      })),
    ),
  );
}).pipe(Effect.withSpan("repos.loadTracked"));

/** Attach live Herdr state and print JSON or a table; exit 1 when empty. */
const printRepos = Effect.fn("repos.print")(function* (
  selected: readonly TrackedRepo[],
  options: {
    readonly query?: string;
    readonly json: boolean;
    /** Keep only repositories with an open Herdr space. */
    readonly open?: boolean;
    /** Search output: JSON becomes `{ results, hint }`, with the hint also after the table. */
    readonly search?: { readonly hint: string | undefined };
  },
) {
  const snapshot = selected.length > 0 ? yield* herdrSnapshot : undefined;

  if (options.open && selected.length > 0 && !snapshot)
    return yield* new ReposError({
      message: "Cannot list open repositories: Herdr is unreachable",
    });

  const attached = snapshot
    ? selected.map((repo) => ({ ...repo, herdr: repoHerdr(repo, snapshot) }))
    : selected;

  const result = options.open
    ? attached.filter((repo) => repo.herdr?.open)
    : attached;

  const hint = options.search?.hint;

  if (options.json || isAgent())
    process.stdout.write(
      `${JSON.stringify(options.search ? { results: result, hint } : result)}\n`,
    );
  else if (result.length > 0)
    process.stdout.write(
      `${renderTable(result)}\n${hint ? `\n${hint}\n` : ""}`,
    );

  if (options.query !== undefined && selected.length === 0) {
    process.stderr.write(`No tracked repository matches "${options.query}"\n`);
    process.exitCode = 1;
  }
});

/**
 * List tracked repositories and shortcuts from private `dot-git.yml` with
 * their live Herdr spaces and agents, optionally filtered by a name,
 * alias, GitHub slug or path query. `open` keeps only repositories with an
 * open Herdr space. Prints JSON with `--json` or under an AI agent, and
 * exits 1 when a query matches nothing.
 */
export const repos = Effect.fn("repos")(function* (options: {
  readonly query?: string;
  readonly json: boolean;
  readonly open: boolean;
}) {
  const tracked = yield* loadTracked;
  const query = options.query?.trim() || undefined;

  const selected = query
    ? tracked
        .flatMap((repo) => {
          const rank = matchRank(repo, query);

          return rank === undefined ? [] : [{ repo, rank }];
        })
        .sort((a, b) => a.rank - b.rank)
        .map(({ repo }) => repo)
    : tracked;

  yield* printRepos(selected, {
    query,
    json: options.json,
    open: options.open,
  });
});

/**
 * Fuzzy-search tracked repositories by name, alias, GitHub repository name
 * and slug, directory and path through {@link Search}. Every query word must
 * match; results are ranked by score with the fields that matched.
 */
export const searchRepos = Effect.fn("repos.search")(function* (options: {
  readonly query: string;
  readonly limit?: number;
  readonly all: boolean;
  readonly json: boolean;
}) {
  const tracked = yield* loadTracked;
  const search = yield* Search;

  const { results, total } = yield* search
    .fuzzy({
      items: tracked,
      query: options.query,
      keys: SEARCH_KEYS,
      overrides: { limit: options.all ? Infinity : options.limit },
    })
    .pipe(
      Effect.catchTag("SearchQueryEmpty", () =>
        Effect.fail(new ReposError({ message: "Search query is empty" })),
      ),
    );

  const ranked = results.map(({ item, score, matched }): TrackedRepoMatch => ({
    ...item,
    score,
    matched,
  }));

  yield* printRepos(ranked, {
    query: options.query,
    json: options.json,
    search: {
      hint:
        total > ranked.length
          ? `Showing ${ranked.length} of ${total} matches; use --limit ${total} or --all to see them all`
          : undefined,
    },
  });
});

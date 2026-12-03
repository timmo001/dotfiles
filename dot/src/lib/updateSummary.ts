import { Effect } from "effect";
import { OutputLog } from "../services/OutputLog.js";
import { cliStyler } from "./ansi.js";
import { gitOutput } from "./git.js";
import { completedIn, plural } from "./runSummary.js";
import { renderTable, type Cell, type Row } from "./table.js";
import type { CommandExecutor } from "../services/CommandExecutor.js";
import type { LogLevel } from "../services/OutputLog.js";
import type { Styler } from "./ansi.js";

/** Most commits listed per repository before the rest are counted. */
const MAX_COMMITS = 15;

/** Most changed files listed per repository before the rest are counted. */
const MAX_FILES = 50;

/** A repository moved by `dot update`, with the revisions to compare. */
export interface UpdatedRepo {
  /** Repository display name. */
  readonly name: string;
  /** Repository checkout path. */
  readonly path: string;
  /** Revision before the pull, or `ORIG_HEAD` when pulled before a restart. */
  readonly from: string;
  /** Revision after the pull, or `HEAD` when pulled before a restart. */
  readonly to: string;
}

/** A mise tool version, including any backend prefix such as `npm:`. */
interface MiseToolVersion {
  /** mise tool name. */
  readonly tool: string;
  /** Installed or pruned version. */
  readonly version: string;
}

/** A mise tool version changed by `dot update` for the global mise config. */
export type MiseToolChange =
  | (MiseToolVersion & { readonly change: "installed" | "removed" })
  | (MiseToolVersion & {
      readonly change: "updated";
      /** Newest version installed before the update. */
      readonly previous: string;
    });

/** One stage outcome in the `dot update` recap. */
export interface RecapEntry {
  /** Whether the stage did work, was skipped, or needs attention. */
  readonly status: "done" | "skip" | "warn";
  /** Sentence-case description of the outcome. */
  readonly message: string;
  /** Whether the work is out of the ordinary for a run, shown in bold. */
  readonly notable?: boolean;
  /** The `dot up` stage it came from, grouping the recap table. */
  readonly stage?: string;
}

/** Tag recap entries with the `dot up` stage they came from. */
export const withStage =
  (stage: string) =>
  (entry: RecapEntry): RecapEntry => ({ ...entry, stage });

/** A recap entry for a stage that did routine work. */
export const done = (message: string): RecapEntry => ({
  status: "done",
  message,
});

/** A recap entry for a stage that did work most runs do not, such as pulling changes. */
export const notable = (message: string): RecapEntry => ({
  status: "done",
  message,
  notable: true,
});

/** A recap entry's message: bold when the work was notable, dimmed when routine. */
export const recapMessage = (entry: RecapEntry, style: Styler): string =>
  entry.notable ? style.label(entry.message) : style.dim(entry.message);

/** A recap entry for a stage that was skipped. */
export const skip = (message: string): RecapEntry => ({
  status: "skip",
  message,
});

/** A recap entry for a stage that needs attention. */
export const warn = (message: string): RecapEntry => ({
  status: "warn",
  message,
});

/** A recap entry as a table row: its status mark and message. */
const recapRow = (entry: RecapEntry, style: Styler): Row => {
  const message = (paint: (text: string) => string): Cell => ({
    text: entry.message,
    paint,
  });

  const cells = ((): Row["cells"] => {
    switch (entry.status) {
      case "done":
        return [
          { text: "✓", paint: style.success },
          message(entry.notable ? style.label : style.dim),
        ];
      case "skip":
        return [{ text: "○", paint: style.dim }, message(style.dim)];
      case "warn":
        return [{ text: "!", paint: style.warn }, message(style.warn)];
    }
  })();

  return entry.stage === undefined ? { cells } : { group: entry.stage, cells };
};

interface Commit {
  readonly sha: string;
  readonly subject: string;
}

/** One changed file with its status letter and line counts. */
export interface FileChange {
  /** `git --name-status` letter, such as `A`, `M` or `D`. */
  readonly status: string;
  /** Repository-relative path. */
  readonly path: string;
  /** Added lines, or null for binary files. */
  readonly added: number | null;
  /** Deleted lines, or null for binary files. */
  readonly deleted: number | null;
}

interface RepoChanges {
  readonly from: string;
  readonly to: string;
  readonly commits: readonly Commit[];
  readonly files: readonly FileChange[];
}

const lines = (output: string): string[] =>
  output.split("\n").filter((line) => line.trim() !== "");

const parseCount = (value: string | undefined): number | null =>
  value === undefined || value === "-" ? null : Number(value);

/**
 * Read changed files with their status and line counts. `command` is the git
 * subcommand and its options (such as `["diff"]` or `["show", "--format="]`),
 * and `revisions` the revisions to compare.
 */
export const readFileChanges = (
  cwd: string,
  command: readonly string[],
  revisions: readonly string[],
) =>
  Effect.gen(function* () {
    const git = (format: string) =>
      gitOutput([...command, format, "--no-renames", ...revisions], { cwd });

    const counts = new Map(
      lines(yield* git("--numstat")).map((line) => {
        const [added, deleted, ...path] = line.split("\t");

        return [
          path.join("\t"),
          { added: parseCount(added), deleted: parseCount(deleted) },
        ] as const;
      }),
    );

    return lines(yield* git("--name-status")).map((line): FileChange => {
      const [status = "?", ...rest] = line.split("\t");
      const path = rest.join("\t");
      const count = counts.get(path);

      return {
        status,
        path,
        added: count?.added ?? null,
        deleted: count?.deleted ?? null,
      };
    });
  });

const readChanges = (repo: UpdatedRepo) =>
  Effect.gen(function* () {
    const git = (args: readonly string[]) =>
      gitOutput(args, { cwd: repo.path });

    const short = (rev: string) =>
      git(["rev-parse", "--short", rev]).pipe(Effect.map((sha) => sha.trim()));

    const from = yield* short(repo.from);
    const to = yield* short(repo.to);

    const commits = lines(
      yield* git([
        "log",
        "--no-decorate",
        "--format=%h%x09%s",
        `${repo.from}..${repo.to}`,
      ]),
    ).map((line): Commit => {
      const [sha = "", ...subject] = line.split("\t");

      return { sha, subject: subject.join("\t") };
    });

    const files = yield* readFileChanges(
      repo.path,
      ["diff"],
      [repo.from, repo.to],
    );

    return { from, to, commits, files } satisfies RepoChanges;
  });

const statusCell = (style: Styler, status: string): Cell => {
  switch (status) {
    case "A":
      return { text: status, paint: style.success };
    case "D":
      return { text: status, paint: style.error };
    case "M":
      return { text: status, paint: style.warn };
    default:
      return { text: status, paint: style.accent };
  }
};

/** Colour `+n` green and `-n` red, and the other words with `other`. */
const paintCounts =
  (style: Styler, other: (text: string) => string = String) =>
  (text: string) =>
    text
      .split(" ")
      .map((part) =>
        /^\+\d+$/.test(part)
          ? style.success(part)
          : /^-\d+$/.test(part)
            ? style.error(part)
            : part === ""
              ? part
              : other(part),
      )
      .join(" ");

const lineCounts = (style: Styler, file: FileChange): Cell => {
  if (file.added === null || file.deleted === null)
    return { text: "binary", paint: style.dim };

  return {
    text: [
      file.added > 0 ? `+${file.added}` : "",
      file.deleted > 0 ? `-${file.deleted}` : "",
    ]
      .filter(Boolean)
      .join(" "),
    paint: paintCounts(style),
  };
};

/** Matches a Conventional Commits prefix such as `fix(dot)!: `. */
const CONVENTIONAL_PREFIX = /^(\w+)(\([^)]*\))?(!)?: /;

/** Colour a commit subject's Conventional Commits type, scope, and break marker. */
const commitSubject = (style: Styler, subject: string): string => {
  const match = CONVENTIONAL_PREFIX.exec(subject);

  if (!match) return subject;
  const [prefix, type = "", scope = "", breaking = ""] = match;

  return `${style.accent(type)}${style.dim(scope)}${style.error(breaking)}${style.dim(":")} ${subject.slice(prefix.length)}`;
};

/** A repository's table title: its name, range, and commit, file and line counts. */
const repoTitle = (style: Styler, name: string, changes: RepoChanges): Cell => {
  const added = changes.files.reduce((sum, file) => sum + (file.added ?? 0), 0);

  const deleted = changes.files.reduce(
    (sum, file) => sum + (file.deleted ?? 0),
    0,
  );

  const stats = [
    `${changes.from} -> ${changes.to}`,
    plural(changes.commits.length, "commit"),
    plural(changes.files.length, "file"),
    `+${added} -${deleted}`,
  ].join(" · ");

  return {
    text: `${name}  ${stats}`,
    paint: (text) =>
      text.startsWith(name)
        ? `${style.label(style.accent(name))}${paintCounts(style, style.dim)(text.slice(name.length))}`
        : style.label(style.accent(text)),
  };
};

/** Receives one summary line at its log level. */
type SummaryLine = (
  level: Exclude<LogLevel, "error">,
  message: string,
) => Effect.Effect<void>;

const renderRepoChanges = (
  repo: UpdatedRepo,
  style: Styler,
  line: SummaryLine,
) =>
  Effect.gen(function* () {
    const changes = yield* readChanges(repo).pipe(
      Effect.orElseSucceed(() => null),
    );

    if (!changes) {
      yield* line("info", style.label(style.accent(repo.name)));
      yield* line("warn", `Could not read changes for ${repo.name}`);

      return;
    }

    const more = (count: number): Row["cells"] => [
      "",
      { text: `...and ${count} more`, paint: style.dim },
      "",
    ];

    const commits: Row[] = changes.commits
      .slice(0, MAX_COMMITS)
      .map((commit) => ({
        cells: [
          { text: commit.sha, paint: style.warn },
          {
            text: commit.subject,
            paint: (text) => commitSubject(style, text),
          },
          "",
        ],
      }));

    if (changes.commits.length > MAX_COMMITS)
      commits.push({ cells: more(changes.commits.length - MAX_COMMITS) });

    const files: Row[] = changes.files
      .slice(0, MAX_FILES)
      .map((file, index) => ({
        rule: index === 0,
        cells: [
          statusCell(style, file.status),
          { text: file.path },
          lineCounts(style, file),
        ],
      }));

    if (changes.files.length > MAX_FILES)
      files.push({ cells: more(changes.files.length - MAX_FILES) });

    const title = repoTitle(style, repo.name, changes);

    if (commits.length === 0 && files.length === 0) {
      yield* line("info", title.paint?.(title.text) ?? title.text);

      return;
    }

    for (const text of renderTable({
      title,
      columns: [{}, { flex: true }, { align: "right" }],
      rows: [...commits, ...files],
      style,
    }))
      yield* line("info", text);
  });

/** Merge repeated pulls of one repository into a single range. */
const mergeUpdatedRepos = (
  repos: readonly UpdatedRepo[],
): readonly UpdatedRepo[] => {
  const merged = new Map<string, UpdatedRepo>();

  for (const repo of repos) {
    const existing = merged.get(repo.path);
    merged.set(repo.path, existing ? { ...existing, to: repo.to } : repo);
  }

  return [...merged.values()];
};

const miseToolRow = (style: Styler, tool: MiseToolChange): Row => {
  const name: Cell = { text: tool.tool, paint: style.accent };

  switch (tool.change) {
    case "installed":
      return {
        cells: [
          name,
          { text: "installed", paint: style.success },
          "",
          { text: tool.version, paint: style.success },
        ],
      };
    case "updated":
      return {
        cells: [
          name,
          { text: "updated", paint: style.warn },
          { text: tool.previous, paint: style.warn },
          { text: tool.version, paint: style.success },
        ],
      };
    case "removed":
      return {
        cells: [
          name,
          { text: "removed", paint: style.error },
          tool.version,
          "",
        ],
      };
  }
};

const renderMiseTools = (
  tools: readonly MiseToolChange[],
  style: Styler,
  line: SummaryLine,
) =>
  Effect.gen(function* () {
    if (tools.length === 0) return;

    yield* line("info", "");

    for (const text of renderTable({
      title: `Mise tools (${tools.length})`,
      columns: [
        { header: "Tool", flex: true },
        { header: "Change" },
        { header: "From", flex: true },
        { header: "To", flex: true },
      ],
      rows: tools.map((tool) => miseToolRow(style, tool)),
      style,
    }))
      yield* line("info", text);
  });

const renderUpdateSummary = (
  updated: readonly UpdatedRepo[],
  miseTools: readonly MiseToolChange[],
  actions: readonly RecapEntry[],
  startedAt: number,
  line: SummaryLine,
) =>
  Effect.gen(function* () {
    const style = cliStyler();
    const repos = mergeUpdatedRepos(updated);

    yield* line("section", "Summary");

    for (const [index, repo] of repos.entries()) {
      if (index > 0) yield* line("info", "");
      yield* renderRepoChanges(repo, style, line);
    }

    yield* renderMiseTools(miseTools, style, line);

    if (actions.length > 0) {
      if (repos.length > 0 || miseTools.length > 0) yield* line("info", "");

      for (const text of renderTable({
        title: "Recap",
        columns: [{}, { flex: true }],
        rows: actions.map((entry) => recapRow(entry, style)),
        style,
      }))
        yield* line("info", text);
    }

    const warnings = actions.filter((entry) => entry.status === "warn").length;

    if (warnings > 0)
      yield* line(
        "warn",
        `${plural(warnings, "step")} ${warnings === 1 ? "needs" : "need"} attention`,
      );

    yield* line("info", "");
    yield* line("info", yield* completedIn(startedAt));
  });

/** Log the commits and changed files pulled into each updated repository. */
export function logRepoChanges(
  updated: readonly UpdatedRepo[],
): Effect.Effect<void, never, OutputLog | CommandExecutor> {
  return Effect.gen(function* () {
    const log = yield* OutputLog;
    const style = cliStyler();

    for (const repo of mergeUpdatedRepos(updated)) {
      yield* log.info("");
      yield* renderRepoChanges(repo, style, (level, message) =>
        log[level](message),
      );
    }
  });
}

/**
 * Log the repositories updated, mise tool changes, and workflow actions
 * completed by `dot update`, with the commits and changed files pulled into
 * each repository, and the time elapsed since `startedAt` (epoch ms).
 */
export function logUpdateSummary(
  updated: readonly UpdatedRepo[],
  miseTools: readonly MiseToolChange[],
  actions: readonly RecapEntry[],
  startedAt: number,
): Effect.Effect<void, never, OutputLog | CommandExecutor> {
  return Effect.gen(function* () {
    const log = yield* OutputLog;

    yield* renderUpdateSummary(
      updated,
      miseTools,
      actions,
      startedAt,
      (level, message) => log[level](message),
    );
  });
}

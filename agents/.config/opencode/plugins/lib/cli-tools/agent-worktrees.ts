/**
 * @file Which linked worktrees agents made: one in a folder agents work in, or one marked in git's own folder for
 * it, which goes when the worktree goes. Also reads what a shell line does to worktrees.
 */
import { existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isBuildOutput } from "./build-output";

/** A word the shell takes as it is, or with only a leading `~` to expand. */
const WORD = /'[^'\n]*'|"[^"$`\\\n]*"|[\w./@:+,=~-]+/.source;
export const REDIRECT = /[ \t]*(?:2>&1|[12]?>[ \t]*\/dev\/null)/;
export const TRAILING_REDIRECTS = new RegExp(`(?:${REDIRECT.source})+$`);

export const home = () => process.env.HOME ?? homedir();

/** git's output, or undefined when it fails or `until` comes first. It never blocks. */
const git = async (until: number, directory: string, args: readonly string[]): Promise<string | undefined> => {
  const left = until - Date.now();

  if (left <= 0) return undefined;

  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(?:DIR|WORK_TREE|COMMON_DIR)$/.test(name)));
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const child = Bun.spawn(["git", "-C", directory, "-c", "core.fsmonitor=false", ...args], {
      env,
      stdout: "pipe",
      stderr: "ignore",
    });

    // Waited on separately: anything git started can hold its output open after it is killed.
    const late = new Promise<undefined>((done) => {
      timer = setTimeout(() => {
        child.kill("SIGKILL");
        done(undefined);
      }, left);
    });

    const read = Promise.all([new Response(child.stdout).text(), child.exited]).then(([output, code]) =>
      code === 0 ? output.trim() : undefined,
    );

    return await Promise.race([read, late]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
};

/** Where a plain word points from `from`, or undefined for one that could be read more than one way. */
const place = (from: string, raw: string, value: string): string | undefined => {
  if (value === "" || value.split("/").includes("..") || raw.startsWith("=")) return undefined;

  if (!raw.startsWith("~")) return resolve(from, value);

  return raw === "~" || raw.startsWith("~/") ? join(home(), value.slice(1)) : undefined;
};

const MARK = "made-by-agent";

/** Outweighs the folder a worktree is in. */
const NOT_MADE = "not-made-by-agent";

/**
 * How long git gets for one line's questions before they count as unanswered. A busy server hears back late,
 * however quick git was, and a prompt costs far more than the wait. The plugin waits longer than this for a verdict.
 */
const PATIENCE = 30_000;

const folders = (): readonly string[] => [
  "/tmp/opencode",
  ...[".cache/agent-scratch", ".cache/upkeep/scratch", ".cache/upkeep/worktrees", "repos/upkeep-worktrees"].map((path) => join(home(), path)),
];

const linkTarget = (path: string): string | undefined => {
  try {
    return readlinkSync(path);
  } catch {
    return undefined;
  }
};

/**
 * Where the system takes the absolute `path`, whether or not it's there: each link is followed as it's met, so a
 * `..` after one goes up from where the link leads, which `resolve` and `join` don't.
 */
const real = (path: string): string => {
  const parts = path.split("/");
  let at = "/";
  let links = 0;

  for (let part = parts.shift(); part !== undefined; part = parts.shift()) {
    if (part === "" || part === ".") continue;

    if (part === "..") {
      at = dirname(at);
      continue;
    }

    const target = linkTarget(join(at, part));

    if (target === undefined) {
      at = join(at, part);
      continue;
    }

    // A loop, which git fails on too.
    if (++links > 40) return path;

    if (target.startsWith("/")) at = "/";

    parts.unshift(...target.split("/"));
  }

  return at;
};

/** Where git takes `path` from `from`. */
export const lands = (from: string, path: string): string => real(path.startsWith("/") ? path : `${from}/${path}`);

const isDirectory = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const inAgentFolder = (path: string) => folders().some((folder) => real(path).startsWith(`${real(folder)}/`));

const text = (path: string): string | undefined => {
  try {
    // Reading a pipe would never end.
    return statSync(path).isFile() ? readFileSync(path, "utf8").trim() : undefined;
  } catch {
    return undefined;
  }
};

/** Git's folder for the worktree at `path`, as its `.git` file says. */
const pointedAt = (path: string): string | undefined => {
  const pointer = text(join(path, ".git"))?.match(/^gitdir: (.+)$/)?.[1];

  return pointer === undefined ? undefined : real(resolve(path, pointer));
};

/** Where git has the worktree of one of its folders. */
const recordedAt = (folder: string): string | undefined => {
  const back = text(join(folder, "gitdir"));

  return back === undefined ? undefined : dirname(real(resolve(folder, back)));
};

/** Git's folder for the linked worktree at `path`, when each points at the other. */
const gitFolder = (path: string): string | undefined => {
  const folder = pointedAt(real(path));

  return folder !== undefined && recordedAt(folder) === real(path) ? folder : undefined;
};

/** Tied to the folder it was written in, so a copy of a mark says nothing. */
const markText = (folder: string) => `${folder}\n${statSync(folder).ino}`;

const marked = (folder: string) => text(join(folder, MARK)) === markText(folder);

export const agentMade = (path: string): boolean => {
  try {
    const at = realpathSync(path);
    const folder = gitFolder(at);

    if (folder === undefined) return false;

    // Removing a worktree takes any others inside it too.
    const inside = readdirSync(dirname(folder))
      .map((name) => recordedAt(join(dirname(folder), name)))
      .filter((other) => other?.startsWith(`${at}/`));

    return (
      !existsSync(join(folder, NOT_MADE)) &&
      inside.every((other) => other !== undefined && agentMade(other)) &&
      (inAgentFolder(at) || marked(folder))
    );
  } catch {
    return false;
  }
};

/** Whether the repository found at `path`, inside the worktree with git's folder `outer`, is an agent's. */
const agentsRepository = (path: string, pointer: boolean, outer: string | undefined): boolean => {
  if (!pointer) return inAgentFolder(path);

  // A submodule's repository is in the worktree's own folder, and is judged with the worktree.
  if (outer !== undefined && pointedAt(path)?.startsWith(`${outer}/modules/`) === true) return true;

  // One git can no longer follow back, as when a folder above it moved, can't be told apart.
  return agentMade(path);
};

/**
 * The repositories inside the worktree at `top` that agents didn't make, at any depth: clones, bare ones and
 * worktrees of any repository, which removing `top` takes whole. Each is relative to `top`, ending in a slash.
 * Build output isn't looked in. `every` lists agents' ones too.
 */
export const theirRepositories = async (top: string, every = false): Promise<readonly string[]> => {
  const outer = pointedAt(top);
  const found: string[] = [];

  const look = async (relative: string): Promise<void> => {
    const directory = join(top, relative);

    const entries = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) =>
      error.code === "ENOENT" ? [] : undefined,
    );

    // One that can't be looked in might hold anything.
    if (entries === undefined) {
      found.push(relative === "" ? "./" : relative);

      return;
    }

    const names = new Set(entries.map((entry) => entry.name));
    const dotGit = relative === "" ? undefined : entries.find((entry) => entry.name === ".git");
    const bare = relative !== "" && dotGit === undefined && names.has("HEAD") && names.has("objects") && names.has("refs");

    if ((dotGit !== undefined || bare) && (every || !agentsRepository(directory, dotGit?.isFile() === true, outer)))
      found.push(relative);

    if (bare) return;

    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && entry.name !== ".git")
        .map((entry) => `${relative}${entry.name}/`)
        .filter((below) => !isBuildOutput(below))
        .map(look),
    );
  };

  await look("");

  return found.sort();
};

export const markAgentMade = (path: string): void => {
  try {
    const folder = gitFolder(path);

    if (folder !== undefined) writeFileSync(join(folder, MARK), markText(folder));
  } catch {
    // A worktree without a mark counts as not made by an agent.
  }
};

const unquoted = (word: string) => (/^['"]/.test(word) ? word.slice(1, -1) : word);

/** A lone `-` is a path. */
const isOption = (word: string) => /^-./.test(unquoted(word));

/** After this, git takes every word as a path, however it's spelt. */
const endsOptions = (word: string) => /^--(?:end-of-options)?$/.test(unquoted(word));

/** Where a plain word points from `from`, or undefined for one that can't be told. */
const placed = (from: string | undefined, raw: string): string | undefined => {
  const value = unquoted(raw);
  const anchored = value.startsWith("/") || raw.startsWith("~");

  return anchored || from !== undefined ? place(from ?? "/", raw, value) : undefined;
};

/** Where a path in a `git` command's words lands from `from`, `..` and links included. A `cd` is the shell's. */
const landed = (from: string | undefined, raw: string): string | undefined => {
  const value = unquoted(raw);

  if (value === "" || raw.startsWith("=")) return undefined;

  if (raw.startsWith("~")) return raw === "~" || raw.startsWith("~/") ? real(`${home()}${value.slice(1)}`) : undefined;

  if (value.startsWith("/")) return real(value);

  return from === undefined ? undefined : lands(real(from), value);
};

/**
 * Where the line's own `git worktree add`s would put worktrees that aren't there yet. Variables, scripts and
 * wrapped commands aren't read.
 */
export const newWorktrees = (line: string, directory: string): readonly string[] => {
  let cwd = directory;
  const targets: string[] = [];

  for (const part of line.split(/&&|\|\||;|\||\n/)) {
    const words = part.match(new RegExp(WORD, "g")) ?? [];

    if (words[0] === "cd") {
      const to = placed(cwd, words[1] ?? "") ?? resolve(real(cwd), unquoted(words[1] ?? ""));

      if (!existsSync(to)) break;

      cwd = to;
    }

    if (words[0] !== "git") continue;

    let at: string | undefined = cwd;
    let index = 1;

    for (; words[index] === "-C"; index += 2) at = landed(at, words[index + 1] ?? "");

    if (at === undefined || words[index] !== "worktree" || words[index + 1] !== "add") continue;

    let ended = false;

    for (index += 2; index < words.length; index += 1) {
      const word = words[index] ?? "";

      if (!ended && isOption(word)) {
        ended = endsOptions(word);

        // `-b`, `-B` and `--reason`, bundled or shortened as git takes them, have the next word as their value.
        if (/^(?:-[dfq]*[bB]|--rea(?:s(?:on?)?)?)$/.test(unquoted(word))) index += 1;
      } else {
        const target = landed(at, word);

        if (target !== undefined && gitFolder(target) === undefined) targets.push(target);
        break;
      }
    }
  }

  return targets;
};

/** Where a git command's subcommand is in its words, past git's own options. */
const subcommandAt = (args: readonly { readonly value: string }[]): number => {
  let index = 0;

  while (args[index]?.value.startsWith("-") === true)
    index += /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(args[index]?.value ?? "") ? 2 : 1;

  return index;
};

/** The word after `worktree` in a git command's words, past git's own options. */
export const worktreeVerb = <W extends { readonly value: string }>(args: readonly W[]): W | undefined => {
  const index = subcommandAt(args);

  return args[index]?.value === "worktree" ? args[index + 1] : undefined;
};

/** Whether a command's words are a `git worktree` that removes or moves one, or could be. */
export const changesWorktrees = (
  program: string,
  args: readonly { readonly value: string; readonly plain: boolean }[],
): boolean => {
  if (program !== "git") return false;

  const index = subcommandAt(args);
  const sub = args[index + 1];
  const changes = sub !== undefined && /^(?:remove|move|repair)$/.test(sub.value);

  // One in a variable could be `worktree` too.
  if (args[index]?.plain === false) return changes;

  return args[index]?.value === "worktree" && sub !== undefined && (!sub.plain || changes);
};

const TOOL = "the worktree_remove tool (`tools.git.worktree_remove` through execute)";
const FORCED = `A forced \`git worktree remove\` copies nothing first. Use ${TOOL}, which does.`;
const LOOSE = `This worktree has commits that no branch, tag or remote holds, and git would drop them. Use ${TOOL}, which keeps them for 30 days.`;

/** Why a removal that would lose work no agent made is refused. */
export const THEIRS = (paths: readonly string[]) =>
  `Nothing was removed: ${paths.join(" and ")} would lose work that no agent made. Leave it where it is and say so in your report. Don't delete it another way.`;

/** Why a removal git didn't answer about in time is refused. */
export const UNANSWERED = `Nothing was removed: git took too long to say what this would lose. Try again in a minute, or use ${TOOL}.`;

const UNREADABLE = `Which worktree this changes can't be read. Run it on its own as \`git -C <repository> worktree remove <path>\` (or \`move\`, \`repair\`), with each path written out and no \`..\` in a removal, or remove it with ${TOOL}.`;

const STEP = new RegExp(`^((?:${WORD})(?:[ \\t]+(?:${WORD}))*)(?:${REDIRECT.source})*$`);

interface Step {
  readonly cwd: string | undefined;
  readonly sub: string;
  readonly args: readonly string[];
}

/** The line's `git worktree` commands and where each runs, or undefined unless it holds nothing else but `cd`s. */
const readSteps = (line: string, directory: string | undefined): readonly Step[] | undefined => {
  let cwd = directory;
  const steps: Step[] = [];

  for (const part of line.split(/&&|;|\n/)) {
    if (part.trim() === "") continue;

    const words = STEP.exec(part.trim())?.[1]?.match(new RegExp(WORD, "g"));

    if (words === null || words === undefined) return undefined;

    if (words[0] === "cd" && words.length === 2) {
      cwd = placed(cwd, words[1] ?? "");

      if (cwd === undefined || !existsSync(cwd)) return undefined;

      continue;
    }

    let at = cwd;
    let index = 1;

    for (; words[index] === "-C"; index += 2) at = landed(at, words[index + 1] ?? "");

    const sub = words[index + 1];

    if (words[0] !== "git" || words[index] !== "worktree" || sub === undefined) return undefined;

    steps.push({ cwd: at, sub, args: words.slice(index + 2) });
  }

  return steps;
};

/** git didn't say, in time or at all. */
const UNKNOWN = Symbol("unknown");

/** The worktree a word names, as git finds it: the only one ending that way, or else the path itself. */
const named = async (
  until: number,
  cwd: string | undefined,
  raw: string,
): Promise<string | typeof UNKNOWN | undefined> => {
  const list = cwd === undefined ? undefined : await git(until, cwd, ["worktree", "list", "--porcelain"]);
  const value = raw.startsWith("~") ? placed(cwd, raw) : unquoted(raw);

  // Only the list says which worktree a short name stands for.
  if (value === undefined || (cwd !== undefined && list === undefined && !value.startsWith("/"))) return UNKNOWN;

  const ending = (list ?? "")
    .split("\n")
    .flatMap((line) => (line.startsWith("worktree ") ? [line.slice("worktree ".length)] : []))
    .filter((path) => path === value || path.endsWith(`/${value}`));

  if (ending.length === 1) return real(ending[0] ?? "");

  const path = landed(cwd, raw);

  return path !== undefined && existsSync(path) ? path : undefined;
};

/** The worktree `directory` is in, where `git worktree repair` starts from. */
const worktreeTop = (directory: string): string => {
  const at = real(directory);
  let top = at;

  while (top !== dirname(top) && !existsSync(join(top, ".git"))) top = dirname(top);

  return existsSync(join(top, ".git")) ? top : at;
};

/** The name git has for a worktree, which it keeps when moved into a folder that's already there. */
const recordedName = (folder: string) => basename(dirname(text(join(folder, "gitdir")) ?? ""));

/** Whether removing the worktree would drop commits, or undefined when git didn't say. */
const hasLooseCommits = async (until: number, path: string): Promise<boolean | undefined> => {
  const reflog = await git(until, path, ["log", "-g", "-n", "1000", "--format=%H", "HEAD", "--"]);

  if (reflog === undefined) return undefined;

  const loose = await git(until, path, [
    "rev-list",
    "--max-count=1",
    "HEAD",
    ...new Set(reflog.split("\n").filter((sha) => sha !== "")),
    "--not",
    "--branches",
    "--tags",
    "--remotes",
  ]);

  return loose === undefined ? undefined : loose !== "";
};

export type WorktreeChange =
  | { readonly refusal: string }
  | {
      /** The worktrees it removes that agents didn't make and that hold something removing them would lose. */
      readonly losing: readonly string[];
      /** Git's folders for those it moves among the agents', which agents didn't make. */
      readonly moved: readonly string[];
      /** Git didn't answer about something in it, so what it takes isn't known. */
      readonly unjudged?: true;
    };

/**
 * What a shell line's `git worktree` commands would take from whom. `directory` is where the line runs, and
 * `loses` says whether removing a worktree would lose something. `marking` looks only at what moves.
 */
export const worktreeChange = async (
  line: string,
  directory: string | undefined,
  loses: (path: string) => Promise<boolean>,
  marking = false,
): Promise<WorktreeChange> => {
  const losing: string[] = [];
  const moved: string[] = [];
  let moving = false;
  let unjudged = false;

  try {
    const steps = readSteps(line, directory);

    if (steps === undefined) return { refusal: UNREADABLE };

    const until = Date.now() + PATIENCE;

    for (const { cwd, sub, args } of steps) {
      // What's at a path once something has moved isn't what's there now.
      if (moving && /^(?:add|remove|move|repair)$/.test(sub)) return { refusal: UNREADABLE };

      moving ||= sub === "move" || sub === "repair";

      // None of `remove`, `move` and `repair`'s options takes a value.
      const end = args.findIndex(endsOptions);
      const before = end === -1 ? args : args.slice(0, end);
      const options = before.filter(isOption);
      const paths = [...before.filter((word) => !isOption(word)), ...(end === -1 ? [] : args.slice(end + 1))];

      if (sub === "remove") {
        if (marking) continue;

        if (options.some((word) => /^(?:-f+|--f(?:o(?:r(?:ce?)?)?)?)$/.test(unquoted(word)))) return { refusal: FORCED };

        const [path] = paths;

        if (options.length > 0 || path === undefined || paths.length > 1 || unquoted(path).split("/").includes(".."))
          return { refusal: UNREADABLE };

        const target = await named(until, cwd, path);

        if (target === UNKNOWN || (target === undefined && placed(cwd, path) === undefined))
          return { refusal: UNREADABLE };

        // Git refuses anything that isn't a linked worktree, the main checkout included.
        if (target === undefined || gitFolder(target) === undefined) continue;

        const loose = await hasLooseCommits(until, target);

        if (loose === true) return { refusal: LOOSE };

        if (loose === undefined) unjudged = true;
        else if ((await theirRepositories(target)).length > 0 || (!agentMade(target) && (await loses(target))))
          losing.push(target);
      } else if (sub === "move") {
        const [from, to] = paths;

        if (from === undefined || to === undefined) return { refusal: UNREADABLE };

        const source = await named(until, cwd, from);
        const destination = landed(cwd, to);

        if (source === UNKNOWN || source === undefined || destination === undefined) return { refusal: UNREADABLE };

        const folder = gitFolder(source);

        // Git refuses to move anything else.
        if (folder === undefined) continue;

        // Into a folder that's already there, it lands inside under its own name.
        const arrives = isDirectory(destination) ? lands(destination, recordedName(folder)) : destination;

        if (!inAgentFolder(arrives)) continue;

        // Being moved among the agents' worktrees doesn't make it one of theirs, or what's inside it.
        if (!agentMade(source) || (!inAgentFolder(source) && (await theirRepositories(source)).length > 0))
          moved.push(folder);
      } else if (sub === "repair") {
        // Likewise for one moved by hand, which git only follows once repaired. Git reads these paths from the
        // top of the worktree it runs in.
        const top = cwd === undefined ? undefined : worktreeTop(cwd);

        for (const path of paths.length > 0 ? paths.map((word) => landed(top, word)) : [top]) {
          if (path === undefined) return { refusal: UNREADABLE };

          const folder = pointedAt(path);

          // With no pointer there's nothing to follow, as in a main checkout.
          if (folder === undefined || !inAgentFolder(path)) continue;

          const from = recordedAt(folder);

          // git can still repair a pointer that leads nowhere, from a place that can't be told here.
          if (from === undefined) return { refusal: UNREADABLE };

          if (from !== path && !inAgentFolder(from) && (!marked(folder) || (await theirRepositories(path, true)).length > 0))
            moved.push(folder);
        }
      } else if (!["add", "list", "lock", "unlock", "prune"].includes(sub)) return { refusal: UNREADABLE };
    }
  } catch {
    return { refusal: UNREADABLE };
  }

  return unjudged ? { losing, moved, unjudged } : { losing, moved };
};

/** Before a line moves worktrees, mark those agents didn't make, so their new folder doesn't speak for them. */
export const markMovedAsTheirs = async (line: string, directory: string): Promise<void> => {
  if (!/\bworktree\s+(?:move|repair)\b/.test(line)) return;

  const change = await worktreeChange(line, directory, async () => false, true);

  if ("refusal" in change) return;

  for (const folder of change.moved) writeFileSync(join(folder, NOT_MADE), "");
};

/**
 * @file Which linked worktrees agents made: one in a folder agents work in, or one marked in git's own folder for
 * it, which goes when the worktree goes. Also reads what a shell line does to worktrees.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { git, home, place, REDIRECT, WORD } from "./own-trust";

const MARK = "made-by-agent";

/** Outweighs the folder a worktree is in. */
const NOT_MADE = "not-made-by-agent";

const PATIENCE = 1500;

const folders = (): readonly string[] => [
  "/tmp/opencode",
  ...[".cache/agent-scratch", ".cache/upkeep/worktrees", "repos/upkeep-worktrees"].map((path) => join(home(), path)),
];

/** `path` with its links followed, as far as it exists. */
const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return dirname(path) === path ? path : join(real(dirname(path)), basename(path));
  }
};

const inAgentFolder = (path: string) => folders().some((folder) => real(path).startsWith(`${real(folder)}/`));

const text = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8").trim();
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

export const markAgentMade = (path: string): void => {
  try {
    const folder = gitFolder(path);

    if (folder !== undefined) writeFileSync(join(folder, MARK), markText(folder));
  } catch {
    // A worktree without a mark counts as not made by an agent.
  }
};

const unquoted = (word: string) => (/^['"]/.test(word) ? word.slice(1, -1) : word);

/** Where a plain word points from `from`, or undefined for one that can't be told. */
const placed = (from: string | undefined, raw: string): string | undefined => {
  const value = unquoted(raw);
  const anchored = value.startsWith("/") || raw.startsWith("~");

  return anchored || from !== undefined ? place(from ?? "/", raw, value) : undefined;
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

    for (; words[index] === "-C"; index += 2) at = placed(at, words[index + 1] ?? "");

    if (at === undefined || words[index] !== "worktree" || words[index + 1] !== "add") continue;

    for (index += 2; index < words.length; index += 1) {
      const word = words[index] ?? "";

      if (word === "-b" || word === "-B" || word === "--reason") index += 1;
      else if (!word.startsWith("-")) {
        // A `..` is common here, and nothing is allowed by it.
        const target = placed(at, word) ?? resolve(real(at), unquoted(word));

        if (gitFolder(target) === undefined) targets.push(target);
        break;
      }
    }
  }

  return targets;
};

/** Whether a command's words are a `git worktree` that removes or moves one, or could be. */
export const changesWorktrees = (
  program: string,
  args: readonly { readonly value: string; readonly plain: boolean }[],
): boolean => {
  if (program !== "git") return false;

  let index = 0;

  while (args[index]?.value.startsWith("-") === true)
    index += /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env)$/.test(args[index]?.value ?? "") ? 2 : 1;

  const sub = args[index + 1];

  return args[index]?.value === "worktree" && sub !== undefined && (!sub.plain || /^(?:remove|move|repair)$/.test(sub.value));
};

const TOOL = "the worktree_remove tool (`tools.git.worktree_remove` through execute)";
const FORCED = `A forced \`git worktree remove\` copies nothing first. Use ${TOOL}, which does.`;
const LOOSE = `This worktree has commits that no branch, tag or remote holds, and git would drop them. Use ${TOOL}, which keeps them for 30 days.`;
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

    for (; words[index] === "-C"; index += 2) at = placed(at, words[index + 1] ?? "");

    const sub = words[index + 1];

    if (words[0] !== "git" || words[index] !== "worktree" || sub === undefined) return undefined;

    steps.push({ cwd: at, sub, args: words.slice(index + 2) });
  }

  return steps;
};

/** The worktree a word names, as git finds it: the only one ending that way, or else the path itself. */
const named = async (until: number, cwd: string | undefined, raw: string): Promise<string | undefined> => {
  const list = cwd === undefined ? undefined : await git(until, cwd, ["worktree", "list", "--porcelain"]);
  const value = raw.startsWith("~") ? placed(cwd, raw) : unquoted(raw);

  const ending = (list ?? "")
    .split("\n")
    .flatMap((line) => (line.startsWith("worktree ") ? [line.slice("worktree ".length)] : []))
    .filter((path) => path === value || path.endsWith(`/${value}`));

  if (ending.length === 1) return real(ending[0] ?? "");

  const path = placed(cwd, raw);

  return path !== undefined && existsSync(path) ? realpathSync(path) : undefined;
};

const hasLooseCommits = async (until: number, path: string): Promise<boolean> => {
  const reflog = await git(until, path, ["log", "-g", "-n", "1000", "--format=%H", "HEAD", "--"]);

  const loose = await git(until, path, [
    "rev-list",
    "--max-count=1",
    "HEAD",
    ...new Set((reflog ?? "").split("\n").filter((sha) => sha !== "")),
    "--not",
    "--branches",
    "--tags",
    "--remotes",
  ]);

  // One that can't be checked counts as holding some.
  return loose !== "";
};

export type WorktreeChange =
  | { readonly refusal: string }
  | {
      /** The worktrees it removes that agents didn't make and that hold something removing them would lose. */
      readonly losing: readonly string[];
      /** Git's folders for those it moves among the agents', which agents didn't make. */
      readonly moved: readonly string[];
    };

/**
 * What a shell line's `git worktree` commands would take from whom. `directory` is where the line runs, and
 * `loses` says whether removing a worktree would lose something.
 */
export const worktreeChange = async (
  line: string,
  directory: string | undefined,
  loses: (path: string) => Promise<boolean>,
): Promise<WorktreeChange> => {
  const until = Date.now() + PATIENCE;
  const losing: string[] = [];
  const moved: string[] = [];

  try {
    const steps = readSteps(line, directory);

    if (steps === undefined) return { refusal: UNREADABLE };

    for (const { cwd, sub, args } of steps) {
      const end = args.indexOf("--");
      const options = (end === -1 ? args : args.slice(0, end)).filter((word) => unquoted(word).startsWith("-"));
      const paths = args.filter((word, index) => index !== end && !options.includes(word));

      if (sub === "remove") {
        if (options.some((word) => /^(?:-f+|--f(?:o(?:r(?:ce?)?)?)?)$/.test(unquoted(word)))) return { refusal: FORCED };

        const [path] = paths;

        if (options.length > 0 || path === undefined || paths.length > 1 || unquoted(path).split("/").includes(".."))
          return { refusal: UNREADABLE };

        const target = await named(until, cwd, path);

        if (target === undefined && placed(cwd, path) === undefined) return { refusal: UNREADABLE };

        // Git refuses anything that isn't a linked worktree, the main checkout included.
        if (target === undefined || gitFolder(target) === undefined) continue;

        if (await hasLooseCommits(until, target)) return { refusal: LOOSE };

        if (!agentMade(target) && (await loses(target))) losing.push(target);
      } else if (sub === "move") {
        const [from, to] = paths;

        if (from === undefined || to === undefined) continue;

        const source = await named(until, cwd, from);
        const destination = placed(cwd, to) ?? (cwd === undefined ? undefined : resolve(real(cwd), unquoted(to)));

        if (destination === undefined) return { refusal: UNREADABLE };

        const folder = source === undefined ? undefined : gitFolder(source);

        // Being moved among the agents' worktrees doesn't make it one of theirs.
        if (source !== undefined && folder !== undefined && inAgentFolder(destination) && !agentMade(source))
          moved.push(folder);
      } else if (sub === "repair") {
        // Likewise for one moved by hand, which git only follows once repaired.
        for (const path of paths.length > 0 ? paths.map((word) => placed(cwd, word)) : [cwd]) {
          if (path === undefined) return { refusal: UNREADABLE };

          const folder = pointedAt(real(path));
          const before = folder === undefined ? undefined : recordedAt(folder);

          if (folder === undefined || before === undefined || before === real(path)) continue;

          if (inAgentFolder(path) && !inAgentFolder(before) && !marked(folder)) moved.push(folder);
        }
      } else if (!["add", "list", "lock", "unlock", "prune"].includes(sub)) return { refusal: UNREADABLE };
    }
  } catch {
    return { refusal: UNREADABLE };
  }

  return { losing, moved };
};

/** Before a line moves worktrees, mark those agents didn't make, so their new folder doesn't speak for them. */
export const markMovedAsTheirs = async (line: string, directory: string): Promise<void> => {
  if (!/\bworktree\s+(?:move|repair)\b/.test(line)) return;

  const change = await worktreeChange(line, directory, async () => false);

  if ("refusal" in change) return;

  for (const folder of change.moved) writeFileSync(join(folder, NOT_MADE), "");
};

/**
 * @file Whether a `mise trust`, from a command line or the Code Mode tool, covers only the user's own
 * repositories. Anything that can't be worked out offline is not the user's own.
 */
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

// Anchored at the start, so a github.com further along another host's URL doesn't count.
const github = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/;

/** A word the shell takes as it is, or with only a leading `~` to expand. */
export const WORD = /'[^'\n]*'|"[^"$`\\\n]*"|[\w./@:+,=~-]+/.source;
const ENDED = `(?:${WORD})(?=[ \\t\\n;&|]|$)`;
export const REDIRECT = /[ \t]*(?:2>&1|[12]?>[ \t]*\/dev\/null)/;

/** A line's first command, when it is only such words and nothing pipes it or puts it in the background. */
const FIRST_COMMAND = new RegExp(`^\\s*(${ENDED}(?:[ \\t]+${ENDED})*)(?:${REDIRECT.source})*[ \\t]*(?:$|&&|\\|\\||;(?![;&])|\\n)`);

export const TRAILING_REDIRECTS = new RegExp(`(?:${REDIRECT.source})+$`);

/** mise's global options that take nothing, and those that take a value. */
const FLAGS = new Set([
  "--quiet",
  "--verbose",
  "--yes",
  "--silent",
  "--no-config",
  "--no-env",
  "--no-hooks",
  "--raw",
  "--locked",
]);

const VALUED = new Set(["--cd", "--env", "--jobs"]);
const HARMLESS = new Set(["--quiet", "--yes", "--verbose", "--silent"]);

const LONG = new Map([
  ["C", "--cd"],
  ["E", "--env"],
  ["j", "--jobs"],
]);

/**
 * One of mise's global options: the long name of the value it takes, if any, and the value written on to it.
 * Undefined for a word that isn't one. A cluster of short flags takes a value when one in it does, as `-qC`.
 */
const readOption = (word: string): { readonly takes?: string; readonly attached?: string } | undefined => {
  if (word.startsWith("--")) {
    const [name = "", ...rest] = word.split("=");
    const attached = rest.length === 0 ? undefined : rest.join("=");

    if (FLAGS.has(name)) return attached === undefined ? {} : undefined;

    return VALUED.has(name) ? { takes: name, attached } : undefined;
  }

  const [, flags = "", valued, equals, attached = ""] = /^-([qvy]*)(?:([CEj])(=)?(.*))?$/.exec(word) ?? [];

  // `-E=` is an empty value of its own: the next word isn't one.
  if (valued !== undefined)
    return { takes: LONG.get(valued), attached: equals === undefined && attached === "" ? undefined : attached };

  return flags === "" ? undefined : {};
};

/** A word of a command as the guard's parser reads it. */
interface Read {
  readonly value: string;
  /** Whether it's a word the shell takes as it is. */
  readonly plain: boolean;
}

/**
 * A `mise trust` with options before `trust`, or run by a relative path, rewritten as the rules list it, so
 * neither can hide it. Where an option before a later `trust` can't be read, the `?` keeps the rewrite from
 * matching a narrower rule.
 */
export const trustForm = (called: string, args: readonly Read[]): readonly string[] => {
  if (called !== "mise" && !called.endsWith("/mise")) return [];

  const relative = called !== "mise" && !/^[~/]/.test(called);
  const program = relative ? "mise" : called;
  const words = args.map((word) => word.value);
  let at = 0;
  let sure = true;

  while (sure) {
    const word = args[at];

    if (word === undefined || (word.plain && !word.value.startsWith("-"))) break;

    const option = word.plain ? readOption(word.value) : undefined;

    if (option === undefined) sure = false;
    else if (option.takes === undefined || option.attached !== undefined) at += 1;
    else if (args[at + 1]?.plain === false) sure = false;
    else at += 2;
  }

  if (!sure) return words.slice(at).includes("trust") ? [[program, "trust", "?", ...words].join(" ")] : [];

  if ((at === 0 && !relative) || words[at] !== "trust") return [];

  return [[program, "trust", ...words.slice(at + 1), ...words.slice(0, at)].join(" ")];
};

/** Whether a `mise trust` only prints its help or what is trusted, wherever it runs. */
export const readsTrust = (called: string, args: readonly Read[]): boolean => {
  if (called !== "mise" && !called.endsWith("/mise")) return false;

  const end = args.findIndex((word) => word.value === "--");
  const before = end < 0 ? args : args.slice(0, end);
  const trust = before.findIndex((word) => word.value === "trust");

  return (
    trust >= 0 &&
    before.every((word) => word.plain) &&
    before.some((word, index) => {
      if (index <= trust || !/^(?:--help|-h|--show)$/.test(word.value)) return false;

      // Not the value of the option in front of it.
      const option = readOption(before[index - 1]?.value ?? "");

      return option?.takes === undefined || option.attached !== undefined;
    })
  );
};

/** How long a whole check may spend waiting on git. A busy server hears back late, however quick git was. */
const PATIENCE = 5000;

export const home = () => process.env.HOME ?? homedir();

/** git's output, or undefined when it fails or `until` comes first. It never blocks. */
export const git = async (until: number, directory: string, args: readonly string[]): Promise<string | undefined> => {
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

interface Check {
  readonly until: number;
  readonly owners: ReadonlySet<string>;
  /** `owner/name` of the owners' repositories that are forks. */
  readonly forks: ReadonlySet<string>;
  readonly seen: Map<string, Promise<boolean>>;
}

/**
 * `dot.owner`, as `dot git commit` reads it, and `dot.fork`, from the global config only, so a repository
 * can't vouch for itself. Undefined with no owner.
 */
const startCheck = async (): Promise<Check | undefined> => {
  const until = Date.now() + PATIENCE;
  const output = await git(until, "/", ["config", "--global", "--includes", "--get-regexp", "^dot\\.(owner|fork)$"]);

  const values = (key: string) =>
    new Set(
      (output ?? "").split("\n").flatMap((line) => {
        const [name, ...rest] = line.split(" ");
        const value = rest.join(" ").trim().toLowerCase();

        return name === key && value !== "" ? [value] : [];
      }),
    );

  const owners = values("dot.owner");

  return owners.size === 0 ? undefined : { until, owners, forks: values("dot.fork"), seen: new Map() };
};

const owned = (check: Check, url: string): boolean => {
  const name = github.exec(url)?.[1]?.toLowerCase();

  return name !== undefined && check.owners.has(name.split("/")[0] ?? "") && !check.forks.has(name);
};

/**
 * Whether the folder is in a work tree with an origin, where every remote, and where the current branch pulls
 * and pushes, is an owner's repository that isn't a fork.
 */
const readRepository = async (check: Check, directory: string): Promise<boolean> => {
  const run = (...args: string[]) => git(check.until, directory, args);

  if ((await run("rev-parse", "--is-inside-work-tree")) !== "true") return false;

  const [listed, branch, config] = await Promise.all([
    run("remote", "-v"),
    run("branch", "--show-current"),
    run("config", "--includes", "--show-scope", "--list", "-z"),
  ]);

  if (listed === undefined || branch === undefined || config === undefined) return false;

  const remotes = listed.split("\n").map((line) => {
    const [name = "", url = ""] = line.split("\t");

    return { name, url: url.replace(/ \((?:fetch|push)\)(?: \[[^\]]*\])?$/, "") };
  });

  if (!remotes.some((remote) => remote.name === "origin") || !remotes.every((remote) => owned(check, remote.url)))
    return false;

  // Pairs of a scope and a `key\nvalue`.
  const fields = config.split("\0");

  const entries = fields.flatMap((scope, index) => {
    if (index % 2 !== 0) return [];

    const [key = "", ...value] = (fields[index + 1] ?? "").split("\n");

    return [{ scope, key, value: value.join("\n") }];
  });

  // A repository's own URL rewrites could make any remote read as an owner's.
  if (entries.some((entry) => /^(?:local|worktree)$/.test(entry.scope) && /^url\..*\.(?:push)?insteadof$/.test(entry.key)))
    return false;

  if (branch === "") return true;

  const setting = (name: string) => entries.findLast((entry) => entry.key === `branch.${branch}.${name}`)?.value;

  // `gh pr checkout` leaves the author's address here, or the pull request's ref when it can't push to them.
  return (
    !setting("merge")?.startsWith("refs/pull/") &&
    [setting("remote"), setting("pushremote")].every(
      (from) => from === undefined || from === "." || remotes.some((remote) => remote.name === from) || owned(check, from),
    )
  );
};

const ownRepository = (check: Check, directory: string): Promise<boolean> => {
  const found = check.seen.get(directory) ?? readRepository(check, directory);

  check.seen.set(directory, found);

  return found;
};

const inRepository = (directory: string): boolean =>
  existsSync(join(directory, ".git")) || (directory !== dirname(directory) && inRepository(dirname(directory)));

/** Whether what `path` leads to is the user's own, as is every repository holding a link on the way. */
const own = async (check: Check, path: string): Promise<boolean> => {
  const real = realpathSync(path);

  if (!(await ownRepository(check, statSync(real).isDirectory() ? real : dirname(real)))) return false;

  for (let at = path; at !== dirname(at); at = dirname(at)) {
    if (!lstatSync(at).isSymbolicLink()) continue;

    const holder = realpathSync(dirname(at));

    if (inRepository(holder) && !(await ownRepository(check, holder))) return false;
  }

  return true;
};

/** Names mise reads settings from in a folder or its `.config`. */
const CONFIG_FILE = /^(?:\.?(?:mise|rtx)(?:\.[\w-]+)*\.toml|\.tool-versions)$/;
const CONFIG_FOLDER = /^\.?(?:mise|rtx)$/;
const TASK_FOLDER = /^\.?mise-tasks$/;

/** Folders whose settings belong to a folder above. */
const INSIDE_PROJECT = new Set([".config", ".mise", "mise", ".rtx", "rtx", "conf.d"]);

const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

const tomlFiles = (folder: string): readonly string[] =>
  isFolder(folder)
    ? readdirSync(folder).flatMap((name) => (name.endsWith(".toml") ? [join(folder, name)] : []))
    : [];

/** A task folder, with every folder and link in it: what else it holds belongs to the folder it's in. */
const tasksIn = (path: string, depth = 0): readonly string[] => {
  if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return [];

  if (!isFolder(path)) return [path];

  if (depth > 5) throw new Error("Too deep to read");

  return [
    path,
    ...readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
      entry.name !== ".git" && (entry.isDirectory() || entry.isSymbolicLink())
        ? tasksIn(join(path, entry.name), depth + 1)
        : [],
    ),
  ];
};

/** The settings files and folders mise could read for a folder, without the user's global ones. */
export const settingsIn = (directory: string): readonly string[] =>
  [directory, join(directory, ".config")].filter(isFolder).flatMap((folder) =>
    readdirSync(folder).flatMap((name) => {
      const path = join(folder, name);

      if (CONFIG_FILE.test(name)) return [path];

      if (TASK_FOLDER.test(name)) return tasksIn(path);

      if (!CONFIG_FOLDER.test(name) || !isFolder(path) || path === join(home(), ".config/mise")) return [];

      const held = [...tomlFiles(path), ...tomlFiles(join(path, "conf.d")), ...tasksIn(join(path, "tasks"))];

      // mise's own cache folder, for one, has the name but holds no settings.
      return held.length === 0 ? [] : [path, ...held];
    }),
  );

/** `directory` and the folders above it, for as long as `more` holds for the last one. */
const upwards = (directory: string, more: (folder: string) => boolean): readonly string[] =>
  directory !== dirname(directory) && more(directory)
    ? [directory, ...upwards(dirname(directory), more)]
    : [directory];

/** Where a plain word points from `from`, or undefined for one that could be read more than one way. */
export const place = (from: string, raw: string, value: string): string | undefined => {
  if (value === "" || value.split("/").includes("..") || raw.startsWith("=")) return undefined;

  if (!raw.startsWith("~")) return resolve(from, value);

  return raw === "~" || raw.startsWith("~/") ? join(home(), value.slice(1)) : undefined;
};

/** Whether `mise trust` run in `from`, of `target` or of no path, covers only the user's own. */
const covers = async (check: Check, from: string, target: string | undefined): Promise<boolean> => {
  const base = realpathSync(from);

  if (!(await own(check, target ?? from))) return false;

  // With no path, mise takes the nearest untrusted settings here or in any folder above.
  const folders =
    target === undefined
      ? upwards(base, () => true)
      : upwards(isFolder(target) ? target : dirname(target), (folder) => INSIDE_PROJECT.has(basename(folder)));

  for (const path of folders.flatMap(settingsIn)) if (!(await own(check, path))) return false;

  return true;
};

/** The words of the line's first command, when it is a `mise trust` of one place, with what names that place. */
const readTrust = (line: string) => {
  const words = FIRST_COMMAND.exec(line)?.[1]?.match(new RegExp(WORD, "g"));

  if (words === null || words === undefined || words[0] !== "mise") return undefined;

  const value = (word: string) => (/^['"]/.test(word) ? word.slice(1, -1) : word);
  let trusts = false;
  let cd: { raw: string; value: string } | undefined;
  let path: { raw: string; value: string } | undefined;

  for (let index = 1; index < words.length; index += 1) {
    const raw = words[index] ?? "";
    const word = value(raw);

    if (word.startsWith("-")) {
      const option = readOption(word);

      if (option === undefined) return undefined;

      if (option.takes === undefined) {
        if (word.startsWith("--") && !HARMLESS.has(word)) return undefined;

        continue;
      }

      const next = option.attached ?? words[(index += 1)];

      // The shell leaves a `~` further into a word as it is.
      if (option.takes !== "--cd" || cd !== undefined || next === undefined || next.startsWith("-")) return undefined;

      if (option.attached !== undefined && next.startsWith("~")) return undefined;

      cd = { raw: next, value: value(next) };
    } else if (!trusts) {
      if (word !== "trust") return undefined;

      trusts = true;
    } else if (path === undefined) path = { raw, value: word };
    else return undefined;
  }

  return trusts ? { command: words.join(" "), cd, path } : undefined;
};

/**
 * The line's first command, when it is a `mise trust` of the current folder or one written out, and that
 * place and every settings file it covers are the user's own. `directory` is where the line runs.
 */
export const ownTrust = async (line: string, directory: string): Promise<string | undefined> => {
  try {
    const trust = readTrust(line);

    if (trust === undefined) return undefined;

    const check = await startCheck();

    if (check === undefined) return undefined;

    const from = trust.cd === undefined ? directory : place(directory, trust.cd.raw, trust.cd.value);

    if (from === undefined || !(trust.cd === undefined || (await own(check, from)))) return undefined;

    if (trust.path === undefined) return (await covers(check, from, undefined)) ? trust.command : undefined;

    const target = place(realpathSync(from), trust.path.raw, trust.path.value);

    return target !== undefined && (await covers(check, from, target)) ? trust.command : undefined;
  } catch {
    return undefined;
  }
};

const ownPath = async (directory: string, path: string | undefined): Promise<boolean> => {
  try {
    // mise gets the path as it is, with no shell to expand a `~`, and reads a leading `-` as an option.
    if (path !== undefined && /^[~-]/.test(path)) return false;

    const check = await startCheck();

    if (check === undefined) return false;

    if (path === undefined) return await covers(check, directory, undefined);

    const target = place(realpathSync(directory), path, path);

    return target !== undefined && (await covers(check, directory, target));
  } catch {
    return false;
  }
};

/** The permission resource for the Code Mode tool's `mise trust`: `own` or `other`, then what it names. */
export const trustResource = async (directory: string, path?: string): Promise<string> =>
  `${(await ownPath(directory, path)) ? "own" : "other"} ${resolve(directory, path ?? ".")}`;

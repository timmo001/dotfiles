/**
 * @file Reads a `mise trust` from a command line and the folder it runs in: what it names, and whose
 * repositories that is in. Anything that can't be worked out offline is not the user's own.
 */
import { existsSync, lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { github } from "./trust-resource";

/** A word the shell takes as it is, or with only a leading `~` to expand. */
const WORD = /'[^'\n]*'|"[^"$`\\\n]*"|[\w./@:+,=~-]+/.source;
const ENDED = `(?:${WORD})(?=[ \\t\\n;&|]|$)`;
const REDIRECT = /[ \t]*(?:2>&1|[12]?>[ \t]*\/dev\/null)/.source;

/** A line's first command, when it is only such words and nothing pipes it or puts it in the background. */
const FIRST_COMMAND = new RegExp(`^\\s*(${ENDED}(?:[ \\t]+${ENDED})*)(?:${REDIRECT})*[ \\t]*(?:$|&&|\\|\\||;(?![;&])|\\n)`);

export const TRAILING_REDIRECTS = new RegExp(`(?:${REDIRECT})+$`);

const HARMLESS = new Set(["-q", "--quiet", "-y", "--yes", "-v", "--verbose", "--silent"]);
const TAKES_VALUE = new Set(["-C", "--cd", "-E", "--env", "-j", "--jobs"]);

/** Names mise reads settings from in a folder or its `.config`. */
const CONFIG_FILE = /^(?:\.?(?:mise|rtx)(?:\.[\w-]+)*\.toml|\.tool-versions)$/;
const CONFIG_FOLDER = /^\.?(?:mise|rtx)$/;

/** Folders whose settings belong to a folder above. */
const INSIDE_PROJECT = new Set([".config", ".mise", "mise", ".rtx", "rtx", "conf.d"]);

/** `mise trust` with any options before `trust` moved after the rest, or undefined when there are none. */
export const trustForm = (command: string): readonly string[] => {
  const [program = "", ...words] = command.split(" ");

  if (program !== "mise" && !program.endsWith("/mise")) return [];

  let at = 0;

  while (words[at]?.startsWith("-")) at += TAKES_VALUE.has(words[at] ?? "") ? 2 : 1;

  if (at === 0 || words[at] !== "trust") return [];

  return [[program, "trust", ...words.slice(at + 1), ...words.slice(0, at)].join(" ")];
};

const home = () => process.env.HOME ?? homedir();

const git = (directory: string, args: readonly string[]): string | undefined => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(?:DIR|WORK_TREE|COMMON_DIR)$/.test(name)));

  const result = Bun.spawnSync(["git", "-C", directory, "-c", "core.fsmonitor=false", ...args], {
    env,
    stderr: "ignore",
    timeout: 1000,
  });

  return result.success ? result.stdout.toString().trim() : undefined;
};

/**
 * Whether the folder is in a work tree whose origin, and any upstream or other GitHub remote, belongs to an
 * owner in `dot.owner`, as `dot git commit` reads them. The owners come from the global config only, so a
 * repository can't vouch for itself.
 */
const ownRepository = (directory: string): boolean => {
  const owners = new Set(
    git("/", ["config", "--global", "--includes", "--get-all", "dot.owner"])?.toLowerCase().split("\n"),
  );

  if (git(directory, ["rev-parse", "--is-inside-work-tree"]) !== "true") return false;

  const remotes = (git(directory, ["remote", "-v"]) ?? "").split("\n").map((line) => {
    const [name = "", url = ""] = line.split("\t");

    return { name, url: url.replace(/ \((?:fetch|push)\)(?: \[[^\]]*\])?$/, "") };
  });

  const owned = (url: string) => owners.has(github.exec(url)?.[1]?.split("/")[0]?.toLowerCase() ?? "");

  return (
    remotes.some((remote) => remote.name === "origin") &&
    remotes.every(({ name, url }) => (name === "origin" || name === "upstream" || /github\.com/i.test(url) ? owned(url) : true))
  );
};

const inRepository = (directory: string): boolean =>
  existsSync(join(directory, ".git")) || (directory !== dirname(directory) && inRepository(dirname(directory)));

/** Whether what `path` leads to is the user's own, as is every repository holding a link on the way. */
const own = (path: string): boolean => {
  const real = realpathSync(path);

  if (!ownRepository(statSync(real).isDirectory() ? real : dirname(real))) return false;

  for (let at = path; at !== dirname(at); at = dirname(at)) {
    if (!lstatSync(at).isSymbolicLink()) continue;

    const holder = realpathSync(dirname(at));

    if (inRepository(holder) && !ownRepository(holder)) return false;
  }

  return true;
};

const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

const tomlFiles = (folder: string): readonly string[] =>
  isFolder(folder)
    ? readdirSync(folder).flatMap((name) => (name.endsWith(".toml") ? [join(folder, name)] : []))
    : [];

/** The settings files and folders mise could read for a folder, without the user's global ones. */
const settingsIn = (directory: string): readonly string[] =>
  [directory, join(directory, ".config")].filter(isFolder).flatMap((folder) =>
    readdirSync(folder).flatMap((name) => {
      const path = join(folder, name);

      if (CONFIG_FILE.test(name)) return [path];

      if (!CONFIG_FOLDER.test(name) || !isFolder(path) || path === join(home(), ".config/mise")) return [];

      return [path, ...tomlFiles(path), ...tomlFiles(join(path, "conf.d"))];
    }),
  );

/** `directory` and the folders above it, for as long as `more` holds for the last one. */
const upwards = (directory: string, more: (folder: string) => boolean): readonly string[] =>
  directory !== dirname(directory) && more(directory)
    ? [directory, ...upwards(dirname(directory), more)]
    : [directory];

/** Where a plain word points from `from`, or undefined for one that could be read more than one way. */
const place = (from: string, raw: string, value: string): string | undefined => {
  if (value === "" || value.split("/").includes("..") || raw.startsWith("=")) return undefined;

  if (!raw.startsWith("~")) return resolve(from, value);

  return raw === "~" || raw.startsWith("~/") ? join(home(), value.slice(1)) : undefined;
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

    if (HARMLESS.has(word)) continue;

    if (word === "-C" || word === "--cd" || word.startsWith("--cd=")) {
      const next = word.startsWith("--cd=") ? word.slice(5) : words[(index += 1)];

      // The shell leaves a `~` after `=` as it is.
      if (cd !== undefined || next === undefined || next.startsWith("-") || (word.startsWith("--cd=") && next.startsWith("~")))
        return undefined;

      cd = { raw: next, value: value(next) };
    } else if (word.startsWith("-")) return undefined;
    else if (!trusts) {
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
export const ownTrust = (line: string, directory: string): string | undefined => {
  try {
    const trust = readTrust(line);

    if (trust === undefined) return undefined;

    const from = trust.cd === undefined ? directory : place(directory, trust.cd.raw, trust.cd.value);

    if (from === undefined || !(trust.cd === undefined || own(from))) return undefined;

    const base = realpathSync(from);
    const target = trust.path === undefined ? from : place(base, trust.path.raw, trust.path.value);

    if (target === undefined || !own(target)) return undefined;

    // With no path, mise takes the nearest untrusted settings here or in any folder above.
    const folders =
      trust.path === undefined
        ? upwards(base, () => true)
        : upwards(isFolder(target) ? target : dirname(target), (folder) => INSIDE_PROJECT.has(basename(folder)));

    return folders.flatMap(settingsIn).every(own) ? trust.command : undefined;
  } catch {
    return undefined;
  }
};

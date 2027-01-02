/**
 * @file Judges each command a shell line runs by the permission rules, including the ones the rules only see as
 * part of another: after `env`, inside `bash -c`, `eval` or `xargs`, behind a redirect or a variable, or in a
 * compound command. The line is parsed by sh-syntax (mvdan/sh).
 */
import { homedir } from "node:os";
import { posix } from "node:path";
import type { Assign, BinaryCmd, File as Script, ForClause, IfClause, Node, Redirect, Stmt, Word } from "sh-syntax";
import { clonesWithProgram, setsFromEnvironment, setsProgram, withoutSettings } from "./git-settings";
import { withoutText, writesFile } from "./grep-text";
import { type Call, hidesSubcommand, UNREAD_PREFIX, xargsPlaceholders } from "./ha-subcommand";
import { changesWorktrees, THEIRS, TRAILING_REDIRECTS, UNANSWERED, worktreeChange, worktreeVerb } from "./agent-worktrees";
import { fixedPath, isScratch, scratchWrites } from "./scratch-writes";
import { readTermctrl, terminalProgram } from "./termctrl";
import {
  deletesFound,
  elsewhere,
  listed,
  movedTo,
  overSsh,
  type Place,
  placeAt,
  placesIn,
  wholeDelete,
} from "./whole-deletes";
import {
  type PermissionEffect,
  type PermissionRule,
  evaluateRules,
  strictest,
  wildcardMatch,
} from "./permission-policy";
import {
  DISGUISED_MESSAGE,
  lookedUp,
  miseWhichMessage,
  SECRETS_MESSAGE,
  shellGuidance,
  UNREAD_BRIDGE_MESSAGE,
} from "./shell-steer";

/** The action whose `ask` rules name the commands that get a prompt of their own. */
export const LISTED_ACTION = "shell.listed";

const NO_COMMAND =
  `\`env\` with no command prints the whole environment, which can hold secrets. Run the command itself, or \`printenv NAME\` for one variable. ${SECRETS_MESSAGE}`;

/** The variable that lets mise load config files nobody has trusted. */
const TRUST_VARIABLE = "MISE_TRUSTED_CONFIG_PATHS";

const TRUST_MESSAGE = `Don't set \`${TRUST_VARIABLE}\`: it goes round mise's trust check. Trust the config file with the mise trust tool (\`tools.mise.trust\` through execute) instead.`;

/** A folder of its own under `/tmp/opencode`, such as a test's, may be trusted this way. */
const isScratchFolders = (value: string): boolean =>
  value.split(":").every((path) => /^\/tmp\/opencode\/[^/.]/.test(path) && !path.split("/").includes(".."));

const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);

/** Programs that run another one named somewhere after them. */
const RUNNERS = new Set([
  "builtin", "command", "doas", "dot", "env", "exec", "find", "flock", "ionice", "mise", "nice", "nocorrect", "noglob",
  "nohup", "pkexec", "setsid", "ssh", "stdbuf", "sudo", "systemd-run", "termctrl", "time", "timeout", "xargs",
]);

const USUAL_FOLDERS = /^(?:\/usr(?:\/local)?)?\/s?bin\//;

/** A path from the home or current folder that ends in a name written out. */
const FOLDER_PATH = /^(?:~|\$(?:HOME|PWD)|\$\{(?:HOME|PWD)\})(?:\/[\w.@+~-]+)+$/;

/** A word that expands nothing but the home and current folders. */
const FOLDER_WORD = /^(?:[\w./=:@%+,~-]|\$(?:HOME|PWD)(?!\w)|\$\{(?:HOME|PWD)\})+$/;

/**
 * The runners whose program follows their own options, each with those options as getopt names them, short then long:
 * `:` follows one that takes a value, and `::` one whose value is only ever attached to it, so never the next word.
 */
const OPTIONS = new Map<string, readonly [short: string, long: string]>([
  ["builtin", ["", ""]],
  ["command", ["pVv", ""]],
  ["doas", ["Lnsa:C:u:", ""]],
  [
    "env",
    [
      "i0va:u:C:S:",
      "ignore-environment null debug argv0: unset: chdir: split-string: env0-from: block-signal:: default-signal:: ignore-signal:: list-signal-handling help version",
    ],
  ],
  ["exec", ["cla:", ""]],
  // `-c` isn't one: `flock` takes it only after its lock file.
  [
    "flock",
    [
      "sexunow:E:FhV",
      "shared exclusive unlock nonblock nonblocking nb timeout: wait: conflict-exit-code: close no-fork verbose fcntl start: length: help version",
    ],
  ],
  ["ionice", ["c:n:p:P:u:thV", "class: classdata: pid: pgid: uid: ignore help version"]],
  ["nice", ["0123456789n:", "adjustment: help version"]],
  ["nocorrect", ["", ""]],
  ["noglob", ["", ""]],
  ["nohup", ["", "help version"]],
  ["pkexec", ["u:", "user: keep-cwd disable-internal-agent help version"]],
  ["setsid", ["cfwhV", "ctty fork wait help version"]],
  ["stdbuf", ["i:o:e:", "input: output: error: help version"]],
  [
    "sudo",
    [
      "ABbEeHiKklNnPSsVva:C:c:D:g:h:p:R:r:T:t:U:u:",
      "askpass auth-type: background bell close-from: chdir: login-class: preserve-env:: edit group: set-home help host: login remove-timestamp reset-timestamp list no-update non-interactive preserve-groups prompt: chroot: role: stdin shell command-timeout: type: other-user: user: version validate",
    ],
  ],
  [
    "systemd-run",
    [
      "hH:M:C:u:p:rdRE:tTPqvGS",
      "help version no-ask-password user system host: machine: capsule: scope unit: property: description: slice: slice-inherit expand-environment: no-block remain-after-exit wait send-sighup service-type: uid: gid: nice: working-directory: same-dir root-directory: same-root-dir setenv: pty pty-late pipe quiet verbose output: json: collect shell job-mode: ignore-failure background: no-pager path-property: socket-property: on-active: on-boot: on-startup: on-unit-active: on-unit-inactive: on-calendar: on-timezone-change on-clock-change timer-property:",
    ],
  ],
  ["time", ["apqvVhf:o:", "append format: output: portability quiet verbose help version"]],
  ["timeout", ["fpvk:s:", "foreground preserve-status verbose kill-after: signal: help version"]],
  [
    "xargs",
    [
      "0oprtxa:d:E:e::I:i::L:l::n:P:s:",
      "null arg-file: delimiter: eof:: replace:: max-lines:: max-args: open-tty max-procs: interactive process-slot-var: no-run-if-empty max-chars: show-limits verbose exit help version",
    ],
  ],
]);

/** The words of `find` that are followed by a command it runs. */
const FIND_RUNS = /^-(?:exec|ok)(?:dir)?$/;

const DURATION = /^\d+(?:\.\d+)?[smhd]?$/;

/** Arguments of a runner that can't be the program it runs. */
const NOT_A_PROGRAM = /^-|=|\s|^\d+(?:\.\d+)?[smhd]?$|^\{\}$|^$/;

/** A piece of a variable's value that splitting can't turn into anything but itself. */
const PLAIN_TEXT = /^[\w./=:@%+,~-]+$/;

/** The plain `NAME=value` words in front of a command. */
const ASSIGNMENTS = /^(?:\w+=(?:'[^']*'|"[^"$`\\]*"|[^\s'"$`\\;&|()<>]*)\s+)+/;

/** A word that starts with a command substitution, rather than arithmetic. */
const SUBSTITUTION = /^(?:\$\((?!\()|`)/;

const SUDO = /^(?:sudo|doas|pkexec)$/;

/** A word that is one variable and no quotes, which `bash` splits. */
const UNQUOTED_VARIABLE = /^\$(?:=?\w+|\{=?\w+\})$/;

/** A word that is one variable, quoted or not, so it may hold a runner's option as well as a path. */
const WHOLE_VARIABLE = /^"?\$(?:=?\w+|\{[^}]*\})"?$/;

const MAX_LENGTH = 200_000;
const MAX_SCRIPTS = 64;
const MAX_DEPTH = 4;
const MAX_COMMANDS = 500;
const MAX_WORDS = 48;
const TIME_LIMIT = 1000;

/** What, without the parser, may be running a command the rules can't see. */
const MAY_WRAP =
  /^\s*(?:[<>!&]|\S*[=$`\\'"]|(?:\S*\/)?(?:(?:env|bash|sh|zsh|dash|eval|xargs|timeout|nice|ionice|setsid|stdbuf|time|command|exec|nohup|builtin|noglob|nocorrect|sudo|pkexec|doas|flock|systemd-run)(?![\w.-])|find\s[\s\S]*-(?:exec|ok)|mise\s[\s\S]*?\b(?:exec|x)\b|dot\s+run\b|ssh\s+\S+\s+\S))/;

export type Parse = (source: string) => Promise<Script>;

/** The parser, or undefined when its package is missing or fails to load, so the plugin still loads without it. */
export const loadParser = (load = () => import("sh-syntax")): Promise<Parse | undefined> =>
  load()
    .then(async ({ init, parse, LangVariant }): Promise<Parse> => {
      await init();

      return (source) => parse(source).catch(() => parse(source, { variant: LangVariant.LangZsh }));
    })
    .catch(() => undefined);

export interface Arg {
  /** As written. */
  readonly raw: string;
  /** Without quotes and escapes, with any expansion left as written. */
  readonly value: string;
  /** Whether it's a word the shell takes as it is: no expansion and no glob. */
  readonly plain: boolean;
}

interface Command extends Call {
  /** The command as the rules read it. */
  readonly text: string;
  readonly unquoted: string;
  /** The program's name and the words after it. */
  readonly program: string;
  readonly args: readonly Arg[];
  /** Whether it is one of the request's resources as written, so the rules already had their say. */
  readonly seen: boolean;
  /** Whether it is inside a command an allow rule names. */
  readonly covered: boolean;
  /** Whether it is an `env` or `timeout` that runs something, which is judged on its own. */
  readonly wraps?: boolean;
  /** For a `grep`, what the rules that ask read in place of it. */
  readonly blanked?: string;
  /** Where it runs, when the line was read. */
  readonly place?: Place;
  /** The words `xargs` is given as input, when the line writes them out. */
  readonly input?: readonly Arg[];
  /** The words that give a variable its value where this command runs, when the line says. */
  readonly held?: (name: string) => readonly Arg[] | undefined;
  /** For a `find`, the first word of each `-exec` that deletes what was found. */
  readonly removing?: ReadonlySet<Arg>;
  /** Whether the program word couldn't be read, so this command itself caused an ask. */
  readonly unreadable?: boolean;
}

/** A directory `env -C`, or `sudo`'s `-D` or `-R`, moves to before it runs the command. */
interface Directory {
  readonly path: string;
  readonly plain: boolean;
}

interface Found {
  /** Whether this reading splits unquoted variables into words, as `bash` does and `zsh` doesn't. */
  readonly splitting: boolean;
  /** Whether any word could be split, so that the other reading says something else. */
  splittable: boolean;
  readonly commands: Command[];
  readonly directories: Directory[];
  /** What the line types into each terminal session. */
  readonly typed: Map<string, string>;
  /** The line's own `grep`s as written, each with its text blanked out, and its other commands as written. */
  readonly greps: Map<string, string>;
  readonly others: Set<string>;
  unreadable: boolean;
  /** Whether something other than an unreadable program head couldn't be read. */
  unreadableOther: boolean;
  /** The command whose inner script or options couldn't be read, when known. */
  unreadableAt?: string;
  denied?: string;
  /** The variables some assignment gives what looking up a program prints, and the refusal for running each. */
  readonly miseVariables: Map<string, string>;
  /** The message for a program named by looking it up, which refuses a request that would prompt. */
  mise?: string;
  scripts: number;
  /** When reading stops, as the parser and the walk can't be interrupted. */
  readonly deadline: number;
}

const overBudget = (found: Found): boolean => found.commands.length > MAX_COMMANDS || Date.now() > found.deadline;

/**
 * The path a substitution prints when it only looks a program up and writes the file's name out, such as
 * `$(print -l dir-*\/bin/name | tail -n 1)` or `$(find dir -type f -name name | head -1)`.
 */
const printedPath = (raw: string): string | undefined => {
  const inner = /^"?\$\(([^()]*)\)"?$/.exec(raw)?.[1]?.trim();

  if (inner === undefined) return undefined;

  const [command = "", ...pipes] = inner.split("|").map((part) => part.trim());

  if (!pipes.every((part) => /^(?:head|tail)(?: -n ?\d+| -\d+)?$/.test(part))) return undefined;

  const listed = /^(?:print -l|ls -d) ([\w./*@+~,=-]*\/[\w.@+-]+)(?: 2>\/dev\/null)?$/.exec(command)?.[1];

  const [, folder, name] =
    /^find ([\w./@+~,=-]+?)\/? (?:-maxdepth \d+ )?-type f -name ([\w.@+-]+)(?: 2>\/dev\/null)?$/.exec(command) ?? [];

  const path = listed ?? (folder === undefined || name === undefined ? undefined : `${folder}/${name}`);

  return path?.split("/").includes("..") ? undefined : path;
};

const ruleFor = (rules: readonly PermissionRule[], command: string): PermissionRule | undefined =>
  rules.findLast((rule) => wildcardMatch("shell", rule.action) && wildcardMatch(command, rule.resource));

const markUnreadable = (found: Found, at?: string) => {
  found.unreadable = true;
  found.unreadableOther = true;

  if (at !== undefined) found.unreadableAt ??= at;
};

/** Adds to the commands found from `from` on what only their wrapper knows. */
const mark = (found: Found, from: number, known: Pick<Command, "guessed" | "fed" | "input">) => {
  const marked = found.commands.slice(from).map((command) => {
    const fills = (placeholders: readonly string[] = []) =>
      placeholders.some((item) => command.args.some((word) => word.value.includes(item)));

    // An `xargs` inside a script already says what its command is given, unless the outer one fills a word of it.
    const own = command.input?.length && (command.fed?.length === 0 || fills(command.fed)) && !fills(known.fed);

    return own ? { ...command, ...known, fed: command.fed, input: command.input } : { ...command, ...known };
  });

  found.commands.splice(from, marked.length, ...marked);
};

const ANSI = new Map([["n", "\n"], ["t", "\t"], ["r", "\r"]]);

const ansi = (text: string): string =>
  text.replace(/\\(x[\da-fA-F]{1,2}|[0-7]{1,3}|[^])/g, (_, escape: string) => {
    if (/^x./.test(escape)) return String.fromCharCode(Number.parseInt(escape.slice(1), 16));

    return /^[0-7]/.test(escape) ? String.fromCharCode(Number.parseInt(escape, 8)) : (ANSI.get(escape) ?? escape);
  });

const readWord = (word: Word, source: (node: { start: number; end: number }) => string, heredoc = false): Arg => {
  let plain = true;

  const text = (part: Word["parts"][number], quoted: boolean): string => {
    switch (part.type) {
      case "Lit":
        if (!quoted && /[*?]|\[.*\]|\{.*(?:,|\.\.).*\}|\{\}/.test(part.value)) plain = false;

        // A here-document escapes what double quotes do, but for the quote itself.
        return part.value.replace(heredoc ? /\\([\\$`])/g : quoted ? /\\(["\\$`])/g : /\\([^])/g, "$1");
      case "SglQuoted":
        return part.dollar ? ansi(part.value) : part.value;
      case "DblQuoted":
        return part.parts.map((inner) => text(inner, true)).join("");
      default:
        plain = false;

        return source(part);
    }
  };

  const value = word.parts.map((part) => text(part, false)).join("");
  const raw = source(word);

  // `$=name` and the like expand in zsh, though they read as text.
  return { raw, value, plain: plain && !/^\$[=~^]/.test(raw) };
};

/** A command's words without a parser: any with quotes or expansions can't be read. */
const roughly = (text: string) => {
  const [program = "", ...words] = text.split(/\s+/);

  return { program, args: words.map((word) => ({ raw: word, value: word, plain: /^[\w./@:+,=~-]+$/.test(word) })) };
};

/** How many words an option takes, its value included, or undefined when it isn't one of these. */
const optionWidth = (option: string, [short, long]: readonly [string, string]): number | undefined => {
  if (option.startsWith("--")) {
    const [name = "", value] = option.slice(2).split(/=([^]*)/);
    const known = long.split(" ").find((item) => item.replace(/:+$/, "") === name);

    if (known === undefined) return undefined;

    return value === undefined && /(?<!:):$/.test(known) ? 2 : 1;
  }

  for (let at = 1; at < option.length; at += 1) {
    const letter = option[at] ?? "";
    const found = short.indexOf(letter);

    if (found < 0 || letter === ":") return undefined;

    if (short[found + 1] === ":") return short[found + 2] !== ":" && at === option.length - 1 ? 2 : 1;
  }

  return 1;
};

/**
 * Where a runner's program comes among its words, past its options, their values and, for `sudo`, any `NAME=value`.
 * Undefined when an option isn't known, as it may or may not take the word after it.
 */
const pastOptions = (name: string, words: readonly Arg[]): number | undefined => {
  const options = OPTIONS.get(name) ?? ["", ""];
  let at = 1;

  while (at < words.length) {
    const value = words[at]?.value ?? "";

    if (value === "--") {
      at += 1;
      break;
    }

    if (SUDO.test(name) && /^\w+=/.test(value)) {
      at += 1;
    } else if (value.startsWith("-")) {
      const width = optionWidth(value, options);

      if (width === undefined) return undefined;

      at += width;
    } else break;
  }

  if (name !== "timeout") return at;

  // `timeout`'s duration comes before its program. A duration after that word means it was a variable's options.
  return DURATION.test(words[at + 1]?.value ?? "") ? undefined : at + 1;
};

/** The folders `sudo`'s `-D` and `-R` name, read past its options as `pastOptions` reads them. */
const sudoDirectories = (words: readonly Arg[]): readonly Directory[] => {
  const options = OPTIONS.get("sudo") ?? ["", ""];
  const directories: Directory[] = [];
  let at = 1;

  while (at < words.length) {
    const word = words[at];

    if (word === undefined || word.value === "--") break;

    if (/^\w+=/.test(word.value)) {
      at += 1;

      continue;
    }

    const width = word.value.startsWith("-") ? optionWidth(word.value, options) : undefined;

    if (width === undefined) break;

    const option = /^(?:-[ABbEeHiKklNnPSsVv]*[DR]|--(?:chdir|chroot)(?:=|$))/.exec(word.value);

    if (option !== null) {
      const rest = word.value.slice(option[0].length);
      const argument = rest === "" ? words[at + 1] : { ...word, value: rest };

      if (argument !== undefined) directories.push({ path: argument.value, plain: argument.plain });
    }

    at += width;
  }

  return directories;
};

/** `xargs`'s options, to tell the program it runs from a word that only follows it. */
const XARGS_OPTIONS = [
  "0a:d:E:e::I:i::L:l::n:oP:prs:tx",
  "null arg-file: delimiter: eof:: replace:: max-lines:: max-args: open-tty max-procs: interactive process-slot-var: no-run-if-empty max-chars: show-limits verbose exit help version",
] as const;

const xargsProgram = (words: readonly Arg[]): number | undefined => {
  let at = 1;

  while (words[at]?.value.startsWith("-") === true && words[at]?.value !== "--") {
    const width = optionWidth(words[at]?.value ?? "", XARGS_OPTIONS);

    if (width === undefined) return undefined;

    at += width;
  }

  return words[at]?.value === "--" ? at + 1 : at;
};

/** The placeholders `xargs`'s own options name, not those of a command it runs. */
const ownPlaceholders = (words: readonly Arg[]) => xargsPlaceholders(words.slice(0, xargsProgram(words)));

/** A program's name, without the directory when it's one of the usual ones for binaries. */
const programName = (path: string): string =>
  path.startsWith("/") ? posix.normalize(path).replace(USUAL_FOLDERS, "") : path;

/** An allow rule that names a command, rather than a program or everything, covers what that command runs. */
const namedAllow = (rules: readonly PermissionRule[], command: string): boolean => {
  const rule = rules.findLast((rule) => wildcardMatch("shell", rule.action) && wildcardMatch(command, rule.resource));

  return rule?.effect === "allow" && !/^[*?]|^\S+( \*|\*)?$/.test(rule.resource);
};

/** A word `env` takes as a `NAME=value`: its name expands nothing. */
const ENV_ASSIGNMENT = /^[^$`=]*=/;

/**
 * Reads `env`'s own options: where it moves to, the strings it splits, whether it runs anything and where its program
 * comes, past the last word when it names none. The program is undefined when an option isn't known.
 */
const readEnv = (words: readonly Arg[]) => {
  const directories: Directory[] = [];
  const scripts: string[] = [];
  const options = OPTIONS.get("env") ?? ["", ""];
  let runs = false;
  let known = true;
  let ended = false;
  let at = 1;

  while (at < words.length) {
    const word = words[at];

    if (word === undefined) break;

    if (!ended && word.value === "--") {
      ended = true;
      at += 1;
    } else if (!ended && word.value.startsWith("-")) {
      const width = optionWidth(word.value, options);
      const option = /^(?:-[iv0]*([uCaS])|--(unset|chdir|argv0|split-string)(?:=|$))/.exec(word.value);

      if (width === undefined) known = false;

      if (/^--(?:help|version)$/.test(word.value)) runs = true;

      if (option !== null) {
        const flag = option[1] ?? option[2];
        const rest = word.value.slice(option[0].length);
        const argument = rest === "" ? words[at + 1] : { ...word, value: rest };

        if (argument !== undefined && (flag === "C" || flag === "chdir")) {
          directories.push({ path: argument.value, plain: argument.plain });
        }

        // What follows the string is handed to what it runs, so nothing after it is `env`'s.
        if (argument !== undefined && (flag === "S" || flag === "split-string")) {
          scripts.push([argument.value, ...words.slice(at + (width ?? 1)).map((item) => item.raw)].join(" "));
          at = words.length;

          break;
        }
      }

      at += width ?? 1;
    } else if (ENV_ASSIGNMENT.test(word.value)) {
      // The first of these ends the options, so a dash after it starts the program's name.
      ended = true;
      at += 1;
    } else {
      // No program is usually named that way, so what runs isn't known.
      if (ended && word.value.startsWith("-")) known = false;

      runs = true;

      break;
    }
  }

  return { directories, scripts, program: known ? at : undefined, runs: runs || scripts.length > 0 };
};

/**
 * Where the program of a `dot run` comes: after its `--`, with nothing but its own options before that. Undefined
 * for any other `dot`.
 */
const dotProgram = (words: readonly Arg[]): number | undefined => {
  if (words[1]?.value !== "run") return undefined;

  for (let index = 2; index < words.length - 1; index += 1) {
    const word = words[index];

    if (word === undefined) break;

    if (word.raw === "--") return index + 1;

    if (!word.plain || !/^--(?:timeout|kill-after)(?:=|$)/.test(word.value)) break;

    if (word.value.includes("=")) continue;

    const value = words[(index += 1)];

    // Unquoted, a variable's value can be more than one word.
    if (value === undefined || !(value.plain || value.raw.startsWith('"'))) break;
  }

  return undefined;
};

/**
 * Where `flock`'s program comes: past its options and its lock file, or past the last word when what follows the
 * file isn't one. Undefined when an option isn't known.
 */
const flockProgram = (words: readonly Arg[]): number | undefined => {
  const file = pastOptions("flock", words);

  if (file === undefined) return undefined;

  const next = words[file + 1]?.value ?? "";

  // `-c` takes a script, which is read as one.
  if (next === "-c" || next === "--command") return words.length;

  // `flock` would run any other word with a dash there, `--` too, so what runs isn't known.
  return next.startsWith("-") ? undefined : file + 1;
};

/** Where `ionice`'s program comes: past its options, or past the last word when one of them names a process. */
const ioniceProgram = (words: readonly Arg[]): number | undefined => {
  const at = pastOptions("ionice", words);

  return at !== undefined && words.slice(1, at).some((word) => /^(?:-t*[pPu]|--(?:pid|pgid|uid)(?:=|$))/.test(word.value))
    ? words.length
    : at;
};

/**
 * Where `flock`'s program comes when the variable in its lock file's place is an option instead, and the word after
 * it the lock file. Only a word with `lock` in it is taken for one, or any path after an unquoted variable, so that
 * the arguments of an ordinary command under `flock "$lock"` aren't read as commands.
 */
const optionFirst = (words: readonly Arg[]): readonly number[] => {
  const file = pastOptions("flock", words);
  const variable = file === undefined ? "" : (words[file]?.raw ?? "");

  if (file === undefined || !WHOLE_VARIABLE.test(variable)) return [];

  const rest = words.toSpliced(file, 1);
  const next = words[file + 1]?.value ?? "";
  const lock = /lock/i.test(next) || (UNQUOTED_VARIABLE.test(variable) && /^[~.]?\//.test(next));

  return [lock ? flockProgram(rest) : undefined, ...optionFirst(rest)].flatMap((at) =>
    at === undefined ? [] : [at + 1],
  );
};

/**
 * Where the commands a `find`'s `-exec`, or a `mise exec`'s `--`, hands on start among its words, beside whatever the
 * other words say.
 */
const handedOn = (name: string, words: readonly Arg[]): readonly number[] => {
  if (name === "find") return words.flatMap((word, at) => (FIND_RUNS.test(word.value) ? [at + 1] : []));

  if (name === "flock") return optionFirst(words);

  if (name !== "mise") return [];

  const exec = words.findIndex((word) => /^(?:exec|x)$/.test(word.value));
  const dash = words.findIndex((word, index) => index > exec && word.raw === "--");

  return exec > 0 && dash > 0 ? [dash + 1] : [];
};

/** Where a runner's own words say its program is, by the runners whose words do. */
const PROGRAM_INDEX = new Map<string, (words: readonly Arg[]) => number | undefined>([
  ...[...OPTIONS.keys()].map((name) => [name, (words: readonly Arg[]) => pastOptions(name, words)] as const),
  ["env", (words) => readEnv(words).program],
  [
    "termctrl",
    (words) => {
      const at = terminalProgram(words.slice(1));

      return at === undefined ? undefined : at + 1;
    },
  ],
  ["dot", dotProgram],
  ["flock", flockProgram],
  ["ionice", ioniceProgram],
]);

/**
 * Where a shell's first operand comes among its words, reading from `from`: past its options and the word each `o` or
 * `O` takes, wherever in a cluster it is, or only at a cluster's end when `zsh` may have attached a name to the rest.
 */
const shellOperand = (args: readonly string[], from: number, attached = false): number => {
  let values = 0;
  let at = from;

  for (; at < args.length; at += 1) {
    const arg = args[at] ?? "";

    if (arg === "--" || arg === "-") return at + 1;

    if (/^--(?:rcfile|init-file)$/.test(arg)) values += 1;
    else if (/^[-+][A-Za-z]*$/.test(arg)) values += arg.match(attached ? /[oO]$/g : /[oO]/g)?.length ?? 0;
    else if (!/^[-+]/.test(arg)) {
      if (values === 0) break;

      values -= 1;
    }
  }

  return at;
};

/** Whether a file is the command's own input, by one of the names the system gives it. */
const isInput = (path: string): boolean =>
  /^(?:\/dev\/(?:stdin|fd\/0)|\/proc\/(?:thread-)?self\/fd\/0)$/.test(posix.normalize(path));

/** Whether a shell given these words reads its script from its input: none names another file, or `-s` comes first. */
const readsInput = (args: readonly string[]): boolean => {
  const file = shellOperand(args, 0);

  return (
    file >= args.length || isInput(args[file] ?? "") || args.slice(0, file).some((arg) => /^-[A-Za-z]*s[A-Za-z]*$/.test(arg))
  );
};

/** A command's words from the program the runners before it run, as their own options say. */
const unwrapped = (words: readonly Arg[]): readonly Arg[] => {
  const at = PROGRAM_INDEX.get(programName(words[0]?.value ?? ""))?.(words);

  return at === undefined || at <= 0 ? words : unwrapped(words.slice(at));
};

/** The ssh options whose value is the next word. */
const SSH_VALUED = /^-[^BbcDEeFIiJLlmOoPpQRSWw]*[BbcDEeFIiJLlmOoPpQRSWw]$/;

/**
 * Where `ssh`'s host and the command for it come among its words, each past the last word when there's none. Its
 * options may come before the host and after it.
 */
const sshOperands = (words: readonly Arg[]) => {
  let host = words.length;
  let at = 1;

  while (at < words.length) {
    const value = words[at]?.value ?? "";

    if (value === "--") {
      at += 1;

      if (host === words.length) host = at++;

      break;
    }

    if (value.startsWith("-")) at += SSH_VALUED.test(value) ? 2 : 1;
    else if (host === words.length) host = at++;
    else break;
  }

  return { host: Math.min(host, words.length), command: Math.min(at, words.length) };
};

// `ssh -G` only prints the settings for a host and connects to nothing. Alone with its host, as another option
// could name a config file that runs a command.
const onlyPrints = (words: readonly Arg[]): boolean => {
  const [, option, host, ...rest] = words;

  if (option?.value !== "-G" || host === undefined || rest.length > 0) return false;

  return (host.plain && !host.value.startsWith("-")) || /^"?\$(?:\w+|\{\w+\})"?$/.test(host.raw);
};

/** Whether what `ssh` runs takes its script from its input: nothing follows the host, or a shell naming no file. */
const remoteReadsInput = (words: readonly Arg[]): boolean => {
  if (onlyPrints(words)) return false;

  const { host, command } = sshOperands(words);

  if (words[host] === undefined) return false;

  const remote = words.slice(command).flatMap((word) => word.value.split(/\s+/).filter(Boolean));

  if (remote.length === 0) return true;

  const shell = remote.findIndex((word) => !/^(?:sudo|exec|-.*)$/.test(word));
  const program = programName(remote[shell] ?? "");
  const args = remote.slice(shell + 1);

  return /^(?:source|\.)$/.test(program) ? args.some(isInput) : SHELLS.has(program) && readsInput(args);
};

/**
 * Whether the command is an `env`, a `dot run`, or a `timeout` inside a script, with something to run. A script has
 * no other way to limit one of its commands; a `timeout` on the line itself is still steered to the shell tool's own.
 */
const wraps = (name: string, words: readonly Arg[], depth: number): boolean => {
  if (name === "env") return readEnv(words).runs;

  if (name === "dot") return dotProgram(words) !== undefined;

  return name === "timeout" && depth > 0 && words.length > 2;
};

/** What one walk of the whole tree finds, however deep it is nested. */
const survey = (tree: Script, source: (node: { start: number; end: number }) => string) => {
  /** Every literal other than the name in a `$name`. */
  const literals: string[] = [];
  /** The values assignments give the trust variable, however they are made. */
  const trustValues: Word[] = [];
  /** Every statement that runs a command or assigns. */
  const statements: Stmt[] = [];
  /** Every statement, of any kind, that redirects into a file. */
  const writes: Stmt[] = [];
  /** The assignments of what looking up a program prints, as the variable and the refusal for running it. */
  const miseVariables: (readonly [string, string])[] = [];

  /** Every list of two commands, as `a | b` or `a && b`. */
  const pipes: BinaryCmd[] = [];
  /** Every `for` loop, whose list says what its variable holds inside it. */
  const loops: ForClause[] = [];
  /** Whether `HOME` or `PWD` is set for the rest of the script, not just for one command. */
  let movesHome = false;

  JSON.stringify(tree, (key, node: Node | null) => {
    if (node?.type === "Lit" && key !== "param") literals.push(node.value);

    if (node?.type === "ForClause") loops.push(node);

    const assigns =
      node?.type === "DeclClause" ? node.args : node?.type === "CallExpr" && node.args.length === 0 ? node.assigns : [];

    movesHome ||= assigns.some((assign) => /^(?:HOME|PWD)$/.test(assign.name?.value ?? ""));

    if (node?.type === "Assign" && node.name?.value === TRUST_VARIABLE && node.value) trustValues.push(node.value);

    if (node?.type === "Assign" && node.name && node.value) {
      const program = lookedUp(source(node.value));

      if (program !== undefined) miseVariables.push([node.name.value, miseWhichMessage(program.name, program.by)]);
    }

    if (node?.type === "BinaryCmd") pipes.push(node);

    if (node?.type === "Stmt" && node.cmd?.type === "CallExpr") statements.push(node);

    if (node?.type === "Stmt" && node.redirs.some((redirect: Redirect) => writesFile(source(redirect)))) writes.push(node);

    return node;
  });

  return { literals, trustValues, statements, writes, miseVariables, pipes, movesHome, loops };
};

/**
 * Whether the line is one `ssh` command and runs nothing here: no second command, pipe, assignment or substitution,
 * and no option that names a command of this machine's.
 */
const runsOnlyOverSsh = async (parse: Parse, line: string): Promise<boolean> => {
  const tree = await parse(line).catch(() => undefined);
  const [stmt, ...others] = tree?.stmts ?? [];

  if (others.length > 0 || stmt?.cmd?.type !== "CallExpr" || stmt.cmd.assigns.length > 0) return false;

  const bytes = Buffer.from(line);
  const source = (node: { start: number; end: number }) => bytes.toString("utf8", node.start, node.end);
  const [program, ...words] = stmt.cmd.args;
  let substitutes = false;

  JSON.stringify(stmt, (_key, node: Node | null) => {
    substitutes ||= node?.type === "CmdSubst" || node?.type === "ProcSubst";

    return node;
  });

  return (
    program !== undefined &&
    source(program) === "ssh" &&
    !substitutes &&
    !words.some((word) => /(?:proxy|local|knownhosts)command|match\s+.*exec/i.test(readWord(word, source).value))
  );
};

/** Where a runner's own words move what it runs. */
const movedBy = (name: string, words: readonly Arg[], place: Place): Place => {
  const into = (directories: readonly Directory[]) =>
    directories.reduce((at, { path }) => movedTo(at, { raw: path, value: path }), place);

  if (name === "env") return into(readEnv(words).directories);

  if (name === "termctrl") {
    const cwd = readTermctrl(words.slice(1), homedir())?.cwd;

    return cwd === undefined ? place : movedTo(place, cwd);
  }

  const own = words.slice(1, pastOptions(name, words));

  if (name === "sudo") {
    // Under another root, even a path from `/` is somewhere else.
    if (own.some((word) => /^(?:-[A-Za-z]*R|--chroot)/.test(word.value))) return { ...place, unsure: true };

    if (own.some((word) => /^(?:-[ABbEeHkKnPSs]*i|--login)$/.test(word.value))) return elsewhere(place);

    return into(sudoDirectories(words));
  }

  if (name === "pkexec") return own.some((word) => word.value === "--keep-cwd") ? place : elsewhere(place);

  // A service starts in a folder of its own.
  if (name === "systemd-run") {
    return own.some((word) => /^(?:--scope|--same-dir|-[qGt]*d)$/.test(word.value)) ? place : elsewhere(place);
  }

  if (name !== "mise") return place;

  const at = words.findIndex((word) => /^(?:-C|--cd)(?:=|$)/.test(word.value));
  const attached = words[at]?.value.split("=")[1];
  const folder = attached === undefined ? words[at + 1] : { raw: attached, value: attached };

  return at < 0 || folder === undefined ? place : movedTo(place, folder);
};

/**
 * The statements of an `if` on the way to `at`: the conditions up to its branch, and that branch, as no other one
 * runs where it does.
 */
const branch = ({ cond, then, else: other }: IfClause, at: number): readonly (Stmt | null)[] => {
  if (then.some((stmt) => stmt !== null && stmt.start <= at && at < stmt.end)) return [...cond, ...then];

  return [...cond, ...(other ? branch(other, at) : [])];
};

/** The statements of a group, a loop or an `if` that run in the order written, on the way to `at`. */
const grouped = ({ cmd }: Stmt, at: number): readonly (Stmt | null)[] => {
  // A redirect or here-document on it is expanded before any of them run.
  if (!cmd || at < cmd.start || at >= cmd.end) return [];

  if (cmd.type === "Block" || cmd.type === "Subshell") return cmd.stmts;

  if (cmd.type === "IfClause") return branch(cmd, at);

  return cmd.type === "ForClause" || cmd.type === "WhileClause" ? cmd.do : [];
};

const read = async (
  parse: Parse,
  rules: readonly PermissionRule[],
  resources: ReadonlySet<string>,
  script: string,
  depth: number,
  covered: boolean,
  start: Place,
  found: Found,
): Promise<void> => {
  found.scripts += 1;

  if (depth > MAX_DEPTH || found.scripts > MAX_SCRIPTS || script.length > MAX_LENGTH || overBudget(found)) {
    markUnreadable(found);

    return;
  }

  const tree = await parse(script);
  const bytes = Buffer.from(script);
  const source = (node: { start: number; end: number }) => bytes.toString("utf8", node.start, node.end);

  const { literals, trustValues, statements, writes, miseVariables, pipes, movesHome, loops } = survey(tree, source);

  for (const [name, program] of miseVariables) found.miseVariables.set(name, program);

  /** Notes a program named by looking it up, in the word itself or through a variable. */
  const spot = (program: Arg) => {
    const held = /^"?\$\{?(\w+)\}?"?$/.exec(program.raw)?.[1];
    const named = lookedUp(program.raw);

    found.mise ??=
      named === undefined
        ? held === undefined
          ? undefined
          : found.miseVariables.get(held)
        : miseWhichMessage(named.name, named.by);
  };

  // Worked out once however many commands use a variable.
  let rewrites: boolean | undefined;
  const mentioned = new Map<string, number>();

  /** How often the script names a variable other than to expand it. */
  const mentions = (name: string): number => {
    const count = mentioned.get(name);

    if (count !== undefined) return count;

    const assignment = new RegExp(`^${name}(?:$|\\[|\\+?=)`);
    const counted = literals.filter((literal) => assignment.test(literal)).length;

    mentioned.set(name, counted);

    return counted;
  };

  const operator = ({ opPos }: BinaryCmd) => source({ start: opPos.offset, end: opPos.offset + 2 });

  /**
   * The statements that have surely run once `stmt` is done, or once it has succeeded. A chain's first part always
   * runs, the rest of an `&&` one only on success, and what a pipe or a background job sets stays in its own shell.
   */
  const ran = (stmt: Stmt | null, succeeded = false): readonly Stmt[] => {
    if (stmt === null || stmt.background) return [];

    const { cmd } = stmt;

    if (cmd?.type !== "BinaryCmd") return [stmt];

    const joined = operator(cmd);

    if (joined === "&&" && succeeded) return [...ran(cmd.x, true), ...ran(cmd.y, true)];

    return joined === "&&" || joined === "||" ? ran(cmd.x) : [];
  };

  /** The statements that have surely run by `at`, those of the groups it is in included. */
  const surely = (stmts: readonly (Stmt | null)[], at: number): readonly Stmt[] =>
    stmts.flatMap((stmt) => {
      if (stmt === null) return [];

      if (at < stmt.start || at >= stmt.end) return ran(stmt);

      const { cmd } = stmt;

      if (cmd?.type !== "BinaryCmd") return surely(grouped(stmt, at), at);

      if (!cmd.y || at < cmd.y.start) return surely([cmd.x], at);

      // The right side of `&&` runs once the left one has succeeded.
      const joined = operator(cmd);
      const before = joined === "&&" || joined === "||" ? ran(cmd.x, joined === "&&") : [];

      return [...before, ...surely([cmd.y], at)];
    });

  /**
   * The words of a value that expands only `~`, `$HOME` and `$PWD`, when its program is written out or is a path
   * from one of them that ends in a name written out. Undefined when the script sets either itself.
   */
  const heldPath = (value: Arg): readonly Arg[] | undefined => {
    if (value.plain && !value.raw.startsWith("~/")) return undefined;

    if (mentions("HOME") + mentions("PWD") > 0) return undefined;

    const words = value.value.split(/\s+/).filter(Boolean);
    const [program = ""] = words;

    if (!(PLAIN_TEXT.test(program) || FOLDER_PATH.test(program)) || !words.every((word) => FOLDER_WORD.test(word)))
      return undefined;

    return words.map((word) => ({ raw: word, value: word, plain: PLAIN_TEXT.test(word) && !word.startsWith("~") }));
  };

  /** The assignment a variable has where the script uses it: only when the script sets it once, before then. */
  const assignment = (expansion: string, at: number): Assign | undefined => {
    const name = /^\$(?:=?(\w+)|\{=?(\w+)\}|\{(\w+)\[@\]\})$/.exec(expansion)?.slice(1).find(Boolean);

    if (name === undefined || overBudget(found) || rewritten()) return undefined;

    // The name anywhere but in a `$name` may be a second assignment, `read name`, `for name in` and the like.
    if (mentions(name) !== 1) return undefined;

    for (const stmt of surely(tree.stmts, at)) {
      const cmd = stmt.cmd;

      // `export NAME=value` sets it as plainly as `NAME=value` on its own does.
      const assigns =
        cmd?.type === "CallExpr" && cmd.args.length === 0
          ? cmd.assigns
          : cmd?.type === "DeclClause" && cmd.variant?.value === "export"
            ? cmd.args
            : undefined;

      if (assigns === undefined || stmt.end > at) continue;

      const assign = assigns.find((item) => item.name?.value === name);

      if (assign === undefined || assign.append || assign.index) continue;

      return assign;
    }

    return undefined;
  };

  /** A word with each other variable in it filled in, when the script writes that one's value out too. */
  const filled = (word: Word, depth: number): Arg => {
    const read = readWord(word, source);
    const lookup = printedPath(read.raw);

    if (lookup !== undefined) return { raw: lookup, value: lookup, plain: false };

    // Single quotes keep a `$` as it is, and a substitution can't be worked out.
    if (read.plain || depth > MAX_DEPTH || /'|`|\$\(/.test(read.raw)) return read;

    let unread = false;

    const value = read.value.replace(/\$(?:(\w+)|\{(\w+)\})/g, (written, bare?: string, braced?: string) => {
      const name = bare ?? braced ?? "";

      if (name === "HOME" || name === "PWD") return written;

      const assign = assignment(`$${name}`, word.start);
      const inner = assign?.value ? filled(assign.value, depth + 1) : undefined;

      if (inner === undefined || !(inner.plain || inner.raw.startsWith("~/"))) unread = true;

      return inner?.value ?? written;
    });

    return unread || value === read.value ? read : { raw: value, value, plain: !/[$`*?[{]/.test(value) };
  };

  /** The value of a variable where the script uses it. */
  const assigned = (expansion: string, at: number): Arg | undefined => {
    const value = assignment(expansion, at)?.value;

    return value ? filled(value, 0) : undefined;
  };

  /**
   * The words a variable holds, when its value is plain text, an array of it or a path `heldPath` reads. Text with
   * spaces is split as the shell splits it.
   */
  const variable = (arg: Arg, at: number): readonly Arg[] | undefined => {
    const printed = printedPath(arg.raw);

    if (printed !== undefined) return [{ raw: printed, value: printed, plain: false }];

    const elements = assignment(arg.value, at)?.array?.elems;

    if (elements !== undefined && elements !== null) {
      const words = elements.flatMap((element) => (element.value ? [filled(element.value, 0)] : []));

      return words.length > 0 && words.every((word) => word.plain) ? words : undefined;
    }

    const value = assigned(arg.value, at);

    if (value === undefined) return undefined;

    // A path one of the usual lookups prints, whose file name is written out.
    const word = assignment(arg.value, at)?.value;

    if (!value.plain && word && printedPath(source(word)) !== undefined) return [value];

    const path = heldPath(value);

    if (path !== undefined) return path;

    const words = value.value.split(/\s+/).filter(Boolean);

    if (!value.plain || words.length === 0 || (words.length > 1 && words.some((word) => !PLAIN_TEXT.test(word))))
      return undefined;

    return words.map((word) => ({ raw: word, value: word, plain: true }));
  };

  /** The words `bash` makes of an unquoted `$name` whose value the script writes out, none of them for an empty one. */
  const spread = (word: Arg, at: number): readonly Arg[] | undefined => {
    const value = UNQUOTED_VARIABLE.test(word.raw) ? assigned(word.value, at) : undefined;

    if (value === undefined) return undefined;

    const apart = () =>
      value.value
        .split(/[ \t\n]+/)
        .filter(Boolean)
        .map((text) => ({ raw: text, value: text, plain: PLAIN_TEXT.test(text) }));

    return heldPath(value) ?? (value.plain ? apart() : undefined);
  };

  /** A command's words, split where this reading of the line splits them, and the same ones where it splits none. */
  const splitWords = (words: readonly Arg[], at: number): readonly Arg[] => {
    const parts = words.map((word) => spread(word, at));

    if (parts.every((part) => part === undefined)) return words;

    found.splittable = true;

    return found.splitting ? words.flatMap((word, index) => parts[index] ?? [word]) : words;
  };

  /** Whether the script can set variables in ways its words don't show. */
  const rewritten = (): boolean =>
    (rewrites ??= /(?:^|[;&|({\n])\s*(?:eval|source|\.)\s|\bprintf\s+-v|\b(?:declare|typeset|local)\s+-\w*n/.test(
      script,
    ));

  // Worked out once however many commands use a variable.
  let sure: readonly Stmt[] | undefined;

  /**
   * The words that give a variable its value at `at`: the list of the `for` it's in, or the one assignment that has
   * run by then. Undefined when anything else in the script could set it.
   */
  const setTo = (name: string, at: number): readonly Arg[] | undefined => {
    if (rewritten() || mentions(name) !== 1) return undefined;

    for (const { loop, start, end } of loops) {
      if (loop?.type === "WordIter" && loop.name?.value === name && at > start && at < end) {
        return loop.items?.map((word) => readWord(word, source));
      }
    }

    sure ??= tree.stmts.flatMap((item) => ran(item));

    for (const stmt of sure) {
      const cmd = stmt.cmd;

      const assigns =
        cmd?.type === "CallExpr" && cmd.args.length === 0
          ? cmd.assigns
          : cmd?.type === "DeclClause" && cmd.variant?.value === "export"
            ? cmd.args
            : undefined;

      if (assigns === undefined || stmt.end > at) continue;

      const assign = assigns.find((item) => item.name?.value === name);

      if (assign?.value && !assign.append && !assign.index) return [readWord(assign.value, source)];
    }

    return undefined;
  };

  /**
   * What one command runs, or each command of the script it hands a shell, each from its program past any runners.
   * Adds to `names` the script's variables that are handed its parameters.
   */
  const runBy = async (
    words: readonly Arg[],
    names: Set<string>,
    nesting = 0,
  ): Promise<readonly (readonly Arg[])[]> => {
    const call = unwrapped(words);
    const [program, ...args] = call;

    if (!SHELLS.has(programName(program?.value ?? "")) || nesting > MAX_DEPTH) return [call];

    const values = args.map((word) => word.value);
    const flag = values.findIndex((value) => /^-[A-Za-z]*c[A-Za-z]*$/.test(value));
    const code = flag < 0 ? undefined : values[shellOperand(values, flag)];

    if (code === undefined) return [call];

    // A script that can't be parsed is already what leaves the line unread.
    const inside = await parse(code).catch(() => undefined);

    if (inside === undefined) return [call];

    const bytes = Buffer.from(code);
    const text = (node: { start: number; end: number }) => bytes.toString("utf8", node.start, node.end);
    const calls: (readonly Arg[])[] = [];
    const { statements: ran, loops: looped } = survey(inside, text);
    const handed = (word: Word) => /^(?:\$[\d@*]|\{\})$/.test(readWord(word, text).value);

    // `for f; do` and `for f in "$@"` take them in turn.
    for (const { loop } of looped) {
      if (loop?.type === "WordIter" && loop.name && (loop.items ?? []).every(handed)) names.add(loop.name.value);
    }

    for (const stmt of ran) {
      if (stmt.cmd?.type !== "CallExpr" || overBudget(found)) continue;

      for (const { name, value } of stmt.cmd.assigns) {
        if (name && value && handed(value)) names.add(name.value);
      }

      calls.push(...(await runBy(stmt.cmd.args.map((word) => readWord(word, text)), names, nesting + 1)));
    }

    return calls;
  };

  /** The first word of each `-exec` of a `find` that deletes what was found. */
  const removingIn = async (args: readonly Arg[]): Promise<ReadonlySet<Arg>> => {
    const removing = new Set<Arg>();

    for (const at of handedOn("find", args)) {
      const end = args.findIndex((word, index) => index >= at && /^[;+]$/.test(word.value));
      const words = args.slice(at, end < 0 ? undefined : end);
      const [first] = words;
      const inScript = SHELLS.has(programName(unwrapped(words)[0]?.value ?? ""));

      // A script is only handed what was found when `{}` is among its words.
      if (first === undefined || (inScript && !words.some((word) => word.value.includes("{}")))) continue;

      const names = new Set<string>();

      if (deletesFound(await runBy(words, names), inScript, names)) removing.add(first);
    }

    return removing;
  };

  const places = placesIn(tree.stmts, { ...start, moved: start.moved || movesHome }, source, (word) =>
    readWord(word, source),
  );

  // A child shell may be handed another home by any mention of it, as `env HOME=x bash -c` does.
  const handsHome = mentions("HOME") + mentions("PWD") > 0;

  const inner = (text: string, allowed: boolean, place: Place) =>
    read(parse, rules, resources, text, depth + 1, allowed, { ...place, moved: place.moved || handsHome }, found);

  /** The text a pipe gives each statement after it: here-documents, and what `echo` or `printf` is to print. */
  const piped = new Map<Stmt, readonly string[]>();

  /** The here-documents and here-strings a statement is given. */
  const bodies = (stmt: Stmt): readonly string[] =>
    stmt.redirs.flatMap((redirect) => {
      const { hdoc, word } = redirect;

      if (hdoc) {
        // A quoted delimiter keeps the body as written; without one a backslash escapes as in double quotes.
        const text = word && /['"\\]/.test(source(word)) ? source(hdoc) : readWord(hdoc, source, true).value;

        return text ? [text] : [];
      }

      return word && source(redirect).startsWith("<<<") ? [readWord(word, source).value] : [];
    });

  /** What a statement feeds a pipe that is written on the line. */
  const printed = (stmt: Stmt): readonly string[] => {
    if (stmt.cmd?.type !== "CallExpr") return bodies(stmt);

    const [head, ...rest] = splitWords(stmt.cmd.args.map((word) => readWord(word, source)), stmt.start);
    const name = programName(head?.value ?? "");

    if (name !== "echo" && name !== "printf") return bodies(stmt);

    const words = rest.flatMap((word) => (/^(?:-[neE]+|--)$/.test(word.value) ? [] : [word.value]));

    // Each of `printf`'s words may be a line of its own.
    return [...bodies(stmt), words.join(name === "echo" ? " " : "\n").replaceAll("\\n", "\n")];
  };

  /** The words a statement writes out, as `xargs` would take them. */
  const output = (stmt: Stmt): readonly Arg[] => {
    const split = (text: string): readonly Arg[] =>
      text.split(/\s+/).filter(Boolean).map((word) => ({ raw: word, value: word, plain: PLAIN_TEXT.test(word) }));

    /** A word `echo` prints, as the ones `xargs` takes it for. A `~` from inside quotes stays as written. */
    const apart = (word: Arg): readonly Arg[] => {
      const pieces = word.value.split(/(?:\s|\\[n0t])+/).filter(Boolean);
      const quoted = /["']/.test(word.raw);

      return pieces.length === 1 && pieces[0] === word.value
        ? [word]
        : pieces.map((piece) => ({
            raw: quoted && piece.startsWith("~") ? `\\${piece}` : piece,
            value: piece,
            plain: PLAIN_TEXT.test(piece),
          }));
    };

    const given = bodies(stmt).flatMap(split);

    if (stmt.cmd?.type !== "CallExpr") return given;

    const [head, ...rest] = unwrapped(splitWords(stmt.cmd.args.map((word) => readWord(word, source)), stmt.start));
    const name = programName(head?.value ?? "");

    if (name === "find") return [...given, ...listed(rest).map((start) => ({ ...start, plain: false }))];

    if (name === "echo") return [...given, ...rest.filter((word) => !/^-[neE]+$/.test(word.value)).flatMap(apart)];

    if (name !== "printf") return given;

    const [format, ...values] = rest.filter((word) => word.value !== "--");
    const literal = format?.value.includes("%") === false ? split(format.value.replaceAll(/\\[n0]/g, "\n")) : [];

    return [...given, ...literal, ...values];
  };

  /** What `xargs` is given by a pipe, for each statement after one. */
  const fedBy = new Map<Stmt, readonly Arg[]>();

  for (const { opPos, x, y } of pipes) {
    if (!/^\|(?!\|)/.test(source({ start: opPos.offset, end: opPos.offset + 2 }))) continue;

    const within = (side: Stmt | null) =>
      statements.filter((stmt) => side !== null && stmt.start >= side.start && stmt.end <= side.end);

    const texts = within(x).flatMap(printed);

    const last = x?.cmd?.type === "BinaryCmd" ? x.cmd.y : x;

    for (const stmt of within(y)) {
      piped.set(stmt, [...(piped.get(stmt) ?? []), ...texts]);

      if (last !== null) fedBy.set(stmt, output(last));
    }
  }

  /** Reads what a here-document, a here-string or a pipe gives a shell to run. */
  const heredocs = async (stmt: Stmt, allowed: boolean, place: Place) => {
    for (const text of [...bodies(stmt), ...(piped.get(stmt) ?? [])]) await inner(text, allowed, place);
  };

  /** Records the command `words` make, then whatever it runs in turn. */
  const run = async (
    words: readonly Arg[],
    stmt: Stmt,
    allowed: boolean,
    seen: (text: string) => boolean,
    place: Place,
    guessed = false,
  ) => {
    const head = words[0];

    if (head === undefined) return;

    spot(head);

    // A variable in front of a literal name (`"$dir/gh"`) still says which program it is.
    const tail = head.plain ? undefined : /\/([\w.@+-]+)$/.exec(head.value)?.[1];
    const unreadable = !head.plain && tail === undefined;

    if (unreadable) found.unreadable = true;

    const names = tail === undefined ? [programName(head.value)] : [head.raw, tail];
    const removing = names.includes("find") ? await removingIn(words.slice(1)) : undefined;
    const held = (variable: string) => setTo(variable, stmt.start);

    for (const name of names) {
      const text = [name === head.value ? head.raw : name, ...words.slice(1).map((word) => word.raw)].join(" ");
      const unquoted = [name, ...words.slice(1).map((word) => word.value)].join(" ");

      const args = words.slice(1);

      found.commands.push({ text, unquoted, program: name, args, seen: seen(text), covered: allowed, wraps: wraps(name, words, depth), guessed, place, held, removing, unreadable });
    }

    const name = tail ?? programName(head.value);
    const written = words.map((word) => word.raw).join(" ");

    try {
      if (SHELLS.has(name)) {
      const args = words.slice(1).map((word) => word.value);
      const flag = args.findIndex((arg) => /^-[A-Za-z]*c[A-Za-z]*$/.test(arg));

      if (flag >= 0) {
        // The first word that isn't an option, and the one past the values `o` and `O` take. All are read, as `zsh`
        // may attach a name to its `o` instead.
        const near = args.slice(flag + 1).find((arg) => !/^[-+]/.test(arg));

        const operands = [near, args[shellOperand(args, flag)], args[shellOperand(args, flag, true)]];

        // A script held in a variable is read too, beside the word that holds it.
        const held = operands.map((word) => assigned(word ?? "", stmt.start)?.value);

        for (const code of new Set([...operands, ...held])) {
          if (code !== undefined) await inner(code, allowed, place);
        }
      } else if (readsInput(args)) {
        await heredocs(stmt, allowed, place);
      }
    } else if (/^(?:source|\.)$/.test(name)) {
      if (words.slice(1).some((word) => isInput(word.value))) await heredocs(stmt, allowed, place);
    } else if (name === "eval") {
      await inner(
        words
          .slice(words[1]?.value === "--" ? 2 : 1)
          .map((word) => word.value)
          .join(" "),
        allowed,
        place,
      );
      } else if (RUNNERS.has(name)) {
        await runner(name, words, stmt, allowed, place);
      }
    } catch (error) {
      found.unreadableAt ??= written;

      throw error;
    }
  };

  /** The words of `env`, `mise` and `ssh` that hold a command line or move somewhere else. */
  const ownOptions = async (name: string, given: readonly Arg[], stmt: Stmt, allowed: boolean, place: Place) => {
    const written = given.map((word) => word.raw).join(" ");
    let words = given;

    // These take `NAME=value` words, which the shell doesn't see as assignments.
    if (/^(?:env|sudo|doas|pkexec)$/.test(name)) {
      for (const word of words) {
        const value = word.value.startsWith(`${TRUST_VARIABLE}=`) ? word.value.slice(TRUST_VARIABLE.length + 1) : "";

        if (value !== "" && !isScratchFolders(value)) found.denied ??= TRUST_MESSAGE;
      }
    }

    if (name === "ssh") {
      // Options and a host held in variables stand for the words the script gave them: `$=name` is split, and a
      // `$name` that holds one word is that word.
      words = words.flatMap((word) => {
        const held = UNQUOTED_VARIABLE.test(word.raw) ? variable(word, stmt.start) : undefined;

        return held !== undefined && (held.length === 1 || /^\$\{?=/.test(word.raw)) ? held : [word];
      });

      if (onlyPrints(words)) return;

      // The remote shell runs what follows the host, joined. Which word the host is takes a table of ssh's
      // options, so the line from each word on is read as that script.
      const quoted = /\s/.test(words.at(-1)?.value ?? "");
      let parsed = false;
      let failed = false;

      // Where the host comes, or soon after: the options and their values don't count towards the limit.
      const operand = words.findIndex(
        (word, index) => index > 0 && !word.value.startsWith("-") && !words[index - 1]?.value.startsWith("-"),
      );

      const limit = (operand < 0 ? words.length : operand) + 11;
      const { command } = sshOperands(words);

      for (const [index, word] of words.entries()) {
        // The word the remote command starts at is read however it is written, as it is the program there.
        const starts = index === command;

        if (!starts && (index < 2 || word.value.startsWith("-") || (index >= limit && !/\s/.test(word.value)))) continue;

        // `-o Name=value` is an option's argument, before the host or ahead of another option: what follows it isn't
        // a command.
        const option = words[index - 1]?.raw === "-o" && index < operand;

        if (!starts && /^\w+=\S*$/.test(word.value) && (option || words[index + 1]?.value.startsWith("-"))) continue;

        // A quoted, globbed or variable word is an argument or the host, unless it is the whole script, as `"$CMD"`.
        const script = starts || (index === words.length - 1 && /^\$|`/.test(word.value));

        if ((!word.plain || word.raw !== word.value) && !/\s/.test(word.value) && !script) continue;

        const line = words
          .slice(index)
          .map((item) => item.value)
          .join(" ");

        const { unreadable, unreadableOther, unreadableAt, mise } = found;
        const from = found.commands.length;

        // Only the reading from where the remote command starts is sure to be what runs there.
        const there = starts ? overSsh(place) : { ...overSsh(place), unsure: true };

        try {
          await inner(line, allowed, there);
          parsed = true;

          // Well past the host, a word is more likely an argument than the start of the remote command.
          if (!starts && operand >= 0 && index > operand + 1) {
            if (!/\s/.test(word.value)) mark(found, from, { guessed: true });

            found.mise = mise;
          }
        } catch (error) {
          // Starting at the host or an option's argument can split a loop in two, so only the quoted script must parse.
          if (/\s/.test(word.value)) throw error;

          failed = true;
        }

        // Before a quoted script, a variable it sets can't be followed from here, and its own reading says enough.
        if (quoted && !starts && !/\s/.test(word.value)) {
          found.unreadable = unreadable;
          found.unreadableOther = unreadableOther;
          found.unreadableAt = unreadableAt;
        }
      }

      if (failed && !parsed) markUnreadable(found, written);

      // A remote shell with no script of its own runs what it is given.
      const last = words.findLast((word) => !word.value.startsWith("-"));

      if (SHELLS.has(last?.value ?? "") || remoteReadsInput(words)) await heredocs(stmt, allowed, overSsh(place));
    } else if (name === "sudo") {
      found.directories.push(...sudoDirectories(words));
    } else if (name === "env") {
      const env = readEnv(words);

      found.directories.push(...env.directories);

      for (const script of env.scripts) await inner(script, allowed, movedBy(name, words, place));
    } else if (name === "termctrl") {
      const terminal = readTermctrl(words.slice(1), homedir());

      if (terminal === undefined) return;

      if (terminal.cwd) found.directories.push({ path: terminal.cwd.value, plain: terminal.cwd.plain });

      if (terminal.typed === "") return;

      // Input sent in pieces over one line is judged as what it adds up to.
      const typed = `${found.typed.get(terminal.session) ?? ""}${terminal.typed}`;

      found.typed.set(terminal.session, typed);

      // Typed text needn't be a script, and one that can't be read asks without losing the rest of the line.
      try {
        await inner(typed, false, place);
      } catch {
        markUnreadable(found, written);
      }
    } else if (name === "flock") {
      for (const [index, word] of words.entries()) {
        const option = /^(?:-[nsxuFo]*c|--command(?:=|$))/.exec(word.value);
        const script = option && (word.value.slice(option[0].length) || words[index + 1]?.value);

        if (script) await inner(script, allowed, place);
      }
    } else if (name === "mise") {
      for (const [index, word] of words.entries()) {
        if (word.value === "--") break;

        const option = /^(?:-c|--command(?:=|$))/.exec(word.value);
        const script = option && (word.value.slice(option[0].length) || words[index + 1]?.value);

        if (script) await inner(script, allowed, movedBy(name, words, place));
      }
    }
  };

  // A runner's options say where its program is, and every other word that could be one is judged as if a command
  // started there too, so a word wrongly taken for a value is still read.
  const runner = async (name: string, words: readonly Arg[], stmt: Stmt, allowed: boolean, place: Place) => {
    if (name === "command" && /^-[vV]$/.test(words[1]?.value ?? "")) return;

    const written = words.map((word) => word.raw).join(" ");
    let segments: (readonly Arg[])[] = name === "ssh" ? [] : [words.slice(1)];
    const wrapped = name === "dot" ? dotProgram(words) : undefined;

    if (wrapped !== undefined) {
      segments = [words.slice(wrapped)];
    } else if (name === "mise" || name === "dot") {
      const at = words.findIndex((word) => (name === "dot" ? word.value === "run" : /^(?:exec|x)$/.test(word.value)));

      segments = at < 0 ? [] : [words.slice(at + 1)];
    } else if (name === "termctrl") {
      const at = terminalProgram(words.slice(1));

      segments = at === undefined ? [] : [words.slice(at + 1)];
    } else if (name === "find") {
      segments = words.flatMap((word, at) => {
        if (!FIND_RUNS.test(word.value)) return [];

        const end = words.findIndex((other, index) => index > at && /^[;+]$/.test(other.value));

        return [words.slice(at + 1, end < 0 ? undefined : end)];
      });
    }

    // Where what `xargs` runs starts, in the commands found.
    let from = name === "xargs" ? found.commands.length : undefined;
    let placeholders = name === "xargs" ? ownPlaceholders(words) : [];

    await ownOptions(name, words, stmt, allowed, place);

    for (const segment of segments) {
      const [opening] = segment;

      // `-execdir` runs in the folder of what it found.
      let moving =
        name === "find" && opening !== undefined && words[words.indexOf(opening) - 1]?.value.endsWith("dir") === true
          ? elsewhere(place)
          : movedBy(name, words, place);

      // Where `xargs`'s program starts.
      const fedAt = new Set<number>();

      const noteXargs = (own: readonly Arg[], from: number) => {
        const at = xargsProgram(own);

        if (at !== undefined) fedAt.add(from + at);
      };

      if (name === "xargs") noteXargs(words, -1);

      // A substitution where the program goes, as in `env X=1 $(which tool)`, may be the program despite its spaces.
      const programFrom = (from: number) =>
        segment.findIndex(
          (word, index) => index >= from && (!NOT_A_PROGRAM.test(word.value) || SUBSTITUTION.test(word.value)),
        );

      // Where the runner's own words say its program is. A command `find` runs starts its segment.
      const ownProgram = PROGRAM_INDEX.get(name)?.(words);

      if (ownProgram === undefined && OPTIONS.has(name)) markUnreadable(found, written);

      let first =
        name === "find" ? 0 : ownProgram === undefined ? programFrom(0) : ownProgram - (words.length - segment.length);

      // Whether that's from the runner's words, rather than a guess at which word could be a program.
      const placed = name === "find" || ownProgram !== undefined;

      // Whether the program's place is unknown, so that a word left out for the limit may be it.
      let unplaced = !placed;

      // Where `sudo`'s program starts, past its options and their values.
      let start = SUDO.test(name) ? first : undefined;

      // Where each command a wrapped `find`, `mise exec` or `flock` hands on starts.
      const runs = new Set(
        name === "mise" || name === "flock"
          ? handedOn(name, words).map((at) => at - (words.length - segment.length))
          : [],
      );

      for (const [index, word] of segment.entries()) {
        if (overBudget(found)) break;

        // Only guesses are cut short: the program, wherever the runners' words put it, is always read. A `mise exec`'s
        // `--` says where its program is.
        if (index >= MAX_WORDS && index !== first && index !== start && !runs.has(index)) {
          if (unplaced && runs.size === 0) markUnreadable(found, written);

          continue;
        }

        // What follows `mise exec -- which` is what it looks up, not what it runs.
        if (name === "mise" && index > first && segment[first]?.raw === "which" && segment[first - 1]?.raw === "--") break;

        // Where the program most likely is, a variable is followed; a quoted word further on is an argument.
        const atProgram = index === first || index === start || runs.has(index);

        const sure =
          atProgram ||
          fedAt.has(index) ||
          (!placed &&
            segment
              .slice(0, index)
              .every((before) => NOT_A_PROGRAM.test(before.value) || RUNNERS.has(programName(before.value))));

        const running = sure ? moving : { ...moving, unsure: true };
        const held = atProgram && !word.plain ? variable(word, stmt.start) : undefined;
        const program = held?.[0] ?? word;

        if (index === start) spot(program);

        // A quoted or escaped name where a runner's program goes is refused, as it is at the start of a line.
        if (
          atProgram &&
          (placed || runs.has(index)) &&
          program === word &&
          word.plain &&
          word.raw !== word.value &&
          !word.value.includes("/") &&
          !NOT_A_PROGRAM.test(word.value)
        ) {
          found.denied ??= DISGUISED_MESSAGE;
        }

        if (!atProgram && NOT_A_PROGRAM.test(program.value)) continue;

        if (!atProgram && (!program.plain || (program.raw !== program.value && !program.value.includes("/"))))
          continue;

        const rest = [...(held?.slice(1) ?? []), ...segment.slice(index + 1)];
        const found_ = programName(program.value);

        // `eval` and `export` are builtins, so only another builtin runs them: elsewhere they're subcommands, as in `nix eval`.
        if (/^(?:eval|export)$/.test(found_) && !/^(?:builtin|command|nocorrect|noglob|time)$/.test(name)) continue;

        // What a runner in the list runs is among the words still to come.
        if (RUNNERS.has(found_)) {
          const own = [program, ...rest];

          // A wrapper's own program, past its options, is read as the first one is.
          const lookup = found_ === "command" && /^-[vV]$/.test(rest[0]?.value ?? "");
          const at = PROGRAM_INDEX.get(found_)?.(own);
          const inSegment = (ownIndex: number) => index + ownIndex - (held?.length ?? 1) + 1;

          if (SUDO.test(found_) && at !== undefined) start = inSegment(at);

          if (atProgram && !lookup) {
            if (at !== undefined) first = inSegment(at);
            else if (OPTIONS.has(found_)) {
              markUnreadable(found, written);
              first = programFrom(index + 1);
            } else if (found_ === "dot" && rest[0]?.value === "run") unplaced = true;
          }

          if (atProgram) {
            for (const ownIndex of handedOn(found_, own)) runs.add(inSegment(ownIndex));
          }

          if (found_ === "xargs") {
            // An earlier `xargs` with no placeholder still adds its words to the end, whatever a later one fills.
            // Where both name one, a word may hold either. An outer one still fills a later command that names it.
            const mine = ownPlaceholders(own);
            const appended = from !== undefined && placeholders.length === 0;
            const named = own.slice(at ?? own.length).some((item) => placeholders.some((p) => item.value.includes(p)));

            placeholders = appended || (mine.length === 0 && !named) ? [] : [...placeholders, ...mine];
            from ??= found.commands.length;
            noteXargs(own, index);
          }

          await ownOptions(found_, own, stmt, allowed, running);

          if (sure) moving = movedBy(found_, own, moving);

          found.commands.push({
            text: [found_, ...rest.map((item) => item.raw)].join(" "),
            unquoted: [found_, ...rest.map((item) => item.value)].join(" "),
            program: found_,
            args: rest,
            seen: false,
            covered: allowed,
            // A `timeout` that `flock` or `systemd-run` starts isn't the line's own.
            wraps: wraps(found_, own, /^(?:flock|systemd-run)$/.test(name) ? depth + 1 : depth),
            place: running,
            held: (variable) => setTo(variable, stmt.start),
            removing: found_ === "find" ? await removingIn(rest) : undefined,
          });
        } else {
          // Words that are `sudo`'s own aren't its program, and those before it don't make `ha` an argument.
          const guessed =
            index < (start ?? 0) ||
            !segment
              .slice(start ?? 0, index)
              .every((before) => NOT_A_PROGRAM.test(before.value) || RUNNERS.has(programName(before.value)));

          await run([program, ...rest], stmt, allowed, () => false, running, guessed);
        }
      }
    }

    if (from !== undefined) mark(found, from, { fed: placeholders, input: fedBy.get(stmt) ?? output(stmt) });
  };

  // Before the assignments are left behind: each statement is judged without them.
  for (const word of trustValues) {
    const value = readWord(word, source);
    // A path from a folder isn't worked out here: only plain text says which folders these are.
    const held = value.plain ? undefined : variable(value, word.start)?.[0];

    if (!isScratchFolders((held?.plain ? held : value).value)) found.denied ??= TRUST_MESSAGE;
  }

  for (const stmt of statements) {
    if (stmt.cmd?.type !== "CallExpr") continue;

    if (overBudget(found)) {
      markUnreadable(found);

      return;
    }

    const { args } = stmt.cmd;
    const typed = args.map((word) => readWord(word, source));
    const words = splitWords(typed, stmt.start);
    const head = words[0];

    const first = args[0];
    const last = args.at(-1);

    if (head === undefined || first === undefined || last === undefined) continue;

    const written = source({ start: first.start, end: last.end });

    // The statement up to its last word, so without the body of a here-document.
    const whole = source({
      start: stmt.start,
      end: Math.max(last.end, ...stmt.redirs.map((redirect) => redirect.word?.end ?? 0)),
    });

    const held = head.plain ? undefined : variable(head, stmt.start);
    const program = held?.[0] ?? head;
    const command = held === undefined ? words : [...held, ...words.slice(1)];

    // A quoted or escaped name is one the rules can't match, so it is refused, unless it's a quoted path.
    if (program === head && head.plain && head.raw !== head.value && !head.value.includes("/")) {
      found.denied ??= DISGUISED_MESSAGE;
    }

    if (programName(program.value) === "env" && !readEnv(command).runs) found.denied ??= NO_COMMAND;

    const allowed = covered || namedAllow(rules, written) || namedAllow(rules, whole);
    const asWritten = stmt.start === first.start;

    const from = found.commands.length;

    await run(
      command,
      stmt,
      allowed,
      // Split words aren't what the rules read, so they've had their say only where the same rule speaks to both.
      (text) => depth === 0 &&
        (words === typed
          ? program === head && text === [head.raw, ...words.slice(1).map((word) => word.raw)].join(" ")
          : ruleFor(rules, text) === ruleFor(rules, written)) &&
        (resources.has(written) || (asWritten && resources.has(whole))),
      places.get(stmt) ?? elsewhere(start),
    );

    // The statement's own command comes first. Only the line's own `grep`, `jq` or `git` counts, not one a wrapper
    // or shell runs, and not one on a line that may set where it is looked up. Nor is text only text when the
    // output goes to a file.
    const own = found.commands[from];

    if (own === undefined || depth > 0) continue;

    const setsPath = mentions("PATH") + mentions("path") > 0;
    const redirected = writes.some((outer) => outer.start <= stmt.start && stmt.end <= outer.end);

    const blanked = setsPath
      ? undefined
      : own.program === "git"
        ? withoutSettings(own.args, !redirected)
        : /^(?:grep|jq)$/.test(own.program) && !redirected
          ? withoutText(own.program, own.args)
          : undefined;

    if (blanked !== undefined) {
      found.commands[from] = { ...own, blanked };
      found.greps.set(written, blanked);
      found.greps.set(whole, blanked);
    } else {
      found.others.add(written).add(whole);
    }
  }
};

/** Whether `path` is absolute and already in its plainest form, so a rule on it can't be dodged by how it is spelled. */
const isPlainAbsolute = (path: string): boolean =>
  path.startsWith("/") && path !== "/" && !path.endsWith("/") && posix.normalize(path) === path;

/** The effect of moving to a directory, judged as core judges a `cd` there: an `external_directory` request. */
const directoryEffect = (directory: Directory, rules: readonly PermissionRule[]): PermissionEffect => {
  if (!directory.plain || !isPlainAbsolute(directory.path)) return "ask";

  const effect = evaluateRules(rules, "external_directory", `${directory.path}/*`);

  // The command's relative paths resolve inside it, so a directory holding a denied path (`~/.config/gh/hosts.yml`) asks.
  const holdsDenied = rules.some(
    (rule) =>
      rule.effect === "deny" &&
      wildcardMatch("external_directory", rule.action) &&
      rule.resource.split(/[*?]/, 1).join("").startsWith(`${directory.path}/`),
  );

  return holdsDenied ? strictest([effect, "ask"]) : effect;
};

// Only the ask for `termctrl` as a whole: one that names more of the command stands.
const TERMCTRL_RULE = /^termctrl \*$/;

// What can put a link where a later `termctrl` writes.
const LINKS = /^(?:ln|cp|mv|rsync|tar|unzip|bsdtar|git)$/;

// The ask for `gh` over `ssh`, which its pattern also gives a word that only ends in it, such as `high `.
const GH_OVER_SSH = /^ssh \*gh \*$/;

const GH_WORD = /(?<![\w-])gh(?![\w-])/;

// `HOME` named other than to read it, so `$HOME` may not be the home folder.
const HOME_SET = /(?<![$\w]|\$\{)HOME(?!\w)/;

const FILE_REDIRECT = /[ \t]+(?:[12&])?>>?[ \t]*("[^"]*"|'[^']*'|[^\s'"<>|&;]+)$/;

/**
 * What the `shell.listed` rules say of a command, and the text to prompt for; rules for every action don't
 * list anything.
 */
const listing = (rules: readonly PermissionRule[], command: Command) => {
  const written = [command.text, command.unquoted];

  const hits = written.map((text) => {
    const rule = rules.findLast(
      (rule) => wildcardMatch(LISTED_ACTION, rule.action) && wildcardMatch(text, rule.resource),
    );

    const listed = rule !== undefined && rule.action !== "*";

    return { text, effect: listed ? rule.effect : ("allow" as const) };
  });

  const asked = hits.flatMap((hit) => (hit.effect === "ask" ? [hit.text] : []));

  return {
    effect: strictest(hits.map((hit) => hit.effect)),
    as: asked.some((text) => written.includes(text)) ? command.text : (asked[0] ?? command.text),
  };
};

/** Picks the message for a request that would ask, from the commands it runs and the rules it was judged under. */
export type Steer = (commands: readonly string[], rules: readonly PermissionRule[] | undefined) => string | undefined;

export interface ShellRequest {
  /** The parsed commands of the request. */
  readonly resources: readonly string[];
  /** The whole command line, when known: it also holds the assignments and what OpenCode couldn't split. */
  readonly line?: string;
  /** Where the line runs, when known. */
  readonly directory?: string;
  /** The session's own directory, which the write tool's rules take paths against, when known. */
  readonly location?: string;
  /** The effect the rules and saved approvals gave the request as written. */
  readonly incoming: PermissionEffect;
  /** The agent's and session's rules, or undefined when they couldn't be read. */
  readonly rules: readonly PermissionRule[] | undefined;
  /** The message for a request that would ask but has a proper route, which turns the ask into a deny. */
  readonly steer?: Steer;
  /** Whether removing the worktree at a path would lose something; without it, any removal might. */
  readonly loses?: (path: string) => Promise<boolean>;
  /** Told each part of a request that ends in a prompt, with the rule or the reason that made it. */
  readonly report?: (asked: AskedPart) => void;
  readonly parser: Promise<Parse | undefined>;
}

/** A part of a line that asks. */
export interface AskedPart {
  readonly part: string;
  /** The pattern of the rule that asks about it. */
  readonly rule?: string;
  /** Why it asks, when no rule does. */
  readonly reason?: string;
}

export interface ShellVerdict {
  /** The effect of the request, once any listed command in it is approved. */
  readonly effect: PermissionEffect;
  readonly message?: string;
  /** The commands to prompt for under `shell.listed`. */
  readonly listed: readonly string[];
}

/** The verdict on one reading of the request's line, which `found` collects. */
const judgeReading = async (
  request: ShellRequest,
  parse: Parse | undefined,
  found: Found,
): Promise<ShellVerdict> => {
  const { resources, incoming, steer } = request;

  // Only the rules that can apply, as a long line has many commands to try them on.
  const rules = (request.rules ?? []).filter((rule) =>
    ["shell", LISTED_ACTION, "external_directory"].some((action) => wildcardMatch(action, rule.action)),
  );

  if (parse === undefined) {
    found.commands.push(...resources.map((text) => ({ ...roughly(text), text, unquoted: text, seen: true, covered: false })));

    if (resources.some((resource) => MAY_WRAP.test(resource))) markUnreadable(found);
  } else {
    const seen = new Set(resources.map((resource) => resource.trim()));

    try {
      for (const script of request.line === undefined ? resources : [request.line]) {
        await read(parse, rules, seen, script, 0, false, placeAt(request.directory), found);
      }
    } catch {
      markUnreadable(found);
    }
  }

  const judge = (command: string) => evaluateRules(rules, "shell", command);

  if (overBudget(found)) {
    found.commands.length = Math.min(found.commands.length, MAX_COMMANDS);
    markUnreadable(found);
  }

  // Whether the rule that asks about this is one of the given form.
  const asksForForm = (command: string, form: RegExp) => {
    const rule = rules.findLast((rule) => wildcardMatch("shell", rule.action) && wildcardMatch(command, rule.resource));

    return rule?.effect === "ask" && form.test(rule.resource);
  };

  // What a removal would lose matters only here, so a line over ssh, whose worktrees are another machine's, is
  // left to the rules.
  let worktreeRefusal: string | undefined;

  if (
    found.commands.some(({ program, args }) => changesWorktrees(program, args)) &&
    !(parse !== undefined && request.line !== undefined && (await runsOnlyOverSsh(parse, request.line)))
  ) {
    const change = await worktreeChange(
      request.line ?? resources.join("\n"),
      request.directory,
      request.loses ?? (async () => true),
    );

    if ("refusal" in change) worktreeRefusal = change.refusal;
    else {
      const lost = change.losing.filter(
        // Judged as the tool's own request for losing it, so the two agree.
        (path) =>
          evaluateRules(request.rules ?? [], "git.write discard", `git_discard worktree_remove other ${path}`) !== "allow",
      );

      // Refused, so it is never a prompt.
      if (lost.length > 0) worktreeRefusal = THEIRS(lost);
      else if (change.unjudged === true) worktreeRefusal = UNANSWERED;
    }
  }

  // A shell with no script of its own may run what a `grep` prints, so then its text counts. So does it
  // without the line, which alone shows where the output goes.
  const runsInput = found.commands.some(
    ({ program, args }) =>
      program === "source" ||
      program === "." ||
      (program === "ssh" && remoteReadsInput([{ raw: program, value: program, plain: true }, ...args])) ||
      (SHELLS.has(program) && !args.some((arg) => /^-[A-Za-z]*c[A-Za-z]*$/.test(arg.value))),
  );

  const textOnly = request.line !== undefined && !runsInput;

  // What a `grep` or `jq` is judged by: every rule, less the asks only its text matches. One that names it stays.
  // A `git` is judged by every rule.
  const heeded = (blanked: string | undefined) => {
    if (blanked === undefined || blanked.startsWith("git ") || !textOnly) return rules;

    const [program = ""] = blanked.split(" ", 1);

    return rules.filter(
      (rule) => rule.effect !== "ask" || rule.resource.startsWith(program) || wildcardMatch(blanked, rule.resource),
    );
  };

  // Whether the rules let this run, and list nothing of it for a prompt.
  const passes = (command: string) => {
    const rule = rules.findLast(
      (rule) => wildcardMatch(LISTED_ACTION, rule.action) && wildcardMatch(command, rule.resource),
    );

    return judge(command) === "allow" && (rule === undefined || rule.action === "*" || rule.effect === "allow");
  };

  // A command with quoted or escaped words is also judged as if typed plainly. A rule that names it as written keeps
  // its allow, but a deny of the plain form stands.
  const shellEffect = (applying: readonly PermissionRule[], command: Command): PermissionEffect => {
    const raw = evaluateRules(applying, "shell", command.text);

    if (command.unquoted === command.text) return raw;

    const plain = evaluateRules(applying, "shell", command.unquoted);

    if (plain === "deny") return "deny";

    return raw === "allow" && namedAllow(applying, command.text) ? raw : strictest([raw, plain]);
  };

  // What the write tool asks of the rules for a file, so a line let through writes no further than it would.
  const writable = (file: string) => {
    const { location } = request;
    const all = request.rules ?? [];

    if (location === undefined) return false;

    return (
      evaluateRules(all, "edit", file) === "allow" &&
      evaluateRules(all, "edit", posix.relative(location, file)) === "allow" &&
      (file.startsWith(`${location}/`) || evaluateRules(all, "external_directory", `${posix.dirname(file)}/*`) === "allow")
    );
  };

  const spaced = (command: string) => command.replace(/\s+/g, " ");

  const linked = found.commands.some(({ program }) => LINKS.test(programName(program)));
  const homeSet = HOME_SET.test(request.line ?? "");

  /** Whether a path as written is a scratch file the line may write. */
  const scratchFile = (path: string | undefined) =>
    !linked && path !== undefined && isScratch(path, "file", homedir()) && writable(path);

  /** A command without the redirects after it that only send its output to nowhere or to a scratch file. */
  const unredirected = (command: string): string => {
    const bare = command.replace(TRAILING_REDIRECTS, "");
    const redirect = FILE_REDIRECT.exec(bare);
    const target = redirect?.[1] ?? "";

    return redirect !== null && !(homeSet && /[$~]/.test(target)) && scratchFile(fixedPath(target, homedir()))
      ? unredirected(bare.slice(0, redirect.index))
      : bare;
  };

  // A terminal is somewhere a password could be asked for and typed, so one beside `sudo` still asks.
  const raises = found.commands.some(({ program }) => SUDO.test(programName(program)));

  // Whether a `termctrl` only acts on its own terminal and writes in a scratch folder. What it runs and types there
  // is judged by itself. Quotes don't hide it from a rule that names more of it.
  const keeps = ({ program, args, text, unquoted }: Command) => {
    const onlyForm = (command: string) => judge(command) === "allow" || asksForForm(command, TERMCTRL_RULE);

    if (raises || program !== "termctrl" || !onlyForm(text) || !onlyForm(unquoted)) return false;

    if (homeSet && args.some((word) => /[$~]/.test(word.raw))) return false;

    const terminal = readTermctrl(args, homedir());

    return terminal !== undefined && terminal.files.every(scratchFile);
  };

  // The commands as written that may go ahead: none whose words also stand for one that may not.
  const withheld = new Set(found.commands.filter((command) => !keeps(command)).map(({ text }) => spaced(text)));

  const kept = new Set(
    found.commands.filter(keeps).flatMap(({ text }) => (withheld.has(spaced(text)) ? [] : [spaced(text)])),
  );

  // Whether only a word that ends in `gh` made this ask: the other rules let it run, and what it runs is read.
  // `$'...'` escapes can separate `gh` with a letter like `\n`, so never let one pass here.
  const midWord = (command: string) =>
    textOnly &&
    !command.includes("$'") &&
    !GH_WORD.test(command) &&
    asksForForm(command, GH_OVER_SSH) &&
    evaluateRules(
      rules.filter((rule) => !GH_OVER_SSH.test(rule.resource)),
      "shell",
      command,
    ) === "allow";

  const midWordCommand = (applying: readonly PermissionRule[], command: Command) => {
    if (command.text.includes("$'")) return false;

    const forms = [command.text, command.unquoted];

    return (
      forms.some(midWord) &&
      forms.every((form) => evaluateRules(applying, "shell", form) === "allow" || midWord(form))
    );
  };

  const commands = found.commands.map((command) => {
    const applying = heeded(command.blanked);

    const own =
      (kept.has(spaced(command.text)) || midWordCommand(applying, command)) &&
      shellEffect(applying, command) !== "deny";

    // A `git` that runs without its harmless settings and what it looks for is listed for neither.
    const plainGit = textOnly && command.blanked?.startsWith("git ") === true && passes(command.blanked);

    const listed = plainGit ? { effect: "allow" as const, as: command.text } : listing(applying, command);

    return {
      ...command,
      shell: own ? ("allow" as const) : shellEffect(applying, command),
      // What core was asked about: the command as written.
      written: evaluateRules(applying, "shell", command.text),
      listed: listed.effect,
      listedAs: listed.as,
    };
  });

  const directories = found.directories.map((directory) => directoryEffect(directory, rules));
  const denied = commands.find((command) => command.shell === "deny" || command.listed === "deny");

  if (found.denied !== undefined) return { effect: "deny", message: found.denied, listed: [] };

  if (denied !== undefined) {
    const guidance = shellGuidance(denied.text) ?? shellGuidance(denied.unquoted);
    // Core refuses one of the line's own commands by itself, unless only its plain form is denied.
    const refused = denied.seen && (denied.unquoted === denied.text || denied.written === "deny");

    const message = refused
      ? undefined
      : `The command it wraps, \`${denied.text}\`, is denied by the permission rules.${guidance === undefined ? "" : ` ${guidance}`}`;

    return { effect: "deny", message, listed: [] };
  }

  if (worktreeRefusal !== undefined) return { effect: "deny", message: worktreeRefusal, listed: [] };

  // A `git` setting that could run a program asks however it is written. The rules on `git -C` ask about theirs.
  const setsGit = ({ program, args, text }: Command) =>
    program === "git" &&
    (setsFromEnvironment(args) || clonesWithProgram(args) || (setsProgram(args) && !text.startsWith("git -C ")));

  // A `git worktree` add, remove, move or prune and a `mise trust` are refused where they would be a prompt, as
  // with a variable for the program.
  const prompting = commands.find((command) => {
    const { program, args } = command;
    const variable = program.startsWith("$");

    const trusts = (variable || program === "mise") && args.some((word) => word.value === "trust");

    const changes =
      (variable || program === "git") && /^(?:add|remove|move|prune)$/.test(worktreeVerb(args)?.value ?? "");

    return (
      (trusts || changes) &&
      (variable || directories.includes("ask") || command.shell === "ask" || command.listed === "ask" || setsGit(command))
    );
  });

  if (prompting !== undefined) {
    return {
      effect: "deny",
      message: `Nothing was run: write \`${prompting.text}\` with the program and any folder written out and no git settings, or use the tool (\`tools.git.worktree_add\`, \`tools.git.worktree_remove\`, \`tools.git.worktree_prune\` or \`tools.mise.trust\` through execute).`,
      listed: [],
    };
  }

  const deletion = found.commands.map(wholeDelete).find((refusal) => refusal !== undefined);

  if (deletion !== undefined) return { effect: "deny", message: deletion, listed: [] };

  // `ha-bridge` takes its domain and subcommand written out, so one that can't be read is refused, not asked.
  const hidden = commands.some(
    (command) => !command.guessed && posix.basename(command.program) === "ha-bridge" && hidesSubcommand(command),
  );

  if (hidden) return { effect: "deny", message: UNREAD_BRIDGE_MESSAGE, listed: [] };

  if (directories.includes("deny")) {
    return { effect: "deny", message: "`env` or `sudo` moves to a directory the permission rules deny.", listed: [] };
  }

  // Any `env` or `dot run`, and a script's `timeout`, ask about the form, not about what they run.
  const formOnly = (command: Command) =>
    command.wraps === true && asksForForm(command.text, /^(?:env|timeout|dot run)\b/);

  const listed = [...new Set(commands.filter((command) => command.listed === "ask").map((command) => command.listedAs))];

  // A listed command gets its own prompt, so an ask that comes only from that and from `env *` is settled by
  // judging what's inside. The request may hold a listed command with its assignments still on it, or with the
  // spacing it was written with.
  const prompted = new Set(listed.map(spaced));

  // Core's ask for a line's `grep` or `jq` that only its text brought on, or for a `git` that only its harmless
  // settings or what it looks for did.
  const onlyText = (resource: string) => {
    const text = resource.trim();
    const bare = text.replace(ASSIGNMENTS, "").replace(TRAILING_REDIRECTS, "");
    const known = [text, bare].find((form) => found.greps.has(form));
    const blanked = known === undefined || found.others.has(known) ? undefined : found.greps.get(known);

    if (blanked === undefined || judge(resource) !== "ask") return false;

    // A `git` that only lost its settings reads the same wherever its output goes.
    return blanked.startsWith("git ")
      ? (textOnly || !/ _(?= |$)/.test(blanked)) && passes(blanked)
      : evaluateRules(heeded(blanked), "shell", resource) === "allow";
  };

  const scratch =
    incoming !== "ask" || parse === undefined || !request.line?.includes("<<") || found.unreadable
      ? undefined
      : await scratchWrites(parse, request.line).catch(() => undefined);

  const bodies = scratch?.files.every(writable) ? scratch.writes : undefined;

  // Core's ask for a scratch file's here-document that only its body brought on.
  const onlyBody = (resource: string) => {
    const without = bodies?.get(resource.trim());

    return without !== undefined && judge(resource) === "ask" && passes(without);
  };

  // Core's ask for a `dot run` that only its form brought on.
  const runsOnly = (resource: string) =>
    asksForForm(resource, /^dot run\b/) &&
    commands.some(
      (command) => command.wraps === true && command.program === "dot" && spaced(resource.trim()).startsWith(spaced(command.text)),
    );

  const settles = (resource: string) => {
    const bare = resource.trim().replace(ASSIGNMENTS, "");

    const terminal = kept.has(spaced(unredirected(bare))) && asksForForm(resource, TERMCTRL_RULE);

    return (
      asksForForm(resource, /^env\b/) ||
      runsOnly(resource) ||
      prompted.has(spaced(bare)) ||
      terminal ||
      midWord(resource.trim()) ||
      onlyText(resource) ||
      onlyBody(resource)
    );
  };

  const settled =
    incoming === "ask" &&
    resources.some(settles) &&
    resources.every((resource) => judge(resource) === "allow" || settles(resource));

  const asks = commands.filter(
    (command) =>
      (!command.seen || (command.unquoted !== command.text && command.written === "allow")) &&
      !command.covered &&
      command.shell === "ask" &&
      !formOnly(command),
  );

  // A subcommand that can't be read could be any of the listed ones, so it goes where they go: a prompt under
  // `shell.listed`, unless one is listed already. Rules with nothing for that prompt leave it an ordinary ask.
  const unread = commands
    .filter((command) => command.listed !== "ask" && hidesSubcommand(command))
    .map((command) => `${UNREAD_PREFIX}${command.text}`);

  const prompts = unread.filter((text) => {
    const rule = rules.findLast((rule) => wildcardMatch(LISTED_ACTION, rule.action) && wildcardMatch(text, rule.resource));

    return rule?.action !== "*" && rule?.effect === "ask";
  });

  const effect = strictest([
    settled ? "allow" : incoming,
    ...directories,
    found.commands.some(setsGit) ? "ask" : "allow",
    found.unreadable || prompts.length < unread.length || asks.some((command) => command.listed !== "ask")
      ? "ask"
      : "allow",
  ]);

  // In place of any prompt, as the program can be called by its name. A line that runs as it is stays so.
  if (found.mise !== undefined && (effect === "ask" || listed.length + prompts.length > 0)) {
    return { effect: "deny", message: found.mise, listed: [] };
  }

  if (effect === "ask" || asks.length > 0) {
    const open = commands
      .filter((command) => !command.covered && !formOnly(command))
      .map((command) => command.text);

    const message = steer?.(open.length > 0 ? open : resources, request.rules);

    if (message !== undefined) return { effect: "deny", message, listed: [] };
  }

  if (effect === "ask" && request.report !== undefined) {
    const asking = (part: string): AskedPart => ({ part, rule: ruleFor(rules, part)?.resource });

    // A word the shell has to fill in where the program goes, when its tail isn't readable either.
    const unreadablePrograms: AskedPart[] = found.unreadable
      ? found.commands.flatMap(({ program, text, unreadable }) => {
          if (!unreadable) return [];

          const name = /\$\{?=?(\w+)/.exec(program)?.[1];

          return [{ part: text, reason: name === undefined ? "the program can't be read" : `\`$${name}\` can't be read` }];
        })
      : [];

    const asked: AskedPart[] = [
      ...found.commands
        .filter(setsGit)
        .map(({ text }) => ({ part: text, reason: "a git setting that could run a program" })),
      ...(settled ? [] : resources.filter((resource) => judge(resource) === "ask" && !settles(resource)).map(asking)),
      ...asks
        .filter((command) => command.listed !== "ask")
        .map((command) => asking(judge(command.text) === "ask" ? command.text : command.unquoted)),
      ...unreadablePrograms,
      ...(found.unreadable && (found.unreadableOther || unreadablePrograms.length === 0)
        ? [{ part: found.unreadableAt ?? request.line ?? resources.join("; "), reason: "part of the line can't be read" }]
        : []),
      ...found.directories
        .filter((_, index) => directories[index] === "ask")
        .map(({ path }) => ({ part: path, reason: "a folder the rules don't allow by themselves" })),
    ];

    for (const part of asked) request.report(part);
  }

  return { effect, listed: [...listed, ...new Set(prompts)] };
};

/** The stricter of two readings' verdicts: a refusal, then any prompt either of them makes. */
const stricter = (written: ShellVerdict, split: ShellVerdict): ShellVerdict => {
  if (written.effect === "deny") return written;

  if (split.effect === "deny") return split;

  return {
    effect: strictest([written.effect, split.effect]),
    // Each reading can list a command the other doesn't, so the prompt shows both.
    listed: [...new Set([...written.listed, ...split.listed])],
  };
};

const reading = (splitting: boolean): Found => ({
  splitting,
  splittable: false,
  commands: [],
  directories: [],
  typed: new Map(),
  greps: new Map(),
  others: new Set(),
  unreadable: false,
  unreadableOther: false,
  miseVariables: new Map(),
  scripts: 0,
  deadline: Date.now() + TIME_LIMIT,
});

/**
 * The effect of a shell request, judging each command it runs. It never turns `ask` into `allow`, except for the
 * ask the rules give `env ...` itself, which is only there because `env` hides the command, for one a
 * `grep` got only for the text it looks for, for one a scratch file's here-document got only for what it
 * says, and for the one `termctrl *` gives a command that keeps to its own terminal and scratch files. Anything that can't be read
 * asks. A line with an unquoted variable it writes the value of is also judged
 * with that value split into words, as `bash` runs it, and gets the stricter of the two.
 */
export const judgeShell = async (request: ShellRequest): Promise<ShellVerdict> => {
  // Loading the parser doesn't count against the time to read the line.
  const parse = await request.parser;
  const written = reading(false);
  const verdict = await judgeReading(request, parse, written);

  if (!written.splittable || verdict.effect === "deny") return verdict;

  // The ask the rules gave the request as written is the first reading's to settle; the second only adds to it.
  return stricter(verdict, await judgeReading({ ...request, incoming: "allow" }, parse, reading(true)));
};

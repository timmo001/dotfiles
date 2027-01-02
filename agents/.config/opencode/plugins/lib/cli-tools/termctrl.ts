/**
 * What a `termctrl` command does beyond the session's own terminal, which is what the rules ask about: the command
 * it runs there, the input it types and the files it writes. One that can't be read is left to the rules.
 */
import { fixedPath } from "./scratch-writes";
import type { Arg } from "./wrapped-commands";

export interface Termctrl {
  /** The session it types into, for input split over several commands. */
  readonly session: string;
  /** The input it types, written as a script: text as it is, and a new line for Enter. */
  readonly typed: string;
  /** The files it writes. */
  readonly files: readonly string[];
  /** The folder its command runs in. */
  readonly cwd?: Arg;
}

// These only act on a session that is already there, and write no file of their choosing.
const OWN = new Set(["wait", "stop", "mark", "markers", "mouse", "resize", "status", "list", "logs"]);

const READ = new Set(["show", "save", "start", "run", "send", "video", "restart"]);

const SWITCHES = new Set([
  "pipe",
  "hide-cursor",
  "pointer-overlay",
  "pointer-reduced-motion",
  "footer",
  "include-startup",
]);

const VALUED = new Set(
  "cell-width cell-height padding font-family pixel-ratio cols rows input recording at-marker at-ms color settle-ms deadline-ms initial-delay-ms wait-for max-bytes cwd host format out record send pace-ms fps edit tail-ms".split(
    " ",
  ),
);

const KEYS = /^(?:escape|up|down|left|right|tab|shift-tab|backspace|delete|home|end|page-up|page-down|ctrl-[a-z])$/;

const ENTER = /^(?:enter|ctrl-m|ctrl-j)$/;

// ffmpeg picks what it writes by the ending.
const VIDEO = /\.(?:mp4|webm|mov|mkv|gif)$/;

const SHORT = new Map([
  ["o", "out"],
  ["s", "send"],
]);

const ABOUT = /^(?:--help|-h|--version|-V)$/;

/** The script that input types, or undefined when some of it isn't text or a known key. */
const script = (inputs: readonly string[]): string | undefined => {
  let typed = "";

  for (const input of inputs) {
    if (input.startsWith("text:")) typed += input.slice(5);
    else if (ENTER.test(input)) typed += "\n";
    // Completion can end a word.
    else if (input === "tab") typed += " ";
    else if (!KEYS.test(input)) return undefined;
  }

  return typed;
};

// A word whose only expansion is `$HOME` before a path, so it is still one word the script can read.
const AT_HOME = /^(?:--[a-z-]+=|-o=?)?("?)\$(?:HOME|\{HOME\})\/[\w./@+,:=% -]*\1$/;

const OPTION = /^(?:--[a-z-]+=|-o=?)/;

/** Where the command `termctrl` runs in a terminal starts, among the words after the program's name. */
export const terminalProgram = (args: readonly Arg[]): number | undefined => {
  const at = args.findIndex((word) => word.raw === "--");

  return at < 0 || !/^(?:show|save|start|run)$/.test(args[0]?.value ?? "") ? undefined : at + 1;
};

export const readTermctrl = (args: readonly Arg[], home: string): Termctrl | undefined => {
  const nothing = { session: "", typed: "", files: [] };
  const [first, second] = args;
  const sub = first?.value ?? "";

  if (first === undefined || !first.plain) return undefined;

  if (ABOUT.test(sub)) return args.length === 1 ? nothing : undefined;

  if (OWN.has(sub) || (second !== undefined && ABOUT.test(second.value) && args.length === 2)) return nothing;

  if (!READ.has(sub)) return undefined;

  const runs = terminalProgram(args);
  const words = args.slice(1, runs === undefined ? undefined : runs - 1);

  // A word the shell expands could be any option, or the `--` before a command.
  if (words.some((word) => !word.plain && !AT_HOME.test(word.raw))) return undefined;

  const positional: Arg[] = [];
  const inputs: string[] = [];
  const formats: string[] = [];
  let out: string | undefined;
  let record: string | undefined;
  let cwd: Arg | undefined;

  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];

    if (word === undefined) break;

    const { value } = word;

    if (!value.startsWith("-") || value === "-") {
      positional.push(word);
      continue;
    }

    const [, long, longValue, short, shortValue] = /^(?:--([a-z-]+)(?:=(.*))?|-([os])(?:=?(.+))?)$/s.exec(value) ?? [];
    const flag = long ?? SHORT.get(short ?? "");
    const attached = longValue ?? shortValue;

    if (flag === undefined) return undefined;

    if (SWITCHES.has(flag) && attached === undefined) continue;

    if (!VALUED.has(flag)) return undefined;

    const next = attached ?? words[(index += 1)]?.value;

    // The shell leaves a `~` further into a word as it is.
    if (next === undefined || (attached?.startsWith("~") ?? (next !== "-" && next.startsWith("-")))) return undefined;

    if (flag === "send") {
      inputs.push(next);

      // One `--send` takes every input up to the next option.
      while (attached === undefined) {
        const input = words[index + 1]?.value;

        if (input === undefined || input.startsWith("-")) break;

        inputs.push(input);
        index += 1;
      }
    } else if (flag === "format") formats.push(next);
    else if (flag === "out" || flag === "record" || flag === "cwd") {
      // The word as written, which says whether the shell expands the `~` or `$HOME` in it.
      const raw = (words[index]?.raw ?? "").replace(OPTION, "");
      const path = fixedPath(raw, home);

      if (flag === "cwd") cwd = { raw, value: path ?? next, plain: path !== undefined };
      else if (path === undefined || (flag === "out" ? out : record) !== undefined) return undefined;
      else if (flag === "out") out = path;
      else record = path;
    }
  }

  const [name, ...rest] = positional.map((word) => word.value);

  if (sub === "send") inputs.push(...rest);
  // A replacement command, or a command without `--`.
  else if (rest.length > 0) return undefined;

  if ((sub === "start" || sub === "run") && (runs === undefined || name === undefined)) return undefined;

  if (sub === "send" && (name === undefined || inputs.length === 0)) return undefined;

  const typed = script(inputs);

  if (typed === undefined) return undefined;

  const files: string[] = [];

  if (record !== undefined) files.push(record);

  if (sub === "save" || sub === "video") {
    if (out === undefined || (sub === "video" && !VIDEO.test(out))) return undefined;

    // Several formats make `--out` the stem of one file each.
    files.push(out, ...(formats.length > 1 ? formats.map((format) => `${out}.${format}`) : []));
  } else if (out !== undefined) return undefined;

  return { session: name ?? "", typed, files, cwd };
};

/**
 * A `termctrl video` export into a scratch folder. It writes only `--out` and runs nothing from the recording or
 * its flags, so the rules needn't ask about it.
 */
import { homedir } from "node:os";
import type { Stmt } from "sh-syntax";
import { REDIRECT } from "./agent-worktrees";
import { fixedPath, isScratch } from "./scratch-writes";
import type { Parse } from "./wrapped-commands";

export interface ScratchVideo {
  /** The `termctrl video` command, less `nice` and its redirects. */
  readonly command: string;
  /** The file it writes. */
  readonly out: string;
}

const SWITCHES = new Set([
  "--pointer-overlay",
  "--pointer-reduced-motion",
  "--hide-cursor",
  "--footer",
  "--include-startup",
]);

const VALUED = new Set([
  "--cell-width",
  "--cell-height",
  "--padding",
  "--font-family",
  "--pixel-ratio",
  "--out",
  "--fps",
  "--edit",
  "--tail-ms",
]);

/** A word with nothing to expand. zsh expands a bare one that starts with `~` or `=`. */
const PLAIN = /^(?:'[^'\n]*'|"[^"$`\\\n]*"|[\w./@:+,-][\w./@:+,=-]*)$/;

// ffmpeg picks what it writes by the ending.
const VIDEO = /\.(?:mp4|webm|mov|mkv|gif)$/;

const HARMLESS_REDIRECT = new RegExp(`^(?:${REDIRECT.source})$`);

const NICE = /^(?:nice(?: -n -?\d+| -\d+)?)?$/;

/** The file a `termctrl video` writes, when its words are all ones that keep it to that file. */
const output = (args: readonly string[], home: string): string | undefined => {
  let out: string | undefined;
  let recording: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const word = args[index] ?? "";

    if (!word.startsWith("-")) {
      if (recording !== undefined) return undefined;

      recording = fixedPath(word, home);

      if (recording === undefined) return undefined;

      continue;
    }

    if (SWITCHES.has(word)) continue;

    const [, long, longValue, short] = /^(?:(--[a-z-]+)(?:=(.*))?|-o=?(.*))$/s.exec(word) ?? [];
    const flag = short === undefined ? long : "--out";

    if (flag === undefined || !VALUED.has(flag)) return undefined;

    // `-o` on its own takes the next word.
    const attached = word === "-o" ? undefined : (longValue ?? short);
    const value = attached ?? args[(index += 1)];

    // The shell leaves a `~` further into a word as it is, and clap reads a separate `-` word as a flag.
    if (value === undefined || (attached === undefined ? /^["']?-/.test(value) : value.startsWith("~"))) return undefined;

    if (flag === "--out") {
      const path = fixedPath(value, home);

      if (out !== undefined || path === undefined || !VIDEO.test(path) || !isScratch(path, "file", home)) {
        return undefined;
      }

      out = path;
    } else if (flag === "--edit" ? fixedPath(value, home) === undefined : !PLAIN.test(value)) return undefined;
  }

  return recording === undefined ? undefined : out;
};

/**
 * The line's first command, when it is such an export, alone or behind `nice`. Only the first: one before it could
 * put a link where the export writes. Undefined for any other line, or one that can't be read.
 */
export const scratchVideo = async (parse: Parse, line: string): Promise<ScratchVideo | undefined> => {
  if (line.includes("\r")) return undefined;

  const bytes = Buffer.from(line);
  const source = (node: { start: number; end: number }) => bytes.toString("utf8", node.start, node.end);
  let stmt: Stmt | null | undefined = (await parse(line)).stmts[0];

  while (stmt?.cmd?.type === "BinaryCmd") {
    const operator = bytes.toString("utf8", stmt.cmd.opPos.offset, stmt.cmd.opPos.offset + 2);

    // zsh's `&|` and `&!` after a chain put all of it in the background.
    if (stmt.negated || stmt.background || stmt.coprocess || stmt.disown || stmt.redirs.length > 0) return undefined;

    if (operator !== "&&" && operator !== "||") return undefined;

    stmt = stmt.cmd.x;
  }

  if (!stmt || stmt.negated || stmt.background || stmt.coprocess || stmt.disown) return undefined;

  if (stmt.cmd?.type !== "CallExpr" || stmt.cmd.assigns.length > 0) return undefined;

  if (!stmt.redirs.every((redirect) => HARMLESS_REDIRECT.test(source(redirect)))) return undefined;

  const words = stmt.cmd.args.map(source);
  const at = words.indexOf("termctrl");

  // Nothing before it, or `nice` bare, `nice -n <number>` or `nice -<number>`.
  if (at < 0 || words[at + 1] !== "video" || !NICE.test(words.slice(0, at).join(" "))) return undefined;

  const out = output(words.slice(at + 2), homedir());

  return out === undefined ? undefined : { command: words.slice(at).join(" "), out };
};

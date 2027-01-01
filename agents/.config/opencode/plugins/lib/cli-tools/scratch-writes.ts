/**
 * Lines that only write here-documents to scratch files, whose bodies are never run, so the rules needn't ask
 * about what they say.
 */
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import type { Redirect, Stmt } from "sh-syntax";
import type { Parse } from "./wrapped-commands";

export interface ScratchWrites {
  /** Each write with its body, as OpenCode puts it to the rules, and the same without the body. */
  readonly writes: ReadonlyMap<string, string>;
  /** Every file the line writes. */
  readonly files: readonly string[];
}

/** A path with nothing to expand but `~` or `$HOME` at its start, and no `..`. */
export const fixedPath = (raw: string, home: string): string | undefined => {
  const [, quote = "", inner = raw] = /^(["'])(.*)\1$/s.exec(raw) ?? [];
  const prefix = quote === "" ? /^(?:~|\$HOME|\$\{HOME\})(?=\/)/ : /^\$(?:HOME|\{HOME\})(?=\/)/;
  const path = quote === "'" ? inner : inner.replace(prefix, () => home);
  const allowed = quote === "" ? /^\/[\w./@+,:=%-]*$/ : /^\/[\w./@+,:=% -]*$/;

  if (!allowed.test(path) || path.split("/").includes("..")) return undefined;

  return posix.normalize(path).replace(/\/$/, "");
};

/** Whether `path` is in a scratch folder, with no symbolic link from that folder down and no hard-linked file. */
export const isScratch = (path: string, kind: "file" | "directory", home: string): boolean => {
  const root = [`${home}/.cache/agent-scratch`, "/tmp/opencode"].find(
    (root) => path.startsWith(`${root}/`) || (kind === "directory" && path === root),
  );

  if (root === undefined) return false;

  const below = posix.relative(root, path).split("/").filter(Boolean);

  for (let depth = 0; depth <= below.length; depth++) {
    const stats = lstatSync(posix.join(root, ...below.slice(0, depth)), { throwIfNoEntry: false });

    if (stats === undefined) return true;

    // A file with a second name could be one from outside the folder.
    const wanted =
      depth === below.length && kind === "file" ? stats.isFile() && stats.nlink === 1 : stats.isDirectory();

    if (!wanted) return false;
  }

  return true;
};

/**
 * The writes of a line made of nothing but `cat` or `tee` writing a here-document with a quoted marker to scratch
 * files, and `mkdir -p` in the scratch folders. Undefined for any other line, or one that can't be read.
 */
export const scratchWrites = async (parse: Parse, line: string): Promise<ScratchWrites | undefined> => {
  if (line.includes("\r")) return undefined;

  const home = homedir();
  const tree = await parse(line);
  const bytes = Buffer.from(line);
  const source = (node: { start: number; end: number }) => bytes.toString("utf8", node.start, node.end);
  const writes = new Map<string, string>();
  const files: string[] = [];

  /** Notes where a write's body is, when its marker is quoted and its closing line is there. */
  const heredoc = (stmt: Stmt, redirect: Redirect): boolean => {
    const operator = /^0?<<(-?)/.exec(source(redirect));
    const quoted = redirect.word === null ? null : /^(?:'([\w.-]+)'|"([\w.-]+)"|\\([\w.-]+))$/.exec(source(redirect.word));
    const body = redirect.hdoc;

    if (operator === null || quoted === null || !body || bytes[body.start - 1] !== 10) return false;

    const marker = quoted[1] ?? quoted[2] ?? quoted[3];
    const lines = bytes.toString("utf8", body.start).split("\n");
    const closing = lines.findIndex((text) => (operator[1] ? text.replace(/^\t+/, "") : text) === marker);

    if (closing < 0) return false;

    const upTo = (count: number) => body.start + Buffer.byteLength(lines.slice(0, count).join("\n"));
    const end = upTo(closing + 1);

    // The parser and the closing line have to agree on where the body stops.
    if (body.end < upTo(closing) || body.end > end + 1) return false;

    writes.set(bytes.toString("utf8", stmt.start, end), bytes.toString("utf8", stmt.start, body.start).trimEnd());

    return true;
  };

  const write = (stmt: Stmt, program: string, args: readonly string[]): boolean => {
    const paths = program === "tee" ? args.slice(/^(?:-a|--append)$/.test(args[0] ?? "") ? 1 : 0) : [];
    const written: (string | undefined)[] = paths.map((raw) => fixedPath(raw, home));
    let bodies = 0;

    if (program === "cat" && args.length > 0) return false;

    for (const redirect of stmt.redirs) {
      if (heredoc(stmt, redirect)) {
        bodies += 1;
        continue;
      }

      if (!/^[12]?(?:>>|>\||>)/.test(source(redirect)) || redirect.word === null) return false;

      const target = source(redirect.word);

      if (target !== "/dev/null") written.push(fixedPath(target, home));
    }

    for (const path of written) {
      if (path === undefined || !isScratch(path, "file", home)) return false;

      files.push(path);
    }

    return bodies === 1 && written.length > 0;
  };

  const allowed = (stmt: Stmt | null): boolean => {
    if (stmt === null || stmt.cmd === null || stmt.negated || stmt.background || stmt.coprocess || stmt.disown) {
      return false;
    }

    const { cmd } = stmt;

    if (cmd.type === "BinaryCmd") {
      const operator = bytes.toString("utf8", cmd.opPos.offset, cmd.opPos.offset + 2);

      return stmt.redirs.length === 0 && operator === "&&" && allowed(cmd.x) && allowed(cmd.y);
    }

    if (cmd.type !== "CallExpr" || cmd.assigns.length > 0) return false;

    const [program, ...args] = cmd.args.map(source);

    if (program === "cat" || program === "tee") return write(stmt, program, args);

    return (
      program === "mkdir" &&
      stmt.redirs.length === 0 &&
      args[0] === "-p" &&
      args.length > 1 &&
      args.slice(1).every((raw) => {
        const path = fixedPath(raw, home);

        return path !== undefined && isScratch(path, "directory", home);
      })
    );
  };

  return tree.stmts.every(allowed) && writes.size > 0 ? { writes, files } : undefined;
};

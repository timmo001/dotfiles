/**
 * @file Refuses a command that deletes the disk, a home folder, a folder directly in one or a repository: a
 * recursive `rm`, or a `find` that deletes with nothing to narrow it.
 */
import { lstatSync, readdirSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join, posix } from "node:path";
import type { IfClause, Node, Stmt, Word } from "sh-syntax";
import { agentMade, lands } from "./agent-worktrees";
import { home } from "./agent-worktrees";

/** What's known of where a command runs. */
export interface Place {
  /** The folder it runs in, or undefined when it can't be told. Looked up only for one that deletes. */
  readonly folder: () => string | undefined;
  /** On another machine, where only the path itself says anything. */
  readonly remote: boolean;
  /** The script sets `HOME` or `PWD` itself, so neither says where it is. */
  readonly moved: boolean;
  /** Read from words that may only be arguments. */
  readonly unsure: boolean;
}

interface Written {
  /** As written. */
  readonly raw: string;
  readonly value: string;
  /** One of the folders a `find` prints everything under. */
  readonly listed?: boolean;
}

/** The words that give a variable its value, when the line says. */
type Held = (name: string) => readonly Written[] | undefined;

export interface Deleter {
  readonly program: string;
  readonly args: readonly Written[];
  readonly place?: Place;
  /** Set for what `xargs` runs: the strings it replaces with its input. */
  readonly fed?: readonly string[];
  /** The words `xargs` is given as input, when the line writes them out. */
  readonly input?: readonly Written[];
  readonly held?: Held;
  /** For a `find`, the first word of each `-exec` that deletes what was found. */
  readonly removing?: ReadonlySet<Written>;
}

/** Stands for the home folder of whoever `ssh` logs in as. */
const REMOTE_HOME = "/home/~";

export const placeAt = (directory: string | undefined): Place => ({
  folder: () => directory,
  remote: false,
  moved: false,
  unsure: false,
});

export const elsewhere = (place: Place): Place => ({ ...place, folder: () => undefined });

export const overSsh = (place: Place): Place => ({ ...place, folder: () => REMOTE_HOME, remote: true, moved: false });

const isDirectory = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const isLink = (path: string) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};

interface Char {
  readonly char: string;
  readonly quoted: boolean;
}

/** `$name` and `${name}`, also as `${name:?}`, `${name:-other}` and `${name%/}`, which leave a set one as it is. */
const VARIABLE = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)(?:(?::?[?-])[^{}$`]*|%%?\/)?\})/;

/** The most words a brace list or a few variables are worked out into. */
const MAX_WORDS = 64;

/** A word without its quotes, with the variables `variable` knows filled in, or undefined when it expands more. */
const characters = (raw: string, variable: (name: string) => string | undefined): readonly Char[] | undefined => {
  const chars: Char[] = [];
  let quote: string | undefined;

  for (let at = 0; at < raw.length; at += 1) {
    const char = raw[at] ?? "";

    if (char === quote) quote = undefined;
    else if (quote === undefined && (char === "'" || char === '"')) quote = char;
    // Even single-quoted, as another shell or `ssh` may still expand it.
    else if (quote === "'" && (char === "$" || char === "`")) return undefined;
    else if (quote === "'") chars.push({ char, quoted: true });
    else if (char === "\\" && (quote === undefined || /["\\$`\n]/.test(raw[at + 1] ?? ""))) {
      const next = raw[(at += 1)];

      if (next !== undefined && next !== "\n") chars.push({ char: next, quoted: true });
    } else if (char === "$" || char === "`") {
      const found = VARIABLE.exec(raw.slice(at));
      const value = found === null ? undefined : variable(found[1] ?? found[2] ?? "");

      if (found === null || value === undefined) return undefined;

      // `%/` takes a trailing slash off, which leaves a link as itself.
      for (const filled of found[0].endsWith("%/}") ? value.replace(/\/$/, "") : value) {
        chars.push({ char: filled, quoted: true });
      }

      at += found[0].length - 1;
    } else chars.push({ char, quoted: quote !== undefined });
  }

  return chars;
};

/** The words a plain `{a,b}` list makes, or undefined for a range or more lists than are worth working out. */
const braces = (chars: readonly Char[]): readonly (readonly Char[])[] | undefined => {
  const is = (at: number, char: string) => chars[at]?.char === char && chars[at]?.quoted === false;

  if (chars.filter((_, at) => is(at, "{")).length > 5) return undefined;

  for (let open = 0; open < chars.length; open += 1) {
    if (!is(open, "{")) continue;

    const cuts = [open];
    let depth = 0;
    let close = open;

    for (; close < chars.length; close += 1) {
      if (is(close, "{")) depth += 1;
      else if (is(close, "}")) depth -= 1;
      else if (depth === 1 && is(close, ",")) cuts.push(close);

      if (depth === 0) break;
    }

    if (depth !== 0) continue;

    if (cuts.length === 1) {
      if (chars.slice(open, close).some((item, at, all) => item.char === "." && all[at + 1]?.char === ".")) {
        return undefined;
      }

      continue;
    }

    cuts.push(close);

    const words: (readonly Char[])[] = [];

    for (let cut = 1; cut < cuts.length; cut += 1) {
      const more = braces([
        ...chars.slice(0, open),
        ...chars.slice((cuts[cut - 1] ?? open) + 1, cuts[cut]),
        ...chars.slice(close + 1),
      ]);

      if (more === undefined) return undefined;

      words.push(...more);

      if (words.length > MAX_WORDS) return undefined;
    }

    return words;
  }

  return [chars];
};

/** A last part of a path that takes everything in its folder. */
const EVERYTHING = /^(?:\*+|\?\*|\[[!^]\.\]\*|\.\*|\.\[[!^]\.\]\*|\.\?\?\*|\.\.\?\*)$/;

interface Target {
  /** Absolute, with links and `..` still in it. */
  readonly path: string;
  /** Whether a link at the end is followed, as for `x/` and `x/*`. */
  readonly followed: boolean;
  /** Whether it was everything in the folder, by a glob. */
  readonly globbed: boolean;
}

const ownHome = (place: Place) => (place.moved ? undefined : place.remote ? REMOTE_HOME : home());

/** The home folder `~name` stands for, when it's no name, root's or this user's. */
const homeOf = (name: string, place: Place) => {
  if (name === "") return ownHome(place);

  if (name === "root") return "/root";

  // Any other name is another user's, or a folder zsh has a name for.
  if (name !== userInfo().username) return undefined;

  return place.remote ? `/home/${name}` : home();
};

/** The path with a leading `~`, `~root` or `~` and this user's name filled in, or undefined for any other name. */
const untilded = (path: readonly Char[], place: Place): readonly Char[] | undefined => {
  if (path[0]?.char !== "~" || path[0].quoted) return path;

  const slash = path.findIndex((item) => item.char === "/");
  const end = slash < 0 ? path.length : slash;
  const name = path.slice(1, end).map((item) => item.char);
  const folder = homeOf(name.join(""), place);

  return folder === undefined
    ? undefined
    : [...Array.from(folder, (char) => ({ char, quoted: true })), ...path.slice(end)];
};

/** What an assignment or a `for` list gives, when it's written out. */
const writtenOut = (word: Written, place: Place): string | undefined => {
  const chars = characters(word.raw, (name) => (name === "HOME" ? ownHome(place) : undefined));

  if (chars === undefined || chars.some((item) => !item.quoted && "*?[{".includes(item.char))) return undefined;

  return untilded(chars, place)
    ?.map((item) => item.char)
    .join("");
};

/** Each set of values the variables in a word can have, as far as the line says. */
const values = (raw: string, place: Place, held: Held): readonly ReadonlyMap<string, string>[] => {
  let sets: ReadonlyMap<string, string>[] = [new Map()];

  for (const name of new Set(Array.from(raw.matchAll(/\$\{?([A-Za-z_]\w*)/g), (found) => found[1] ?? ""))) {
    if (name === "HOME" || name === "PWD") continue;

    const given = (held(name) ?? []).map((word) => writtenOut(word, place)).filter((value) => value !== undefined);

    if (given.length === 0 || given.includes("") || given.length * sets.length > MAX_WORDS) continue;

    sets = sets.flatMap((set) => given.map((value) => new Map([...set, [name, value]])));
  }

  return sets;
};

/** What `$name` stands for in a word, given the values the line writes out. */
const named = (name: string, place: Place, set: ReadonlyMap<string, string>) => {
  if (name === "HOME") return ownHome(place);

  if (name !== "PWD") return set.get(name);

  return place.moved ? undefined : place.folder();
};

/** The folders a word names as the shell expands it. */
const targets = (word: Written, place: Place, held: Held = () => undefined): readonly Target[] => {
  const words = values(word.raw, place, held).flatMap((set) => {
    const chars = characters(word.raw, (name) => named(name, place, set));

    return chars === undefined ? [] : (braces(chars) ?? []);
  });

  return words.flatMap((expanded): Target[] => {
    const path = untilded(expanded, place);

    if (path === undefined || path.length === 0) return [];

    const parts: Char[][] = [[]];

    for (const char of path) {
      if (char.char === "/") parts.push([]);
      else parts.at(-1)?.push(char);
    }

    const text = (part: readonly Char[]) => part.map((item) => item.char).join("");
    const bare = (part: readonly Char[], char: string) => part.some((item) => !item.quoted && item.char === char);
    const absolute = path[0]?.char === "/";
    let followed = false;
    let globbed = false;

    for (let last = parts.at(-1); last !== undefined; last = parts.at(-1)) {
      const everything = last.every((item) => !item.quoted) && EVERYTHING.test(text(last));

      if (last.length > 0 && !everything) break;

      parts.pop();
      followed = true;
      globbed ||= everything;
    }

    if (parts.some((part) => bare(part, "*") || bare(part, "?") || (bare(part, "[") && bare(part, "]")))) return [];

    const joined = parts.map(text).join("/");

    if (absolute) return [{ path: joined === "" ? "/" : joined, followed, globbed }];

    const from = place.folder();

    return from === undefined ? [] : [{ path: joined === "" ? from : `${from}/${joined}`, followed, globbed }];
  });
};

/** Where `cd` takes a command, when it's somewhere that can be told and, on this machine, is there. */
export const movedTo = (place: Place, word: Written): Place => {
  let known: { readonly folder: string | undefined } | undefined;

  const look = () => {
    const [target, ...others] = targets(word, place);

    if (target === undefined || others.length > 0 || target.globbed) return undefined;

    // `cd` takes `..` from the path as written, not from where a link leads.
    const folder = posix.resolve(target.path);

    return place.remote || isDirectory(folder) ? folder : undefined;
  };

  return { ...place, folder: () => (known ??= { folder: look() }).folder };
};

const afterCall = (words: readonly Written[], place: Place): Place => {
  let at = /^(?:builtin|command)$/.test(words[0]?.value ?? "") ? 1 : 0;
  const name = words[at]?.value ?? "";

  if (name === "popd") return elsewhere(place);

  if (name === "eval") return words.some((word) => /\b(?:cd|pushd|popd)\b/.test(word.value)) ? elsewhere(place) : place;

  if (!/^(?:cd|chdir|pushd)$/.test(name)) return place;

  for (at += 1; /^(?:-[LPeq@]+|--)$/.test(words[at]?.value ?? ""); at += 1);

  const target = words[at];

  if (target === undefined) return name === "pushd" ? elsewhere(place) : movedTo(place, { raw: "~", value: "~" });

  return /^[+-]\d*$/.test(target.value) ? elsewhere(place) : movedTo(place, target);
};

/** The statements directly inside a node, in the order written. */
const nested = (parent: Node): readonly Stmt[] => {
  const inside: Stmt[] = [];

  // Returning nothing stops the walk going into a statement it has noted.
  JSON.stringify(parent, (_key, node: Node | null) => {
    if (node?.type !== "Stmt" || node === parent) return node;

    inside.push(node);

    return undefined;
  });

  return inside;
};

/** Where each statement of a script runs, following the `cd`s before it. */
export const placesIn = (
  stmts: readonly (Stmt | null)[],
  start: Place,
  source: (node: { start: number; end: number }) => string,
  read: (word: Word) => Written,
): ReadonlyMap<Stmt, Place> => {
  const places = new Map<Stmt, Place>();

  const walk = (list: readonly Stmt[], place: Place): Place => list.reduce(after, place);

  /** Where each branch of an `if` leaves off, and where it does when none is taken. */
  const branches = (clause: IfClause, place: Place): readonly Place[] => {
    const tested = walk(clause.cond ?? [], place);
    const taken = walk(clause.then ?? [], tested);

    if (clause.else) return [taken, ...branches(clause.else, tested)];

    // An `else` is read as a clause with no condition, which is always taken.
    return clause.cond?.length ? [taken, tested] : [taken];
  };

  /** Notes where `stmt` runs, and returns where what follows it does. */
  const after = (place: Place, stmt: Stmt | null): Place => {
    if (stmt === null) return place;

    places.set(stmt, place);

    const { cmd } = stmt;
    let next = place;

    if (cmd?.type === "BinaryCmd") {
      const op = source({ start: cmd.opPos.offset, end: cmd.opPos.offset + 2 });
      const left = after(place, cmd.x);

      if (op === "&&") next = after(left, cmd.y);
      else if (op === "||") {
        // The right side runs when the left failed, so before it moved. `cd x || exit` leaves the line in `x`.
        next = after(place, cmd.y) === place ? left : elsewhere(place);
      } else after(place, cmd.y);
    } else if (cmd?.type === "IfClause" || cmd?.type === "CaseClause") {
      let ends: readonly Place[];

      if (cmd.type === "IfClause") ends = branches(cmd, place);
      else {
        if (cmd.word) walk(nested(cmd.word), place);

        const arms = cmd.items ?? [];
        const caught = arms.some((arm) => arm.patterns?.some((pattern) => read(pattern).raw === "*"));

        ends = [...arms.map((arm) => walk(arm.stmts ?? [], place)), ...(caught ? [] : [place])];
      }

      next = ends.every((end) => end === ends[0]) ? (ends[0] ?? place) : elsewhere(place);
    } else {
      const inside = nested(stmt);

      if (cmd?.type === "CallExpr") {
        walk(inside, place);
        next = afterCall(cmd.args.map(read), place);
      } else if (cmd?.type === "Block") next = walk(inside, place);
      else if (cmd?.type === "Subshell") walk(inside, place);
      else {
        // A function's body runs wherever it's called from.
        const from = cmd?.type === "FuncDecl" ? elsewhere(place) : place;

        if (walk(inside, from) !== from) next = elsewhere(place);
      }
    }

    return stmt.background || stmt.coprocess ? place : next;
  };

  stmts.reduce(after, start);

  return places;
};

const RECURSIVE = /^(?:-[A-Za-z]*[rR][A-Za-z]*|--r(?:e(?:c(?:u(?:r(?:s(?:i(?:ve?)?)?)?)?)?)?)?)$/;

/** What a recursive `rm` is given to delete, or undefined for any other. */
const removed = (args: readonly Written[]): readonly Written[] | undefined => {
  const operands: Written[] = [];
  let recursive = false;
  let ended = false;

  for (const word of args) {
    if (!ended && word.value === "--") ended = true;
    else if (!ended && /^-./.test(word.value)) recursive ||= RECURSIVE.test(word.value);
    else operands.push(word);
  }

  return recursive ? operands : undefined;
};

/** The operands of what `xargs` runs, with its written-out input where it goes. */
const filled = (operands: readonly Written[], { fed, input = [] }: Deleter): readonly Written[] => {
  if (fed === undefined) return operands;

  if (fed.length === 0) return [...operands, ...input];

  return operands.flatMap((operand) => {
    const placeholder = fed.find((item) => operand.value.includes(item));

    if (placeholder === undefined) return [operand];

    // Under a folder `find` listed, anything more than its entries is one part of each, which can't be told.
    const wider = /^[/.*]*$/.test(operand.value.replace(placeholder, ""));

    return input
      .filter((item) => !item.listed || wider)
      .map((item) =>
        operand.value === placeholder
          ? item
          : {
              raw: operand.raw.replaceAll(placeholder, item.raw),
              value: operand.value.replaceAll(placeholder, item.value),
            },
      );
  });
};

/** `find`'s starting paths handed to what it runs. */
const EACH_FOUND = /^(?:\.\/)*\{\}[/.*]*$/;

/** The same for a shell's script, where they also arrive in its parameters, or in variables set from those. */
const EACH_ARGUMENT =
  /^(?:\.\/)*(?:\{\}|\$(?:[\d@*]|([A-Za-z_]\w*))|\$\{(?:[\d@*]|([A-Za-z_]\w*))(?::?\?[^{}]*)?\})[/.*]*$/;

/**
 * Whether the commands one `-exec` runs, written out or in a shell's script, delete each thing found. `names` are the
 * script's variables that hold one.
 */
export const deletesFound = (
  calls: readonly (readonly Written[])[],
  inScript: boolean,
  names: ReadonlySet<string>,
): boolean => {
  const each = (word: string) => {
    if (!inScript) return EACH_FOUND.test(word);

    const found = EACH_ARGUMENT.exec(word);
    const name = found?.[1] ?? found?.[2];

    return found !== null && (name === undefined || names.has(name));
  };

  // After the one `cd`, into what was found, everything in the folder is each thing found too.
  const [moved, ...others] = calls.filter(([name]) => name?.value === "cd");
  const entered = moved !== undefined && others.length === 0 && each(moved[1]?.value ?? "");

  return calls.some(
    ([name, ...args]) =>
      /(?:^|\/)rm$/.test(name?.value ?? "") &&
      removed(args)?.some((operand) => each(operand.value) || (entered && /^[/.*]+$/.test(operand.value))) === true,
  );
};

/** `find`'s options and actions that select nothing, each with how many words it takes. */
const SELECTS_ALL = new Map([
  ...[
    "-depth", "-d", "-xdev", "-mount", "-noleaf", "-follow", "-ignore_readdir_race", "-noignore_readdir_race",
    "-daystart", "-warn", "-nowarn", "-print", "-print0", "-ls", "-true", "-a", "-and",
  ].map((name) => [name, 0] as const),
  ...["-type", "-mindepth", "-maxdepth", "-printf", "-fprint", "-fprint0", "-fls", "-regextype"].map(
    (name) => [name, 1] as const,
  ),
  ["-fprintf", 2],
]);

/** The tests that pick some of what `find` meets, each with how many words it takes. */
const TESTS = new Map([
  ...["-empty", "-nouser", "-nogroup", "-readable", "-writable", "-executable", "-false", "-prune"].map(
    (name) => [name, 0] as const,
  ),
  ...[
    "-name", "-iname", "-path", "-ipath", "-wholename", "-iwholename", "-regex", "-iregex", "-lname", "-ilname",
    "-mtime", "-mmin", "-atime", "-amin", "-ctime", "-cmin", "-newer", "-anewer", "-cnewer", "-size", "-perm",
    "-user", "-group", "-uid", "-gid", "-links", "-inum", "-samefile", "-xtype", "-used", "-fstype", "-context",
  ].map((name) => [name, 1] as const),
]);

/**
 * Whether the expression from `at` deletes what it finds without a test having to pass first. A negated test picks
 * everything else, and one side of an `-o` picks nothing by itself, so neither counts as one.
 */
const deletesWidely = (args: readonly Written[], from: number, removing: ReadonlySet<Written>): boolean => {
  let at = from;
  let depthLimited = false;
  let unlinks = false;
  let removesTrees = false;
  let unread = false;

  const next = () => args[at]?.value ?? "";

  /** Reads alternatives, and returns whether every one of them narrows. */
  const anyOf = (narrowed: boolean): boolean => {
    let narrows = allOf(narrowed);

    while (/^(?:-o|-or|,)$/.test(next())) {
      at += 1;
      narrows = allOf(narrowed) && narrows;
    }

    return narrows;
  };

  /** Reads what all has to pass, and returns whether any of it narrows. */
  const allOf = (narrowed: boolean): boolean => {
    let narrows = false;

    while (!unread && at < args.length && !/^(?:\)|-o|-or|,)$/.test(next())) {
      narrows = one(narrowed || narrows) || narrows;
    }

    return narrows;
  };

  const one = (narrowed: boolean): boolean => {
    const word = next();
    at += 1;

    if (word === "!" || word === "-not") {
      one(narrowed);

      return false;
    }

    if (word === "(") {
      const narrows = anyOf(narrowed);
      at += 1;

      return narrows;
    }

    if (/^-(?:exec|ok)(?:dir)?$/.test(word)) {
      const end = args.findIndex((other, index) => index >= at && /^[;+]$/.test(other.value));
      const first = args[at];
      const removes = first !== undefined && removing.has(first);

      at = end < 0 ? args.length : end + 1;
      removesTrees ||= removes && !narrowed;

      // Any other command is a test.
      return !removes;
    }

    if (word === "-delete") {
      unlinks ||= !narrowed;

      return false;
    }

    depthLimited ||= word === "-maxdepth";

    const free = SELECTS_ALL.get(word);
    const taken = free ?? TESTS.get(word) ?? (/^-newer[aBcm][aBcmt]$/.test(word) ? 1 : undefined);

    if (taken === undefined) unread = true;
    else at += taken;

    return free === undefined;
  };

  anyOf(false);

  // A depth limit keeps `-delete` off a whole tree, but not a recursive `rm`.
  return !unread && at >= args.length && (removesTrees || (unlinks && !depthLimited));
};

/** Where a `find` starts, when `wide` says its expression, from the word given, takes whatever is there. */
const searched = (args: readonly Written[], wide: (from: number) => boolean): readonly Written[] => {
  let at = 0;
  let follows = false;

  for (; /^-(?:[HLPD]|O\d*)$/.test(args[at]?.value ?? ""); at += args[at]?.value === "-D" ? 2 : 1) {
    follows ||= /^-[HL]$/.test(args[at]?.value ?? "");
  }

  if (args[at]?.value === "--") at += 1;

  const starts: Written[] = [];

  for (let word = args[at]; word !== undefined && !/^(?:-.|[(!),]$)/.test(word.value); word = args[++at]) {
    starts.push(word);
  }

  if (!wide(at)) return [];

  follows ||= args.slice(at).some((word) => word.value === "-follow");

  return (starts.length === 0 ? [{ raw: ".", value: "." }] : starts).map((start) =>
    follows ? { raw: `${start.raw}/`, value: `${start.value}/` } : start,
  );
};

/** Where a `find` starts, when it prints all it finds there, so what reads its output is given everything. */
export const listed = (args: readonly Written[]): readonly Written[] =>
  searched(args, (from) => {
    for (let at = from; at < args.length; at += 1) {
      const word = args[at]?.value ?? "";
      const taken = SELECTS_ALL.get(word);

      // These print something other than the paths, or somewhere else.
      if (taken === undefined || /^-(?:ls|fls|printf|fprint0?|fprintf)$/.test(word)) return false;

      at += taken;
    }

    return true;
  }).map((start) => ({ ...start, listed: true }));

interface Refusal {
  readonly what: string;
  readonly path: string;
  /** What to do for a worktree, which has a way of its own. */
  readonly worktree?: boolean;
  /** Whether it's directly in a home folder, where agents shouldn't keep folders of their own. */
  readonly inHome?: boolean;
}

/** What the folder at `path` is, by its `.git`: a folder in a checkout, and a file in a linked worktree. */
const checkout = (path: string): "repository" | "worktree" | "agent's" | undefined => {
  let dot;

  try {
    dot = statSync(join(path, ".git"));
  } catch {
    return undefined;
  }

  if (dot.isDirectory()) return "repository";

  // Anything else, such as a pipe, says nothing, and reading one would never end.
  if (!dot.isFile()) return undefined;

  return agentMade(path) ? "agent's" : "worktree";
};

const held = (path: string): Refusal | undefined => {
  try {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;

      const kind = checkout(join(path, entry.name));

      if (kind === "repository") return { what: `a folder holding the repository \`${entry.name}\``, path };

      if (kind === "worktree") {
        return { what: `a folder holding \`${entry.name}\`, a worktree no agent made`, path, worktree: true };
      }
    }
  } catch {
    return undefined;
  }

  return undefined;
};

/** What deleting the folder a target names would lose, on this machine. */
const local = ({ path, followed }: Target): Refusal | undefined => {
  const cut = path.lastIndexOf("/");
  const name = path.slice(cut + 1);
  const follows = followed || name === "." || name === "..";
  const at = follows ? lands("/", path) : join(lands("/", path.slice(0, cut) || "/"), name);

  // Deleting a link leaves what it leads to.
  if (!follows && isLink(at)) return undefined;

  const homes = [home(), lands("/", home()), "/root"];

  if (at === "/") return { what: "the whole disk", path: at };

  if (homes.includes(at)) return { what: "the home folder", path: at };

  if (homes.some((own) => own.startsWith(`${at}/`))) return { what: "a folder that holds the home folder", path: at };

  if (!isDirectory(at)) return undefined;

  if (homes.includes(dirname(at))) return { what: "a folder directly in the home folder", path: at, inHome: true };

  const inHome = homes.some((own) => at.startsWith(`${own}/`));
  const caches = homes.map((own) => lands("/", join(own, ".cache")));

  if (caches.some((cache) => at.startsWith(`${cache}/`)) || (!inHome && /^\/tmp(?:\/|$)/.test(at))) return undefined;

  if (posix.basename(at) === ".git") return { what: "a repository's `.git` folder", path: at };

  const kind = checkout(at);

  if (kind === "repository") return { what: "a repository", path: at };

  if (kind === "worktree") return { what: "a worktree no agent made", path: at, worktree: true };

  return kind === "agent's" ? undefined : held(at);
};

/** The same for another machine, going by the path alone. */
const remote = ({ path }: Target): Refusal | undefined => {
  const at = posix.normalize(path).replace(/(?<=.)\/$/, "");
  const shown = at.replace(REMOTE_HOME, "~");

  if (at === "/") return { what: "the whole disk", path: shown };

  if (/^(?:\/home(?:\/[^/]+)?|\/root)$/.test(at)) return { what: "a home folder, or what holds it", path: shown };

  const own = /^(?:\/home\/[^/]+|\/root)\/(.+)$/.exec(at)?.[1];

  if (own !== undefined && !own.includes("/")) {
    return { what: "a folder directly in the home folder", path: shown, inHome: true };
  }

  if (own?.startsWith(".cache/") === true || at.startsWith("/tmp/")) return undefined;

  if (at.endsWith(".git") || /^(?:repos\/[^/]+|\.config\/dotfiles(?:-private)?)$/.test(own ?? "")) {
    return { what: "a repository", path: shown };
  }

  return undefined;
};

const message = ({ what, path, worktree, inHome }: Refusal, place: Place) => {
  const instead = worktree
    ? "Remove the worktree with `tools.git.worktree_remove`, or ask the user to delete it themselves."
    : `Name the files or folders inside it that need to go${place.remote ? " (a file goes without `-r`)" : ""}, or ask the user to delete it themselves if all of it should go.`;

  const nextTime = inHome
    ? " Next time, make throwaway folders of your own in `~/.cache/agent-scratch` or `/tmp/opencode`, where clearing up isn't refused."
    : "";

  return `Refused: this would delete ${what}, \`${path}\`${place.remote ? " on the other machine" : ""}. ${instead}${nextTime}`;
};

/** Why a command is refused for what it deletes, or undefined when it isn't. */
export const wholeDelete = (command: Deleter): string | undefined => {
  const { program, args, place, held, removing = new Set<Written>() } = command;

  if (place === undefined || place.unsure) return undefined;

  const operands = program === "rm" ? removed(args) : undefined;

  const words =
    operands !== undefined
      ? filled(operands, command)
      : program === "find"
        ? searched(args, (from) => deletesWidely(args, from, removing))
        : [];

  for (const word of words) {
    if (word.value.includes("{}")) continue;

    for (const target of targets(word, place, held)) {
      const refusal = place.remote ? remote(target) : local(target);

      if (refusal !== undefined) return message(refusal, place);
    }
  }

  return undefined;
};

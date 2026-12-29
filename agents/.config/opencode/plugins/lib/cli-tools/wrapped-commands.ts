/**
 * @file Judges each command a shell line runs by the permission rules, including the ones the rules only see as
 * part of another: after `env`, inside `bash -c`, `eval` or `xargs`, behind a redirect or a variable, or in a
 * compound command. The line is parsed by sh-syntax (mvdan/sh).
 */
import { posix } from "node:path";
import type { File as Script, Node, Stmt, Word } from "sh-syntax";
import {
  type PermissionEffect,
  type PermissionRule,
  evaluateRules,
  strictest,
  wildcardMatch,
} from "./permission-policy";
import { DISGUISED_MESSAGE, SECRETS_MESSAGE, shellGuidance } from "./shell-steer";

/** The action whose `ask` rules name the commands that get a prompt of their own. */
export const LISTED_ACTION = "shell.listed";

const NO_COMMAND =
  `\`env\` with no command prints the whole environment, which can hold secrets. Run the command itself, or \`printenv NAME\` for one variable. ${SECRETS_MESSAGE}`;

const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);

/** Programs that run another one named somewhere after them. */
const RUNNERS = new Set([
  "builtin", "command", "doas", "dot", "env", "exec", "find", "mise", "nice", "nocorrect", "noglob", "nohup", "pkexec",
  "setsid", "ssh", "stdbuf", "sudo", "time", "timeout", "xargs",
]);

const USUAL_FOLDERS = /^(?:\/usr(?:\/local)?)?\/s?bin\//;

/** Arguments of a runner that can't be the program it runs. */
const NOT_A_PROGRAM = /^-|=|\s|^\d+(?:\.\d+)?[smhd]?$|^\{\}$|^$/;
const MAX_LENGTH = 200_000;
const MAX_SCRIPTS = 64;
const MAX_DEPTH = 4;
const MAX_COMMANDS = 500;
const MAX_WORDS = 48;
const TIME_LIMIT = 1000;

/** What, without the parser, may be running a command the rules can't see. */
const MAY_WRAP =
  /^\s*(?:[<>!&]|\S*[=$`\\'"]|(?:\S*\/)?(?:(?:env|bash|sh|zsh|dash|eval|xargs|timeout|nice|setsid|stdbuf|time|command|exec|nohup|builtin|noglob|nocorrect|sudo|pkexec|doas)(?![\w.-])|find\s[\s\S]*-(?:exec|ok)|mise\s[\s\S]*?\b(?:exec|x)\b|dot\s+run\b|ssh\s+\S+\s+\S))/;

export type Parse = (source: string) => Promise<Script>;

/** The parser, or undefined when its package is missing or fails to load, so the plugin still loads without it. */
export const loadParser = (load = () => import("sh-syntax")): Promise<Parse | undefined> =>
  load()
    .then(async ({ init, parse, LangVariant }): Promise<Parse> => {
      await init();

      return (source) => parse(source).catch(() => parse(source, { variant: LangVariant.LangZsh }));
    })
    .catch(() => undefined);

interface Arg {
  /** As written. */
  readonly raw: string;
  /** Without quotes and escapes, with any expansion left as written. */
  readonly value: string;
  /** Whether it's a word the shell takes as it is: no expansion and no glob. */
  readonly plain: boolean;
}

interface Command {
  /** The command as the rules read it. */
  readonly text: string;
  readonly unquoted: string;
  /** Whether it is one of the request's resources as written, so the rules already had their say. */
  readonly seen: boolean;
  /** Whether it is inside a command an allow rule names. */
  readonly covered: boolean;
  /** Whether it is an `env` that runs something, which is judged on its own. */
  readonly hides?: boolean;
}

/** A directory `env -C` moves to before it runs the command. */
interface Directory {
  readonly path: string;
  readonly plain: boolean;
}

interface Found {
  readonly commands: Command[];
  readonly directories: Directory[];
  unreadable: boolean;
  denied?: string;
  scripts: number;
  /** When reading stops, as the parser and the walk can't be interrupted. */
  readonly deadline: number;
}

const overBudget = (found: Found): boolean => found.commands.length > MAX_COMMANDS || Date.now() > found.deadline;

const ANSI = new Map([["n", "\n"], ["t", "\t"], ["r", "\r"]]);

const ansi = (text: string): string =>
  text.replace(/\\(x[\da-fA-F]{1,2}|[0-7]{1,3}|[^])/g, (_, escape: string) => {
    if (/^x./.test(escape)) return String.fromCharCode(Number.parseInt(escape.slice(1), 16));

    return /^[0-7]/.test(escape) ? String.fromCharCode(Number.parseInt(escape, 8)) : (ANSI.get(escape) ?? escape);
  });

const readWord = (word: Word, source: (node: { start: number; end: number }) => string): Arg => {
  let plain = true;

  const text = (part: Word["parts"][number], quoted: boolean): string => {
    switch (part.type) {
      case "Lit":
        if (!quoted && /[*?]|\[.*\]|\{.*(?:,|\.\.).*\}|\{\}/.test(part.value)) plain = false;

        return part.value.replace(quoted ? /\\(["\\$`])/g : /\\([^])/g, "$1");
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

  return { raw: source(word), value, plain };
};

/** A program's name, without the directory when it's one of the usual ones for binaries. */
const programName = (path: string): string =>
  path.startsWith("/") ? posix.normalize(path).replace(USUAL_FOLDERS, "") : path;

/** An allow rule that names a command, rather than a program or everything, covers what that command runs. */
const namedAllow = (rules: readonly PermissionRule[], command: string): boolean => {
  const rule = rules.findLast((rule) => wildcardMatch("shell", rule.action) && wildcardMatch(command, rule.resource));

  return rule?.effect === "allow" && !/^[*?]|^\S+( \*|\*)?$/.test(rule.resource);
};

/** Reads `env`'s own options: where it moves to, the strings it splits and whether it runs anything. */
const readEnv = (words: readonly Arg[]) => {
  const directories: Directory[] = [];
  const scripts: string[] = [];
  let runs = false;

  for (let index = 1; index < words.length; index += 1) {
    const word = words[index];

    if (word === undefined) break;
    const option = /^(?:-[iv0]*([uCaS])|--(unset|chdir|argv0|split-string)(?:=|$))/.exec(word.value);

    if (option !== null) {
      const flag = option[1] ?? option[2];
      const rest = word.value.slice(option[0].length);
      const argument = rest === "" ? words[(index += 1)] : { ...word, value: rest };

      if (argument === undefined) continue;

      if (flag === "C" || flag === "chdir") directories.push({ path: argument.value, plain: argument.plain });

      if (flag === "S" || flag === "split-string") scripts.push(argument.value);
    } else if (/^--(?:help|version)$/.test(word.value)) {
      runs = true;
    } else if (!word.value.startsWith("-") && !word.value.includes("=")) {
      runs = true;
      break;
    }
  }

  return { directories, scripts, runs: runs || scripts.length > 0 };
};

/** How often the tree names a variable other than to expand it. */
const mentions = (tree: Script, name: string): number => {
  const assignment = new RegExp(`^${name}(?:$|\\[|\\+?=)`);
  let count = 0;

  JSON.stringify(tree, (key, node: Node | null) => {
    if (key === "param") return undefined;

    if (node?.type === "Lit" && assignment.test(node.value)) count += 1;

    return node;
  });

  return count;
};

/** The statements that run one after another, so also the parts of `a && b` lists. */
const chained = (stmts: readonly (Stmt | null)[]): readonly Stmt[] =>
  stmts.flatMap((stmt) => {
    if (stmt === null) return [];

    return stmt.cmd?.type === "BinaryCmd" ? chained([stmt.cmd.x, stmt.cmd.y]) : [stmt];
  });

/** Every statement in the tree that runs a command or assigns, wherever it is nested. */
const statements = (tree: Script): readonly Stmt[] => {
  const found: Stmt[] = [];

  JSON.stringify(tree, (_, node: Node | null) => {
    if (node?.type === "Stmt" && node.cmd?.type === "CallExpr") found.push(node);

    return node;
  });

  return found;
};

const read = async (
  parse: Parse,
  rules: readonly PermissionRule[],
  resources: ReadonlySet<string>,
  script: string,
  depth: number,
  covered: boolean,
  found: Found,
): Promise<void> => {
  found.scripts += 1;

  if (depth > MAX_DEPTH || found.scripts > MAX_SCRIPTS || script.length > MAX_LENGTH || overBudget(found)) {
    found.unreadable = true;

    return;
  }

  const tree = await parse(script);
  const bytes = Buffer.from(script);
  const source = (node: { start: number; end: number }) => bytes.toString("utf8", node.start, node.end);

  /**
   * What a variable holds where the script uses it: only when the script sets it once, to a plain word, before
   * then, and nothing else in it could change it.
   */
  const variable = (arg: Arg, at: number): Arg | undefined => {
    const name = /^\$(?:(\w+)|\{(\w+)\})$/.exec(arg.value)?.slice(1).find(Boolean);

    if (name === undefined || /(?:^|[;&|({\n])\s*(?:eval|source|\.)\s|\bprintf\s+-v|\b(?:declare|typeset|local)\s+-\w*n/.test(script))
      return undefined;

    // The name anywhere but in a `$name` may be a second assignment, `read name`, `for name in` and the like.
    if (mentions(tree, name) !== 1) return undefined;

    for (const stmt of chained(tree.stmts)) {
      if (stmt.cmd?.type !== "CallExpr" || stmt.cmd.args.length > 0 || stmt.end > at) continue;

      const assign = stmt.cmd.assigns.find((item) => item.name?.value === name);

      if (assign?.value === undefined || assign.value === null || assign.append || assign.index) continue;

      const value = readWord(assign.value, source);

      return value.plain && !/\s/.test(value.value) ? { ...value, raw: value.value } : undefined;
    }

    return undefined;
  };

  const inner = (text: string, allowed: boolean) => read(parse, rules, resources, text, depth + 1, allowed, found);

  /** Reads what a here-document or here-string gives a shell to run. */
  const heredocs = async (stmt: Stmt, allowed: boolean) => {
    for (const redirect of stmt.redirs) {
      const code = redirect.hdoc ?? (source(redirect).startsWith("<<<") ? redirect.word : undefined);

      if (code) await inner(readWord(code, source).value, allowed);
    }
  };

  /** Records the command `words` make, then whatever it runs in turn. */
  const run = async (words: readonly Arg[], stmt: Stmt, allowed: boolean, seen: (text: string) => boolean) => {
    const head = words[0];

    if (head === undefined) return;

    // A variable in front of a literal name (`"$dir/gh"`) still says which program it is.
    const tail = head.plain ? undefined : /\/([\w.@+-]+)$/.exec(head.value)?.[1];

    if (!head.plain && tail === undefined) found.unreadable = true;

    const names = tail === undefined ? [programName(head.value)] : [head.raw, tail];

    for (const name of names) {
      const text = [name === head.value ? head.raw : name, ...words.slice(1).map((word) => word.raw)].join(" ");
      const unquoted = [name, ...words.slice(1).map((word) => word.value)].join(" ");

      const hides = name === "env" && readEnv(words).runs;

      found.commands.push({ text, unquoted, seen: seen(text), covered: allowed, hides });
    }

    const name = tail ?? programName(head.value);

    if (SHELLS.has(name)) {
      const flag = words.findIndex((word, index) => index > 0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(word.value));

      if (flag > 0) {
        const code = words.slice(flag + 1).find((word) => !/^[-+]/.test(word.value));

        if (code !== undefined) await inner(code.value, allowed);
      } else if (words.slice(1).every((word) => word.value.startsWith("-"))) {
        await heredocs(stmt, allowed);
      }
    } else if (name === "eval") {
      await inner(
        words
          .slice(1)
          .map((word) => word.value)
          .join(" "),
        allowed,
      );
    } else if (RUNNERS.has(name)) {
      await runner(name, words, stmt, allowed);
    }
  };

  /** The words of `env`, `mise` and `ssh` that hold a command line or move somewhere else. */
  const ownOptions = async (name: string, words: readonly Arg[], stmt: Stmt, allowed: boolean) => {
    if (name === "ssh") {
      // The remote shell runs what follows the host, joined. Which word the host is takes a table of ssh's
      // options, so the line from each word on is read as that script.
      for (const [index, word] of words.entries()) {
        if (index < 2 || word.value.startsWith("-") || (index >= 12 && !/\s/.test(word.value))) continue;

        // A quoted, globbed or variable word is an argument or the host, unless it is the whole script, as `"$CMD"`.
        const script = index === words.length - 1 && /^\$|`/.test(word.value);

        if ((!word.plain || word.raw !== word.value) && !/\s/.test(word.value) && !script) continue;

        await inner(
          words
            .slice(index)
            .map((item) => item.value)
            .join(" "),
          allowed,
        );
      }

      // A remote shell with no script of its own runs what it is given.
      const last = words.findLast((word) => !word.value.startsWith("-"));

      if (words.length === 2 || SHELLS.has(last?.value ?? "")) await heredocs(stmt, allowed);
    } else if (name === "env") {
      const env = readEnv(words);

      found.directories.push(...env.directories);

      for (const script of env.scripts) await inner(script, allowed);
    } else if (name === "mise") {
      for (const [index, word] of words.entries()) {
        if (word.value === "--") break;

        const option = /^(?:-c|--command(?:=|$))/.exec(word.value);
        const script = option && (word.value.slice(option[0].length) || words[index + 1]?.value);

        if (script) await inner(script, allowed);
      }
    }
  };

  // Which of a runner's words is the program takes a table of every option, so each word is judged as if a
  // command started there.
  const runner = async (name: string, words: readonly Arg[], stmt: Stmt, allowed: boolean) => {
    if (name === "command" && /^-[vV]$/.test(words[1]?.value ?? "")) return;

    let segments: (readonly Arg[])[] = name === "ssh" ? [] : [words.slice(1)];

    if (name === "mise" || name === "dot") {
      const at = words.findIndex((word) => (name === "dot" ? word.value === "run" : /^(?:exec|x)$/.test(word.value)));

      segments = at < 0 ? [] : [words.slice(at + 1)];
    } else if (name === "find") {      segments = words.flatMap((word, at) => {
        if (!/^-(?:exec|ok)(?:dir)?$/.test(word.value)) return [];

        const end = words.findIndex((other, index) => index > at && /^[;+]$/.test(other.value));

        return [words.slice(at + 1, end < 0 ? undefined : end)];
      });
    }

    await ownOptions(name, words, stmt, allowed);

    for (const segment of segments) {
      const first = segment.findIndex((word) => !NOT_A_PROGRAM.test(word.value));

      // No program comes this far into a runner's words.
      for (const [index, word] of segment.slice(0, MAX_WORDS).entries()) {
        if (overBudget(found)) break;

        // Where the program most likely is, a variable is followed; a quoted word further on is an argument.
        const program = index === first && !word.plain ? (variable(word, stmt.start) ?? word) : word;

        if (NOT_A_PROGRAM.test(program.value)) continue;

        if (index !== first && (!program.plain || (program.raw !== program.value && !program.value.includes("/"))))
          continue;

        const rest = segment.slice(index + 1);
        const found_ = programName(program.value);

        // `eval` is a builtin, so only another builtin runs it: after anything else it's a subcommand, as in `nix eval`.
        if (found_ === "eval" && !/^(?:builtin|command|nocorrect|noglob|time)$/.test(name)) continue;

        // What a runner in the list runs is among the words still to come.
        if (RUNNERS.has(found_)) {
          const own = [program, ...rest];

          await ownOptions(found_, own, stmt, allowed);
          found.commands.push({
            text: [found_, ...rest.map((item) => item.raw)].join(" "),
            unquoted: [found_, ...rest.map((item) => item.value)].join(" "),
            seen: false,
            covered: allowed,
            hides: found_ === "env" && readEnv(own).runs,
          });
        } else {
          await run([program, ...rest], stmt, allowed, () => false);
        }
      }
    }
  };

  for (const stmt of statements(tree)) {
    if (stmt.cmd?.type !== "CallExpr") continue;

    if (overBudget(found)) {
      found.unreadable = true;

      return;
    }

    const { args, assigns } = stmt.cmd;
    const words = args.map((word) => readWord(word, source));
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

    const program = head.plain ? head : (variable(head, stmt.start) ?? head);

    // A quoted or escaped name is one the rules can't match, so it is refused, unless it's a quoted path.
    if (program === head && head.plain && head.raw !== head.value && !head.value.includes("/")) {
      found.denied ??= DISGUISED_MESSAGE;
    }

    // A substitution before a command runs another one first.
    if (assigns.some((assign) => /\$\(|`/.test(source(assign)))) found.unreadable = true;

    if (programName(program.value) === "env") {
      if (words.some((word) => word.value.includes("=") && /\$\(|`/.test(word.value))) found.unreadable = true;

      if (!readEnv(words).runs) found.denied ??= NO_COMMAND;
    }

    const allowed = covered || namedAllow(rules, written) || namedAllow(rules, whole);
    const asWritten = stmt.start === first.start;

    await run(
      [program, ...words.slice(1)],
      stmt,
      allowed,
      (text) => depth === 0 && program === head && text === [head.raw, ...words.slice(1).map((word) => word.raw)].join(" ") &&
        (resources.has(written) || (asWritten && resources.has(whole))),
    );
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

/** What the `shell.listed` rules say of a command; rules for every action don't list anything. */
const listing = (rules: readonly PermissionRule[], command: Command): PermissionEffect => {
  const effects = [command.text, command.unquoted].map((text) => {
    const rule = rules.findLast(
      (rule) => wildcardMatch(LISTED_ACTION, rule.action) && wildcardMatch(text, rule.resource),
    );

    return rule === undefined || rule.action === "*" ? "allow" : rule.effect;
  });

  return strictest(effects);
};

/** Picks the message for a request that would ask, from the commands it runs and the rules it was judged under. */
export type Steer = (commands: readonly string[], rules: readonly PermissionRule[] | undefined) => string | undefined;

export interface ShellRequest {
  /** The parsed commands of the request. */
  readonly resources: readonly string[];
  /** The whole command line, when known: it also holds the assignments and what OpenCode couldn't split. */
  readonly line?: string;
  /** The effect the rules and saved approvals gave the request as written. */
  readonly incoming: PermissionEffect;
  /** The agent's and session's rules, or undefined when they couldn't be read. */
  readonly rules: readonly PermissionRule[] | undefined;
  /** The message for a request that would ask but has a proper route, which turns the ask into a deny. */
  readonly steer?: Steer;
  readonly parser: Promise<Parse | undefined>;
}

export interface ShellVerdict {
  /** The effect of the request, once any listed command in it is approved. */
  readonly effect: PermissionEffect;
  readonly message?: string;
  /** The commands to prompt for under `shell.listed`. */
  readonly listed: readonly string[];
}

/**
 * The effect of a shell request, judging each command it runs. It never turns `ask` into `allow`, except for the
 * ask the rules give `env ...` itself, which is only there because `env` hides the command. Anything that can't
 * be read asks.
 */
export const judgeShell = async (request: ShellRequest): Promise<ShellVerdict> => {
  const { resources, incoming, steer } = request;

  // Only the rules that can apply, as a long line has many commands to try them on.
  const rules = (request.rules ?? []).filter((rule) =>
    ["shell", LISTED_ACTION, "external_directory"].some((action) => wildcardMatch(action, rule.action)),
  );

  const found: Found = {
    commands: [],
    directories: [],
    unreadable: false,
    scripts: 0,
    deadline: Date.now() + TIME_LIMIT,
  };

  const parse = await request.parser;

  if (parse === undefined) {
    found.commands.push(...resources.map((text) => ({ text, unquoted: text, seen: true, covered: false })));
    found.unreadable = resources.some((resource) => MAY_WRAP.test(resource));
  } else {
    const seen = new Set(resources.map((resource) => resource.trim()));

    try {
      for (const script of request.line === undefined ? resources : [request.line]) {
        await read(parse, rules, seen, script, 0, false, found);
      }
    } catch {
      found.unreadable = true;
    }
  }

  const judge = (command: string) => evaluateRules(rules, "shell", command);

  if (overBudget(found)) {
    found.commands.length = Math.min(found.commands.length, MAX_COMMANDS);
    found.unreadable = true;
  }

  const commands = found.commands.map((command) => ({
    ...command,
    shell: judge(command.text),
    listed: listing(rules, command),
  }));

  const directories = found.directories.map((directory) => directoryEffect(directory, rules));
  const denied = commands.find((command) => command.shell === "deny" || command.listed === "deny");

  if (found.denied !== undefined) return { effect: "deny", message: found.denied, listed: [] };

  if (denied !== undefined) {
    const guidance = shellGuidance(denied.text);

    const message = denied.seen
      ? undefined
      : `The command it wraps, \`${denied.text}\`, is denied by the permission rules.${guidance === undefined ? "" : ` ${guidance}`}`;

    return { effect: "deny", message, listed: [] };
  }

  if (directories.includes("deny")) {
    return { effect: "deny", message: "`env` moves to a directory the permission rules deny.", listed: [] };
  }

  // `env *` asks about the form, not about what it runs.
  const asksForEnv = (command: string) => {
    const rule = rules.findLast((rule) => wildcardMatch("shell", rule.action) && wildcardMatch(command, rule.resource));

    return rule?.effect === "ask" && /^env\b/.test(rule.resource);
  };

  const listed = [...new Set(commands.filter((command) => command.listed === "ask").map((command) => command.text))];
  // A listed command gets its own prompt, so an ask that comes only from that and from `env *` is settled by
  // judging what's inside.
  const settles = (resource: string) => asksForEnv(resource) || listed.includes(resource.trim());

  const settled =
    incoming === "ask" &&
    resources.some(settles) &&
    resources.every((resource) => judge(resource) === "allow" || settles(resource));

  const asks = commands.filter(
    (command) =>
      !command.seen && !command.covered && command.shell === "ask" && !(command.hides && asksForEnv(command.text)),
  );

  const effect = strictest([
    settled ? "allow" : incoming,
    ...directories,
    found.unreadable || asks.some((command) => command.listed !== "ask") ? "ask" : "allow",
  ]);

  if (effect === "ask" || asks.length > 0) {
    const open = commands.filter((command) => !command.covered).map((command) => command.text);
    const message = steer?.(open.length > 0 ? open : resources, request.rules);

    if (message !== undefined) return { effect: "deny", message, listed: [] };
  }

  return { effect, listed };
};

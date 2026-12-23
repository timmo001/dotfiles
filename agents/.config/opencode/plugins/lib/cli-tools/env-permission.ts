/**
 * @file Judges `env ...` and `VAR=value ...` shell commands as the command they run. OpenCode's shell scanner
 * keeps them as one resource, so the wrapped command's own rules never apply to them.
 */

import {
  type PermissionEffect,
  type PermissionRule,
  evaluateRules,
  strictest,
  wildcardMatch,
} from "./permission-policy";
import { DISGUISED_MESSAGE, SECRETS_MESSAGE, VARIABLE_PROGRAM_MESSAGE, shellGuidance } from "./shell-steer";

interface Word {
  readonly raw: string;
  readonly value: string;
  /** Where the word starts in the text it was read from, or -1 for a word that came from a `-S` string. */
  readonly start: number;
  /** Whether the shell would expand it into something else, such as `$X` or `*.sh`. */
  readonly dynamic: boolean;
  /** Whether that is so of the part before its first unquoted `=`. */
  readonly dynamicName: boolean;
  /** Whether it holds a `$(...)` or backtick command substitution, which runs a command of its own. */
  readonly substitution: boolean;
  /** Whether it holds a variable, a command substitution or a leading `~`, so what it names is only known when it runs. */
  readonly variable: boolean;
}

/** A directory `env -C` moves to before it runs the command. */
interface Directory {
  readonly path: string;
  /** Whether the shell would expand it into something else. */
  readonly dynamic: boolean;
}

/** What a shell resource that may wrap a command comes to. */
type Unwrapped =
  | { readonly kind: "none" }
  | {
      readonly kind: "command";
      readonly command: string;
      readonly directories: readonly Directory[];
      /** Whether an `env` stood in front, which the rules' own `env *` ask already covers. */
      readonly viaEnv: boolean;
      /** Whether a command word on the way was written in disguise, as `'cat'` or `\cat`. */
      readonly hidden: boolean;
    }
  | { readonly kind: "allow" }
  | { readonly kind: "deny"; readonly message: string }
  | { readonly kind: "unreadable" };

type Parsed =
  | {
      readonly kind: "command";
      readonly words: readonly Word[];
      readonly split: boolean;
      readonly directories: readonly Directory[];
    }
  | Exclude<Unwrapped, { readonly kind: "none" } | { readonly kind: "command" }>;

type LongOption = "flag" | "arg" | "split" | "null" | "info";

/** GNU env 9's long options and whether they take an argument; the signal ones only through `=`. */
const LONG_OPTIONS = {
  "ignore-environment": "flag",
  null: "null",
  unset: "arg",
  chdir: "arg",
  "split-string": "split",
  argv0: "arg",
  "env0-from": "arg",
  "block-signal": "flag",
  "default-signal": "flag",
  "ignore-signal": "flag",
  "list-signal-handling": "flag",
  debug: "flag",
  help: "info",
  version: "info",
} satisfies Record<string, LongOption>;

const UNREADABLE = { kind: "unreadable" } as const;

/** Denied rather than asked about: no rule or saved approval can name the program, so every run would ask again. */
const VARIABLE_PROGRAM = { kind: "deny", message: VARIABLE_PROGRAM_MESSAGE } as const;

const NO_COMMAND =
  `\`env\` with no command prints the whole environment, which can hold secrets. Run the command itself, or \`printenv NAME\` for one variable. ${SECRETS_MESSAGE}`;

const NULL_DUMP = `\`env -0\` only exists to dump the environment, which can hold secrets. ${SECRETS_MESSAGE}`;

const ENV_WORDS = new Set(["env"]);
const PRECOMMANDS = new Set(["command", "builtin", "exec", "nohup", "time", "noglob", "nocorrect", "!"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

const LEADS_WRAPPER =
  /^\s*(?:[A-Za-z_][A-Za-z0-9_]*=|!\s|\S*['"\\]|(?:\/usr\/bin\/|\/bin\/)?(?:env|command|builtin|exec|nohup|time|noglob|nocorrect)(?:\s|$))/;

const SPECIAL = new Set(["$", "`", "*", "?", "[", "{", "<", ">", "|", "&", ";", "(", ")"]);
const MAX_ENVS = 2;
const MAX_STEPS = 6;

/** A command word without the directory of a real binary behind it, so `/usr/bin/nohup` reads as `nohup`. */
const commandName = (value: string): string => value.replace(/^(?:\/usr\/bin\/|\/bin\/)/, "");

/** How many words at the start are `VAR=value` assignments, as written: a quoted `"A=1"` is a command name. */
const leadingAssignments = (words: readonly Word[]): number => {
  const first = words.findIndex((word) => !ASSIGNMENT.test(word.raw) || word.dynamicName);

  return first < 0 ? words.length : first;
};

/** Whether the word is written with quotes, escapes or `$'...'`: it names something other than what it spells. */
const disguised = (word: Word | undefined): boolean => word !== undefined && word.raw !== word.value;

/** Whether the command a resource starts with is written in disguise, as `'printenv'`, `\cat` or `$'env'`. */
const disguisedHead = (resource: string): boolean => {
  const words = tokenize(resource);

  return words !== undefined && disguised(words[leadingAssignments(words)]);
};

/** Splits one simple command into words the way the shell would, or undefined when it can't tell. */
const tokenize = (text: string): Word[] | undefined => {
  const words: Word[] = [];
  let i = 0;

  while (i < text.length) {
    if (/\s/.test(text.charAt(i))) {
      i += 1;
      continue;
    }

    const start = i;
    let value = "";
    let dynamic = false;
    let dynamicName = false;
    let substitution = false;
    let variable = false;
    let equals = false;

    const expands = (at: number) => {
      dynamic = true;

      if ("$`~".includes(text.charAt(at))) variable = true;

      if (!equals) dynamicName = true;

      if (text.charAt(at) === "`" || (text.charAt(at) === "$" && text.charAt(at + 1) === "(")) substitution = true;
    };

    while (i < text.length && !/\s/.test(text.charAt(i))) {
      const char = text.charAt(i);

      if (char === "'") {
        const end = text.indexOf("'", i + 1);

        if (end < 0) return undefined;

        value += text.slice(i + 1, end);
        i = end + 1;
      } else if (char === '"') {
        i += 1;

        for (;;) {
          if (i >= text.length) return undefined;

          const inner = text.charAt(i);

          if (inner === '"') {
            i += 1;
            break;
          }

          if (inner === "\\") {
            const next = text.charAt(i + 1);

            if (next === "") return undefined;

            if ('"\\$`'.includes(next)) {
              value += next;
              i += 2;
              continue;
            }
          } else if (inner === "$" || inner === "`") {
            expands(i);
          }

          value += inner;
          i += 1;
        }
      } else if (char === "\\") {
        const next = text.charAt(i + 1);

        if (next === "") return undefined;

        value += next;
        i += 2;
      } else {
        if (SPECIAL.has(char) || ((char === "~" || char === "#") && i === start)) expands(i);

        if (char === "=") equals = true;

        value += char;
        i += 1;
      }
    }

    words.push({ raw: text.slice(start, i), value, start, dynamic, dynamicName, substitution, variable });
  }

  return words;
};

/** The arguments of a `-S` string, or undefined when it needs env's own quoting or escapes, or has anything a shell may expand. */
const splitString = (text: string): Word[] | undefined =>
  /[\\$#"'`{}*?[\]~]/.test(text)
    ? undefined
    : text
        .split(/\s+/)
        .filter((piece) => piece !== "")
        .map((piece) => ({
          raw: piece,
          value: piece,
          start: -1,
          dynamic: false,
          dynamicName: false,
          substitution: false,
          variable: false,
        }));

/** The long option an abbreviation stands for, when every option it could be agrees on its kind. */
const longOption = (name: string): { readonly name: string; readonly kind: LongOption } | undefined => {
  const entries = Object.entries(LONG_OPTIONS);
  const exact = entries.find(([option]) => option === name);

  if (exact !== undefined) return { name, kind: exact[1] };

  const candidates = entries.filter(([option]) => option.startsWith(name));
  const first = candidates[0];

  if (first === undefined || name === "") return undefined;

  if (candidates.length === 1) return { name: first[0], kind: first[1] };

  // Ambiguous: env itself refuses it, so any reading is safe as long as the kinds agree on arguments.
  return candidates.every(([, kind]) => kind === "flag") ? { name: first[0], kind: "flag" } : undefined;
};

/** Reads env's options and assignments from the words after `env`, down to the command it runs. */
const parseEnv = (input: readonly Word[]): Parsed => {
  let words = input;
  let i = 0;
  let split = false;
  let nul = false;
  const directories: Directory[] = [];

  // Takes `-S`'s string in as if it had been typed in its place, then carries on reading options.
  const expand = (text: string, next: number) => {
    const pieces = splitString(text);

    if (pieces === undefined) return false;

    words = [...pieces, ...words.slice(next)];
    i = 0;
    split = true;

    return true;
  };

  while (i < words.length) {
    const word = words[i];

    if (word === undefined) return UNREADABLE;

    const value = word.value;

    if (word.dynamicName) return word.variable && !/^-|=/.test(value) ? VARIABLE_PROGRAM : UNREADABLE;

    if (value === "--") {
      i += 1;
      break;
    }

    if (!value.startsWith("-") || value === "-") break;

    if (value.startsWith("--")) {
      const equals = value.indexOf("=");
      const option = longOption(value.slice(2, equals < 0 ? undefined : equals));
      const inline = equals < 0 ? undefined : value.slice(equals + 1);

      if (option === undefined) return UNREADABLE;

      if (option.kind === "info") return inline === undefined ? { kind: "allow" } : UNREADABLE;

      if (option.kind === "null") {
        if (inline !== undefined) return UNREADABLE;

        nul = true;
        i += 1;
        continue;
      }

      if (option.kind === "flag") {
        i += 1;
        continue;
      }

      const source = inline === undefined ? words[i + 1] : word;

      if (source === undefined || source.dynamic) return UNREADABLE;

      const argument = inline ?? source.value;
      const next = inline === undefined ? i + 2 : i + 1;

      if (option.kind === "split") {
        if (!expand(argument, next)) return UNREADABLE;
      } else {
        if (option.name === "chdir") directories.push({ path: argument, dynamic: false });

        i = next;
      }

      continue;
    }

    let next = i + 1;
    let expanded = false;

    for (let j = 1; j < value.length; j += 1) {
      const flag = value.charAt(j);

      if (flag === "i" || flag === "v") continue;

      if (flag === "0") {
        nul = true;
        continue;
      }

      if (!"uCSaP".includes(flag)) return UNREADABLE;

      const rest = value.slice(j + 1);
      const source = rest === "" ? words[i + 1] : word;

      if (source === undefined || source.dynamic) return UNREADABLE;

      const argument = rest === "" ? source.value : rest;

      next = rest === "" ? i + 2 : i + 1;

      if (flag === "S") {
        if (!expand(argument, next)) return UNREADABLE;

        expanded = true;
      }

      if (flag === "C") directories.push({ path: argument, dynamic: false });

      break;
    }

    if (!expanded) i = next;
  }

  const lone = words[i];

  if (lone !== undefined && lone.value === "-" && !lone.dynamic) i += 1;

  for (;;) {
    const word = words[i];

    if (word === undefined || !word.value.includes("=")) break;

    if (word.dynamicName || word.substitution) return UNREADABLE;

    i += 1;
  }

  if (nul) return { kind: "deny", message: NULL_DUMP };

  const command = words[i];

  if (command === undefined) return { kind: "deny", message: NO_COMMAND };

  if (command.variable) return VARIABLE_PROGRAM;

  if (command.dynamic) return UNREADABLE;

  return { kind: "command", words: words.slice(i), split, directories };
};

/** The word a precommand runs, "lookup" for a form that only looks a command up, undefined if unreadable. */
const skipPrecommand = (words: readonly Word[], at: number): Word | "lookup" | undefined => {
  const name = commandName(words[at]?.value ?? "");
  let i = at + 1;

  for (;;) {
    const word = words[i];

    if (word === undefined) return undefined;

    if (word.value === "--") {
      i += 1;
      break;
    }

    if (!word.value.startsWith("-") || word.value === "-") break;

    if (word.dynamic) return undefined;

    if (name === "command") {
      if (word.value !== "-p") return /^-[vV]$/.test(word.value) ? "lookup" : undefined;
    } else if (name === "exec") {
      const flags = /^-([cl]*)(a?)$/.exec(word.value);

      if (flags === null) return undefined;

      if (flags[2] !== "") {
        const argument = words[i + 1];

        if (argument === undefined || argument.dynamic) return undefined;

        i += 1;
      }
    } else if (name === "nohup") {
      return word.value === "--help" || word.value === "--version" ? "lookup" : undefined;
    } else if (name !== "time" || word.value !== "-p") {
      return undefined;
    }

    i += 1;
  }

  return words[i];
};

/** The command a shell resource runs when it is wrapped in `env`, `command`, `exec` or leading `VAR=value`s. */
const unwrap = (resource: string): Unwrapped => {
  let current = resource;
  let changed = false;
  let viaEnv = false;
  let hidden = false;
  let envs = 0;
  let steps = 0;
  const directories: Directory[] = [];

  for (;;) {
    steps += 1;

    if (steps > MAX_STEPS) return UNREADABLE;

    const words = tokenize(current);

    if (words === undefined) return UNREADABLE;

    const assignments = leadingAssignments(words);
    const head = words[assignments];

    if (head === undefined) return changed ? UNREADABLE : { kind: "none" };

    // A command substitution in an assignment runs its own command, which the resource doesn't show, and one with
    // spaces is split into words, so it comes before the check on what looks like the program.
    if (words.slice(0, assignments).some((word) => word.substitution)) return UNREADABLE;

    if (head.variable && (changed || assignments > 0)) return VARIABLE_PROGRAM;

    hidden ||= disguised(head);

    if (!head.dynamic && ENV_WORDS.has(commandName(head.value))) {
      envs += 1;

      if (envs > MAX_ENVS) return UNREADABLE;

      const parsed = parseEnv(words.slice(assignments + 1));

      if (parsed.kind !== "command") return parsed;

      const first = parsed.words[0];

      if (first === undefined) return UNREADABLE;

      directories.push(...parsed.directories);
      current = parsed.split ? parsed.words.map((word) => word.raw).join(" ") : current.slice(first.start).trim();
      changed = true;
      viaEnv = true;
      continue;
    }

    if (!head.dynamic && PRECOMMANDS.has(commandName(head.value))) {
      const next = skipPrecommand(words, assignments);

      if (next === "lookup") {
        return changed ? { kind: "command", command: current, directories, viaEnv, hidden } : { kind: "none" };
      }

      if (next === undefined) return UNREADABLE;

      current = current.slice(next.start).trim();
      changed = true;
      continue;
    }

    if (head.dynamic && (changed || assignments > 0)) return UNREADABLE;

    if (assignments === 0) {
      return changed ? { kind: "command", command: current, directories, viaEnv, hidden } : { kind: "none" };
    }

    current = current.slice(head.start).trim();
    changed = true;
  }
};

/**
 * Whether a shell resource may need judging past what the rules say: it starts with assignments, `env` or a
 * precommand, or its first word is written in disguise (`'env'`, `\cat`, `$'env'`), or it can't be read.
 */
export const mayWrapCommand = (resource: string): boolean => {
  const words = tokenize(resource);

  if (words === undefined) return LEADS_WRAPPER.test(resource);

  const assignments = leadingAssignments(words);
  const head = words[assignments];

  return (
    assignments > 0 ||
    disguised(head) ||
    (head !== undefined &&
      !head.dynamic &&
      (ENV_WORDS.has(commandName(head.value)) || PRECOMMANDS.has(commandName(head.value))))
  );
};

/** What a hook should make of a shell request that contains a wrapped command. */
export interface WrapperVerdict {
  readonly effect: PermissionEffect;
  readonly message?: string;
}

/** Whether `path` is absolute and already in its plainest form, so a rule on it can't be dodged by how it is spelled. */
const isPlainAbsolute = (path: string): boolean =>
  path.startsWith("/") &&
  path !== "/" &&
  !path.endsWith("/") &&
  !path.includes("//") &&
  !path.split("/").some((segment) => segment === "." || segment === "..");

/** The effect of moving to a directory, judged as core judges a `cd` there: an `external_directory` request. */
const directoryEffect = (directory: Directory, rules: readonly PermissionRule[]): PermissionEffect => {
  if (directory.dynamic || !isPlainAbsolute(directory.path)) return "ask";

  const effect = evaluateRules(rules, "external_directory", `${directory.path}/*`);

  if (effect === "deny") return effect;

  // The command's relative paths resolve inside it, so a directory holding a denied path (`~/.config/gh/hosts.yml`) asks.
  const holdsDenied = rules.some(
    (rule) =>
      rule.effect === "deny" &&
      wildcardMatch("external_directory", rule.action) &&
      rule.resource.split(/[*?]/, 1).join("").startsWith(`${directory.path}/`),
  );

  return holdsDenied ? strictest([effect, "ask"]) : effect;
};

/** Picks the message for a request that would ask, from the commands it runs and the rules it was judged under. */
export type Steer = (commands: readonly string[], rules: readonly PermissionRule[] | undefined) => string | undefined;

/**
 * The effect of a shell request whose resources include `env ...` or `VAR=value ...` commands, judged as if
 * each ran its wrapped command directly under `rules`, from the directory `env -C` moves to. Undefined when the
 * request has no such resource, or when it is left to the effect it already had. Anything that can't be read
 * is never allowed: it asks, or stays what it was when that was stricter. A command word written in disguise, or
 * held in a variable, is denied with a message to write it plainly.
 *
 * @param resources The parsed commands of the request.
 * @param incoming The effect the rules and saved approvals gave the request as written.
 * @param rules The agent's and session's rules, or undefined when they couldn't be read.
 * @param steer The message for a request that would ask but has a proper route, which turns the ask into a deny.
 */
export const wrapperVerdict = (
  resources: readonly string[],
  incoming: PermissionEffect,
  rules: readonly PermissionRule[] | undefined,
  steer: Steer,
): WrapperVerdict | undefined => {
  if (incoming === "deny") return undefined;

  try {
    return judgeWrappers(resources, incoming, rules, steer);
  } catch {
    return { effect: "ask" };
  }
};

const DISGUISED = { effect: "deny", message: DISGUISED_MESSAGE } as const;

const judgeWrappers = (
  resources: readonly string[],
  incoming: PermissionEffect,
  rules: readonly PermissionRule[] | undefined,
  steer: Steer,
): WrapperVerdict | undefined => {
  const unwrapped = resources.map((resource): Unwrapped => (mayWrapCommand(resource) ? unwrap(resource) : { kind: "none" }));

  if (unwrapped.every((item) => item.kind === "none")) {
    // Nothing wraps a command, but a first word in disguise can name anything, and no rule matches it by name.
    return resources.some(disguisedHead) ? DISGUISED : undefined;
  }

  const denied = unwrapped.find((item): item is Extract<Unwrapped, { kind: "deny" }> => item.kind === "deny");

  if (denied !== undefined) return { effect: "deny", message: denied.message };

  // What can't be judged is left to the effect it had, unless that was allow: then it asks.
  const unjudged: WrapperVerdict | undefined = incoming === "allow" ? { effect: "ask" } : undefined;

  if (unwrapped.some((item) => item.kind === "unreadable")) return unjudged;

  const wrapped: (Extract<Unwrapped, { kind: "command" }> & { readonly original: string })[] = [];
  const plain: string[] = [];

  for (const [index, item] of unwrapped.entries()) {
    if (item.kind === "command") wrapped.push({ ...item, original: resources[index] ?? "" });

    if (item.kind === "none") plain.push(resources[index] ?? "");
  }

  const commands = [...wrapped.map((item) => item.command), ...plain];

  // One rule for every spelling: a command word in disguise (`'cat'`, `\cat`, `$'env'`) is never matched by the
  // rules that name the command, so nothing with one is run, and the message says how to write it.
  if (wrapped.some((item) => item.hidden) || plain.some(disguisedHead)) return DISGUISED;

  if (rules === undefined && (wrapped.length > 0 || (plain.length > 0 && incoming !== "allow"))) return unjudged;

  const judge = (command: string) => evaluateRules(rules ?? [], "shell", command);

  // Without an `env`, nothing else in the rules covers the resource as written, so what it says counts too.
  const commandEffects = (item: (typeof wrapped)[number]) => [
    judge(item.command),
    ...(item.viaEnv ? [] : [judge(item.original)]),
  ];

  const wrappedEffects = wrapped.flatMap((item) => [
    ...commandEffects(item),
    ...item.directories.map((directory) => directoryEffect(directory, rules ?? [])),
  ]);

  // Resources that aren't wrapped keep what they were given, as saved approvals may have settled them.
  const plainEffect = incoming === "allow" ? "allow" : strictest(plain.map((command) => judge(command)));
  const effect = strictest([...wrappedEffects, plainEffect]);

  if (effect === "deny") {
    const command = wrapped.find((item) => commandEffects(item).includes("deny"))?.command;

    if (command !== undefined) {
      const guidance = shellGuidance(command);

      return {
        effect,
        message: `The command it wraps, \`${command}\`, is denied by the permission rules.${guidance === undefined ? "" : ` ${guidance}`}`,
      };
    }

    const directory = wrapped.flatMap((item) => item.directories).find((item) => directoryEffect(item, rules ?? []) === "deny");

    return {
      effect,
      message: directory === undefined ? undefined : `\`env\` moves to \`${directory.path}\`, which the permission rules deny.`,
    };
  }

  if (effect === "ask") {
    const message = steer(commands, rules);

    if (message !== undefined) return { effect: "deny", message };
  }

  return { effect };
};

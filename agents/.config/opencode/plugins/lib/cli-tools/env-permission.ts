/**
 * @file Judges `env ...` and `VAR=value ...` shell commands as the command they run. OpenCode's shell scanner
 * keeps them as one resource, so the wrapped command's own rules never apply to them.
 */

import { type PermissionEffect, type PermissionRule, evaluateRules, strictest } from "./permission-policy";
import { shellSteer } from "./shell-steer";

interface Word {
  readonly raw: string;
  readonly value: string;
  /** Where the word starts in the text it was read from, or -1 for a word that came from a `-S` string. */
  readonly start: number;
  /** Whether the shell would expand it into something else, such as `$X` or `*.sh`. */
  readonly dynamic: boolean;
  /** Whether that is so of the part before its first unquoted `=`. */
  readonly dynamicName: boolean;
}

/** What a shell resource that may wrap a command comes to. */
type Unwrapped =
  | { readonly kind: "none" }
  | { readonly kind: "command"; readonly command: string }
  | { readonly kind: "allow" }
  | { readonly kind: "deny"; readonly message: string }
  | { readonly kind: "unreadable" };

type Parsed =
  | { readonly kind: "command"; readonly words: readonly Word[]; readonly split: boolean }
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

const NO_COMMAND =
  "`env` with no command prints the whole environment, which can hold secrets. Run the command itself, or `printenv NAME` for one variable.";

const NULL_DUMP = "`env -0` only exists to dump the environment, which can hold secrets.";

const ENV_WORDS = new Set(["env", "/usr/bin/env", "/bin/env"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const MAY_WRAP = /^\s*(?:[A-Za-z_][A-Za-z0-9_]*=|(?:\/usr\/bin\/|\/bin\/)?env(?:\s|$))/;
const SPECIAL = new Set(["$", "`", "*", "?", "[", "{", "<", ">", "|", "&", ";", "(", ")"]);
const MAX_ENVS = 2;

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
    let equals = false;

    const expands = () => {
      dynamic = true;

      if (!equals) dynamicName = true;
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
            expands();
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
        if (SPECIAL.has(char) || ((char === "~" || char === "#") && i === start)) expands();

        if (char === "=") equals = true;

        value += char;
        i += 1;
      }
    }

    words.push({ raw: text.slice(start, i), value, start, dynamic, dynamicName });
  }

  return words;
};

/** The arguments of a `-S` string, or undefined when it needs env's own quoting, escapes or `${VAR}` expansion. */
const splitString = (text: string): Word[] | undefined =>
  /[\\$#"'`]/.test(text)
    ? undefined
    : text
        .split(/\s+/)
        .filter((piece) => piece !== "")
        .map((piece) => ({ raw: piece, value: piece, start: -1, dynamic: false, dynamicName: false }));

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

    if (word === undefined || word.dynamicName) return UNREADABLE;

    const value = word.value;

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

      const argument = inline ?? words[i + 1]?.value;

      if (argument === undefined) return UNREADABLE;

      const next = inline === undefined ? i + 2 : i + 1;

      if (option.kind === "split") {
        if (!expand(argument, next)) return UNREADABLE;
      } else {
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
      const argument = rest === "" ? words[i + 1]?.value : rest;

      if (argument === undefined) return UNREADABLE;

      next = rest === "" ? i + 2 : i + 1;

      if (flag === "S") {
        if (!expand(argument, next)) return UNREADABLE;

        expanded = true;
      }

      break;
    }

    if (!expanded) i = next;
  }

  const lone = words[i];

  if (lone !== undefined && lone.value === "-" && !lone.dynamic) i += 1;

  for (;;) {
    const word = words[i];

    if (word === undefined || !word.value.includes("=")) break;

    if (word.dynamicName) return UNREADABLE;

    i += 1;
  }

  if (nul) return { kind: "deny", message: NULL_DUMP };

  const command = words[i];

  if (command === undefined) return { kind: "deny", message: NO_COMMAND };

  if (command.dynamic) return UNREADABLE;

  return { kind: "command", words: words.slice(i), split };
};

/** The command a shell resource runs when it is wrapped in `env` or leading `VAR=value` assignments. */
const unwrap = (resource: string): Unwrapped => {
  let current = resource;
  let changed = false;
  let envs = 0;

  for (;;) {
    const words = tokenize(current);

    if (words === undefined) return UNREADABLE;

    let i = 0;

    while (i < words.length && ASSIGNMENT.test(words[i]?.value ?? "") && words[i]?.dynamicName === false) i += 1;

    const head = words[i];

    if (head === undefined) return changed ? UNREADABLE : { kind: "none" };

    if (ENV_WORDS.has(head.value) && !head.dynamic) {
      envs += 1;

      if (envs > MAX_ENVS) return UNREADABLE;

      const parsed = parseEnv(words.slice(i + 1));

      if (parsed.kind !== "command") return parsed;

      const first = parsed.words[0];

      if (first === undefined) return UNREADABLE;

      current = parsed.split ? parsed.words.map((word) => word.raw).join(" ") : current.slice(first.start).trim();
      changed = true;
      continue;
    }

    if (i === 0) return changed ? { kind: "command", command: current } : { kind: "none" };

    if (head.dynamic) return UNREADABLE;

    current = current.slice(head.start).trim();
    changed = true;
  }
};

/** Whether a shell resource starts like a command wrapped in `env` or assignments. */
export const mayWrapCommand = (resource: string): boolean => MAY_WRAP.test(resource);

/** What a hook should make of a shell request that contains a wrapped command. */
export interface WrapperVerdict {
  readonly effect: PermissionEffect;
  readonly message?: string;
}

/**
 * The effect of a shell request whose resources include `env ...` or `VAR=value ...` commands, judged as if
 * each ran its wrapped command directly under `rules`. Undefined when the request has no such resource, or when
 * it can't be judged without loosening it: the caller keeps the effect it already had.
 *
 * @param resources The parsed commands of the request.
 * @param incoming The effect the rules and saved approvals gave the request as written.
 * @param rules The agent's and session's rules, or undefined when they couldn't be read.
 */
export const wrapperVerdict = (
  resources: readonly string[],
  incoming: PermissionEffect,
  rules: readonly PermissionRule[] | undefined,
): WrapperVerdict | undefined => {
  if (incoming === "deny") return undefined;

  const unwrapped = resources.map((resource): Unwrapped => (mayWrapCommand(resource) ? unwrap(resource) : { kind: "none" }));

  if (unwrapped.every((item) => item.kind === "none")) return undefined;

  const denied = unwrapped.find((item): item is Extract<Unwrapped, { kind: "deny" }> => item.kind === "deny");

  if (denied !== undefined) return { effect: "deny", message: denied.message };

  if (unwrapped.some((item) => item.kind === "unreadable")) return undefined;

  const wrapped: string[] = [];
  const plain: string[] = [];

  for (const [index, item] of unwrapped.entries()) {
    if (item.kind === "command") wrapped.push(item.command);

    if (item.kind === "none") plain.push(resources[index] ?? "");
  }

  const commands = [...wrapped, ...plain];

  if (rules === undefined && (wrapped.length > 0 || (plain.length > 0 && incoming !== "allow"))) return undefined;

  const judge = (command: string) => evaluateRules(rules ?? [], "shell", command);
  const wrappedEffects = wrapped.map((command) => judge(command));

  // Resources that aren't wrapped keep what they were given, as saved approvals may have settled them.
  const plainEffect = incoming === "allow" ? "allow" : strictest(plain.map((command) => judge(command)));
  const effect = strictest([...wrappedEffects, plainEffect]);

  if (effect === "deny") {
    const command = wrapped.find((item) => judge(item) === "deny");

    return {
      effect,
      message: command === undefined ? undefined : `\`env\` runs \`${command}\`, which the permission rules deny.`,
    };
  }

  if (effect === "ask") {
    const message = shellSteer("shell", commands);

    if (message !== undefined) return { effect: "deny", message };
  }

  return { effect };
};

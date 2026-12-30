/**
 * @file Whether a word that picks what `ha` or `ha-bridge` does can't be read from the command, so it may
 * take Home Assistant down without a rule seeing it.
 */

/** A word of a command as the guard's parser reads it. */
interface Word {
  readonly raw: string;
  readonly value: string;
  /** Whether it's a word the shell takes as it is. */
  readonly plain: boolean;
}

export interface Call {
  readonly program: string;
  readonly args: readonly Word[];
  /** Whether that it is the program is a guess, as after a wrapper's word that may be an option's value. */
  readonly guessed?: boolean;
  /** Set when `xargs` runs it, so words also come from its input: the placeholders it replaces. */
  readonly fed?: readonly string[];
}

/**
 * Starts the `shell.listed` resource of a command whose subcommand can't be read. Only a rule written for it
 * should match, so the guard asks an ordinary way where the rules have none.
 */
export const UNREAD_PREFIX = "unread-subcommand: ";

/** The `ha-bridge` groups with a command that takes Home Assistant down. Every group of `ha` counts. */
const BRIDGE_GROUPS = new Set(["homeassistant", "hassio", "update", "agent"]);

/** A word a rule names, which tells a real call from `ha` as another program's argument. */
const NAMED =
  /^(?:core|homeassistant|ha|supervisor|su|os|host|ho|hassio|backups?|apps|addons|update|agent|restart|stop|rebuild|reboot|upgrade|shutdown|install|(?:host|restore)(?:-.*)?)$/;

const BARE_OPTIONS = new Set(["--", "--raw-json", "--no-progress", "--help", "-h"]);
const VALUE_OPTIONS = new Set(["--api-token", "--config", "--endpoint", "--log-level", "--socket"]);

/**
 * Quoted, and expanding only plain variables, so the shell makes one word of it whatever they hold. `"$@"`,
 * `"${list[@]}"` and zsh's `"${=name}"` can make more.
 */
const ONE_WORD = /^(?:--[\w-]+=)?"(?:[^"\\$`]|\\[^]|\$[A-Za-z_]\w*|\$\{[A-Za-z_]\w*(?::?-[^{}"$`]*)?\})*"$/;

export const hidesSubcommand = ({ program, args, guessed, fed }: Call): boolean => {
  const name = program.slice(program.lastIndexOf("/") + 1);

  if (name !== "ha" && name !== "ha-bridge") return false;

  if (guessed && !args.some((arg) => arg.plain && NAMED.test(arg.value))) return false;

  const picked: string[] = [];
  let option: string | undefined;

  /** How many words pick the subcommand, going by those read so far. */
  const needed = (): number => {
    const [group, command] = picked;

    if (name === "ha" || group === undefined) return 2;

    if (!BRIDGE_GROUPS.has(group)) return 1;

    return group === "agent" && command === "call" ? 3 : 2;
  };

  for (const arg of args) {
    if (picked.length >= needed()) return false;

    const before = option;

    option = undefined;

    if (!arg.plain || fed?.some((placeholder) => arg.value.includes(placeholder))) {
      // An option's value can't be the subcommand, unless the shell can split it into more words.
      if (ONE_WORD.test(arg.raw) && (arg.raw.startsWith("-") || VALUE_OPTIONS.has(before ?? ""))) continue;

      return true;
    }

    if (arg.value.startsWith("-")) {
      if (!BARE_OPTIONS.has(arg.value) && !arg.value.includes("=")) option = arg.value;
    } else if (before === undefined) {
      // A word after any other option may be its value, so it isn't counted.
      picked.push(arg.value);
    }
  }

  return fed !== undefined && picked.length < needed();
};

/** The strings `xargs` replaces with its input. `{}` needs no listing, as it is never a plain word. */
export const xargsPlaceholders = (words: readonly Word[]): readonly string[] =>
  words.flatMap((word, index) => {
    const option = /^(?:-[0rtpxo]*([Ii])|--replace=)(.*)$/.exec(word.value);

    if (option === null) return [];

    const [, flag, attached = ""] = option;
    const placeholder = attached === "" && flag === "I" ? (words[index + 1]?.value ?? "") : attached;

    return placeholder === "" ? [] : [placeholder];
  });

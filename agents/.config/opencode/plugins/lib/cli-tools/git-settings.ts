/**
 * @file The settings a `git` is given before its subcommand: whether one could run a program, and the command as
 * it reads without the ones that can't.
 */

interface Word {
  readonly raw: string;
  readonly value: string;
  readonly plain: boolean;
}

/**
 * Settings that only change what git prints, the name on a commit or which commits a fetch offers, whatever their
 * value.
 */
const HARMLESS_SETTING =
  /^(?:core\.(?:quotepath|abbrev|precomposeunicode)|fetch\.negotiationalgorithm|diff\.(?:mnemonicprefix|noprefix|srcprefix|dstprefix|renames|renamelimit|context|interhunkcontext|algorithm|colormoved|colormovedws|indentheuristic|relative|suppressblankempty|wordregex|statgraphwidth)|color\.(?:ui|diff|status|branch|grep|log)|log\.(?:date|decorate|abbrevcommit|follow|mailmap)|grep\.(?:linenumber|column|fullname|patterntype)|column\.ui|(?:user|author|committer)\.(?:name|email)|advice\.\w+|init\.defaultbranch)(?:=|$)/i;

/** Settings that are harmless only with this value. */
const HARMLESS_VALUE =
  /^(?:(?:core|sequence)\.editor=(?:true|:)|credential\.helper=|core\.fsmonitor=false|(?:commit|tag)\.gpgsign=false|gc\.auto=0|maintenance\.auto=false)$/i;

/** Options before the subcommand that take the next word. */
const VALUED = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--attr-source|--super-prefix|--config-env)$/;

/** Subcommands that run none of their words, and whose own `-c` isn't a setting. */
const RUNS_NO_WORD = new Set(["diff", "log", "show", "switch"]);

/** A word with spaces in it that is searched for or names something, rather than an option. */
const SEARCHED = /^(?:-[SG]|[^-])[^]*\s/;

/** The options before the subcommand, each with its value if it takes one, and the words from the subcommand on. */
const split = (args: readonly Word[]) => {
  const options: (readonly Word[])[] = [];
  let at = 0;

  for (;;) {
    const option = args[at];

    if (!option?.value.startsWith("-")) return { options, rest: args.slice(at) };

    const size = VALUED.test(option.value) ? 2 : 1;

    options.push(args.slice(at, at + size));
    at += size;
  }
};

const isHarmless = (setting: Word | undefined): boolean =>
  setting?.plain === true && (HARMLESS_SETTING.test(setting.value) || HARMLESS_VALUE.test(setting.value));

/** `git clone`'s own `-c` or `--config`, alone or last among flags that take no value. */
const CLONE_SETTING = /^(?:-[46lnqsv]*c|--con(?:f(?:ig?)?)?(?:=|$))/;

/** Whether a setting a `git clone` is given, and reads as it clones, could run a program. */
export const clonesWithProgram = (args: readonly Word[]): boolean => {
  const [command, ...rest] = split(args).rest;

  if (command?.value !== "clone") return false;

  const end = rest.findIndex((word) => word.value === "--");

  return rest.slice(0, end < 0 ? undefined : end).some((word, at) => {
    const option = CLONE_SETTING.exec(word.value);

    if (option === null) return false;

    const attached = word.value.slice(option[0].length);

    return !isHarmless(attached === "" ? rest[at + 1] : { ...word, value: attached });
  });
};

/** Whether a `-c` setting before the subcommand, or one of a `git clone`'s, could run a program. */
export const setsProgram = (args: readonly Word[]): boolean =>
  split(args).options.some(([option, value]) => option?.value === "-c" && !isHarmless(value)) || clonesWithProgram(args);

/** Whether a setting is taken from the environment, where it can't be read. */
export const setsFromEnvironment = (args: readonly Word[]): boolean =>
  split(args).options.some(([option]) => /^--config-env(?:=|$)/.test(option?.value ?? ""));

/**
 * A `git` without its harmless settings, without a `-c` of its subcommand's own and, with `text`, without the words
 * that subcommand only looks for. Undefined when that leaves it as it is, or a setting could run a program.
 */
export const withoutSettings = (args: readonly Word[], text: boolean): string | undefined => {
  if (setsProgram(args) || setsFromEnvironment(args)) return undefined;

  const {
    options,
    rest: [command, ...rest],
  } = split(args);

  if (!command?.plain) return undefined;

  const runsNone = RUNS_NO_WORD.has(command.value);

  const kept = [
    ...options.filter(([option]) => option?.value !== "-c").flat(),
    command,
    ...(runsNone ? rest.filter((word) => word.value !== "-c") : rest),
  ];

  const isSearched = (word: Word) => text && runsNone && word.plain && rest.includes(word) && SEARCHED.test(word.value);

  if (kept.length === args.length && !kept.some(isSearched)) return undefined;

  return ["git", ...kept.map((word) => (isSearched(word) ? "_" : word.raw))].join(" ");
};

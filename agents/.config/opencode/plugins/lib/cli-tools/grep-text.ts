/**
 * @file What of a `grep` or `jq` is only text: the words it searches for and the files it reads. The permission
 * rules that ask about words anywhere in a command don't read them.
 */

interface Word {
  readonly raw: string;
  readonly plain: boolean;
}

/** A word in quotes whose only expansions are plain variables, so nothing in it runs. */
const QUOTED = /^"(?:[^"\\$`]|\\[^]|\$[A-Za-z_]\w*|\$\{[A-Za-z_]\w*\})*"$/;

/** Parentheses outside quotes can hold code, as in zsh's glob qualifiers. */
const isText = ({ raw, plain }: Word): boolean =>
  plain ? /^["']/.test(raw) || !raw.includes("(") : QUOTED.test(raw);

/** The `grep` or `jq` with each word that is only text blanked out. What's left can still run something. */
export const withoutText = (program: string, args: readonly Word[]): string =>
  [program, ...args.map((word) => (isText(word) ? "_" : word.raw))].join(" ");

/** Whether a redirect, as written, can put output in a file. */
export const writesFile = (redirect: string): boolean =>
  redirect.includes(">") && !/^(?:\d*>&(?:\d+|-)|(?:\d*|&)>>?[ \t]*\/dev\/null)$/.test(redirect);

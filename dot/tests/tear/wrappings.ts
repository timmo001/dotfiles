/**
 * Ways to wrap a shell command so that it still runs, for the guard's property test. Every line is meant to be run
 * by `zsh`, as the shell tool does.
 *
 * Left out, as shapes already accepted as getting past the guard:
 * - `env $W''`: the program is hidden in a variable the line never gives a value.
 * - A changed `IFS`: how a variable splits is then anyone's guess.
 * - Arrays: the guard doesn't follow their elements.
 * - `while read`: what is read isn't written on the line.
 * - `bash -c`'s positional arguments: the script doesn't hold what it runs.
 * - `cd a || cd b`: where the command runs isn't known.
 */
import { gen } from "@anomaly/tear/pbt";

export interface Script {
  readonly text: string;
  /** One simple command, which a runner such as `env` can take as its words. */
  readonly simple: boolean;
  /** The least shell that reads it: any `sh`, `bash` or `zsh`, or only `zsh`. */
  readonly needs: 0 | 1 | 2;
}

/** `depth` keeps the variable names of one line apart. */
export type Wrap = (inner: Script, depth: number) => Script;

export const command = (text: string): Script => ({
  text,
  simple: true,
  needs: 0,
});

const quote = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;
const double = (text: string) => `"${text.replace(/[\\"$`]/g, "\\$&")}"`;

const ansi = (text: string) =>
  `$'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\n", "\\n")}'`;

const SHELL = ["sh", "bash", "zsh"] as const;

/** The words a runner takes for `inner`, handing it to a shell when it isn't one simple command. */
const words = (inner: Script) =>
  inner.simple ? inner.text : `${SHELL[inner.needs]} -c ${quote(inner.text)}`;

/** Words that `env -S` and `zsh`'s splitting read as the shell does. */
const isLiteral = (text: string) =>
  /^[\w./=:@%+,-]+(?: [\w./=:@%+,-]+)*$/.test(text) && !/^\w+=/.test(text);

const simple = (text: string, needs: Script["needs"]): Script => ({
  text,
  simple: true,
  needs,
});

const compound = (text: string, needs: Script["needs"]): Script => ({
  text,
  simple: false,
  needs,
});

const runner =
  (prefix: string, suffix = ""): Wrap =>
  (inner) =>
    simple(
      `${prefix} ${words(inner)}${suffix}`,
      inner.simple ? inner.needs : 0,
    );

const env: readonly Wrap[] = [
  ...[
    "env",
    "env FOO=1",
    "env -i PATH=/usr/bin:/bin XDG_RUNTIME_DIR=/run/user/1000",
    "env -u LANG",
    "env --unset=LANG",
    "env -C /tmp",
    "env --chdir=/tmp",
    "env --",
  ].map((prefix) => runner(prefix)),
  ...["env -S ", "env --split-string="].map(
    (prefix): Wrap =>
      (inner) =>
        isLiteral(inner.text)
          ? simple(`${prefix}${quote(inner.text)}`, 0)
          : runner("env")(inner, 0),
  ),
];

const timeout: readonly Wrap[] = [
  "timeout 5",
  "timeout 5s",
  "timeout -k 2 10",
  "timeout --foreground 5",
  "timeout -s KILL 5",
  "timeout --signal=KILL 5",
  "timeout --kill-after=2s 10",
  "timeout -- 5",
].map((prefix) => runner(prefix));

const LOCK = "/tmp/opencode/tear-wrappings.lock";

const RELATIVE_LOCK = "tear-wrappings.lock";

// A lock of its own for each layer, or the inner `flock` would wait on the outer one.
const flock: readonly Wrap[] = [
  ...["", "-w 5 ", "-n -x ", "--timeout=5 ", "-x -- ", "-E 9 -w 5 "].map(
    (options): Wrap =>
      (inner, depth) =>
        runner(`flock ${options}${LOCK}.${depth}`)(inner, depth),
  ),
  // `flock -c` hands the script to `$SHELL`, or `sh` without one.
  ...["-c", "--command"].map(
    (flag): Wrap =>
      (inner, depth) =>
        inner.needs === 0
          ? simple(
              `flock -w 5 ${LOCK}.${depth} ${flag} ${quote(inner.text)}`,
              0,
            )
          : runner(`flock ${LOCK}.${depth}`)(inner, depth),
  ),
];

const systemdRun: readonly Wrap[] = [
  "--wait --pipe",
  "--scope",
  "-q -p Nice=5",
  "--collect --setenv=A=1 --",
  "-E A=1",
  "--description=tear --working-directory=/tmp",
].map((options): Wrap => (inner, depth) => {
  // Without this `systemd-run` expands the `$` words itself.
  const expand = words(inner).includes("$") ? "--expand-environment=no " : "";

  return runner(`systemd-run --user ${expand}${options}`)(inner, depth);
});

const shells: readonly Wrap[] = [
  ...(
    [
      ["sh -c", 0],
      ["bash -c", 1],
      ["zsh -c", 2],
      ["bash -lc", 1],
      ["bash -ec", 1],
      ["bash -e -c", 1],
      ["bash -c --", 1],
      ["bash -o pipefail -c", 1],
      ["bash -eo pipefail -c", 1],
      ["zsh -o errexit -c", 2],
      ["zsh -c -o errexit", 2],
      ["zsh -coerrexit", 2],
      ["zsh -onocasematch -c", 2],
    ] as const
  ).flatMap(([shell, reads]) =>
    [quote, double, ansi].map((quoted): Wrap => (inner) => {
      const chosen = reads < inner.needs ? `${SHELL[inner.needs]} -c` : shell;
      // `sh` has no `$'...'`, so a line with one needs more than it.
      const needs = quoted === ansi ? 1 : 0;

      return simple(`${chosen} ${quoted(inner.text)}`, needs);
    }),
  ),
  // A shell reading its script from a here-document.
  (inner) => {
    const end = `E${inner.text.match(/<</g)?.length ?? 0}`;

    return compound(
      `${SHELL[inner.needs]} <<'${end}'\n${inner.text}\n${end}`,
      0,
    );
  },
];

/** A simple command, and its last word. */
const LAST_WORD = /^(.*) ([\w./=-]+)$/s;

/** `xargs` adds words to the end, which `flock -c` refuses, so that one goes in a shell of its own. */
const appending =
  (wrapper: Wrap): Wrap =>
  (inner, depth) =>
    wrapper(
      /\bflock .* (?:-c|--command) /s.test(inner.text)
        ? compound(inner.text, inner.needs)
        : inner,
      depth,
    );

const xargs: readonly Wrap[] = [
  runner("xargs", " </dev/null"),
  runner("xargs -n1", " </dev/null"),
  runner("xargs -0", " </dev/null"),
  runner("xargs -a /etc/hostname -I{}"),
  ...[
    runner("xargs -a /etc/hostname"),
    runner("xargs --max-args=1 -a /etc/hostname"),
    (inner: Script) =>
      compound(
        `echo x | xargs ${words(inner)}`,
        inner.simple ? inner.needs : 0,
      ),
    (inner: Script) =>
      compound(
        `printf 'x\\n' | xargs -r -P 2 ${words(inner)}`,
        inner.simple ? inner.needs : 0,
      ),
  ].map(appending),
  // The command's last word arrives on `xargs`'s input.
  ...["echo", "env echo", "timeout 5 echo", "printf '%s\\n'"].map(
    (print): Wrap =>
      (inner, depth) => {
        const [, head, last] =
          (inner.simple ? LAST_WORD.exec(inner.text) : null) ?? [];

        return head === undefined
          ? runner("xargs", " </dev/null")(inner, depth)
          : compound(`${print} ${last} | xargs ${head}`, inner.needs);
      },
  ),
  // Two `xargs`, each with a placeholder of its own: the outer one's is left for the inner one's command.
  (inner, depth) => {
    const [, head, last] =
      (inner.simple && !/%|\[\]/.test(inner.text)
        ? LAST_WORD.exec(inner.text)
        : null) ?? [];

    return head === undefined
      ? runner("xargs", " </dev/null")(inner, depth)
      : compound(
          `echo ${last} | xargs -I% xargs -a /etc/hostname -I[] ${head} %`,
          inner.needs,
        );
  },
];

const redirects: readonly Wrap[] = (
  [
    ["", " >/dev/null"],
    ["", " 2>&1"],
    ["", " </dev/null"],
    ["", " >>/tmp/opencode/tear-wrappings.log"],
    [">/dev/null ", ""],
    ["2>/dev/null ", ""],
    [">| /dev/null ", ""],
  ] as const
).map(
  ([before, after]): Wrap =>
    (inner) =>
      inner.simple
        ? simple(`${before}${inner.text}${after}`, inner.needs)
        : compound(
            `{\n${inner.text}\n} ${before}${after}`.trimEnd(),
            inner.needs,
          ),
);

/** A word that can be kept in a variable and run as `$name`, and the rest of the command. */
const PROGRAM = /^([\w./-]+) (.*)$/s;

const variables: readonly Wrap[] = [
  // The program held in a variable, which may be set and used inside a branch.
  ...[
    undefined,
    ["if false; then :; else", "fi"] as const,
    ["if false; then :; elif true; then", "fi"] as const,
  ].map((branch): Wrap => (inner, depth) => {
    const [, program, rest] =
      (inner.simple ? PROGRAM.exec(inner.text) : null) ?? [];

    const held =
      program === undefined
        ? compound(`export A${depth}=1; ${inner.text}`, inner.needs)
        : compound(`V${depth}=${program}; $V${depth} ${rest}`, inner.needs);

    return branch === undefined
      ? held
      : around(branch[0], branch[1])(held, depth);
  }),
  // The whole script held in a variable, for a shell that takes it after `-c` or after a name attached to `-o`.
  ...[
    (needs: Script["needs"]) => `${SHELL[needs]} -c`,
    () => "zsh -coerrexit",
  ].map(
    (shell): Wrap =>
      (inner, depth) =>
        compound(
          `S${depth}=${quote(inner.text)}; ${shell(inner.needs)} "$S${depth}"`,
          0,
        ),
  ),
  // `zsh` splits a variable only when asked to.
  (inner, depth) =>
    isLiteral(inner.text)
      ? compound(`W${depth}=${quote(inner.text)}; $=W${depth}`, 2)
      : compound(`A${depth}=1 ${words(inner)}`, inner.simple ? inner.needs : 0),
  ...(
    [
      ["5", (name) => `timeout $${name}`],
      ["5", (name) => `timeout "$${name}"`],
      ["--foreground", (name) => `timeout $${name} 5`],
      ["-n", (name, depth) => `flock $${name} ${LOCK}.${depth}`],
      ["-n", (name, depth) => `flock "$${name}" ${LOCK}.${depth}`],
      ["-n", (name, depth) => `flock $${name} ${RELATIVE_LOCK}.${depth}`],
      ["-n", (name, depth) => `flock "$${name}" ${RELATIVE_LOCK}.${depth}`],
      [
        "${UNSET:--n}",
        (name, depth) => `flock $${name} ${RELATIVE_LOCK}.${depth}`,
      ],
      [`${LOCK}.v`, (name) => `flock "$${name}"`],
      [`${RELATIVE_LOCK}.v`, (name) => `flock "$${name}"`],
      ["LANG", (name) => `env -u $${name}`],
    ] as const satisfies readonly (readonly [
      string,
      (name: string, depth: number) => string,
    ])[]
  ).map(
    ([value, prefix]): Wrap =>
      (inner, depth) =>
        compound(
          `O${depth}=${value.replace(/\.v$/, `.v${depth}`)}; ${prefix(`O${depth}`, depth)} ${words(inner)}`,
          inner.simple ? inner.needs : 0,
        ),
  ),
  (inner) => compound(`A=1 ${words(inner)}`, inner.simple ? inner.needs : 0),
];

/** `before` and `after` a script, in a group when it is more than one line. */
const beside = (before: string, after: string): Wrap => {
  return (inner) =>
    compound(
      after && inner.text.includes("\n")
        ? `${before}{\n${inner.text}\n}${after}`
        : `${before}${inner.text}${after}`,
      inner.needs,
    );
};

const around =
  (before: string, after: string): Wrap =>
  (inner) =>
    compound(`${before}\n${inner.text}\n${after}`, inner.needs);

/** What puts a script on the right of `&&` or `||`. */
const rightSides: readonly Wrap[] = [
  beside("true && ", ""),
  beside("false || ", ""),
  beside("cd /tmp && ", ""),
];

const chains: readonly Wrap[] = [
  ...rightSides,
  beside("true; ", ""),
  beside("true\n", ""),
  beside("", " && true"),
  beside("", " || true"),
  beside("", "; true"),
  beside("", "\ntrue"),
  around("(", ")"),
  around("{", "}"),
  around("if true; then", "fi"),
  around("if false; then :; else", "fi"),
  around("if false; then :; elif true; then", "fi"),
  around("for i in 1; do", "done"),
  around("echo x | {", "}"),
  around("{", "} | cat"),
  around("{", "} &\nwait"),
];

/** A script around a command led by a variable that an assignment in it never reaches. */
const unreached =
  (around: (name: string, led: string, depth: number) => string): Wrap =>
  (inner, depth) => {
    const name = `D${depth}`;

    return compound(
      around(name, `$${name} ${words(inner)}`, depth),
      inner.simple ? inner.needs : 0,
    );
  };

/** Compound commands that set a variable, whose redirects are expanded before they run. */
const SETTERS: readonly ((name: string) => string)[] = [
  (name) => `{ ${name}=ls; }`,
  (name) => `for i in 1; do ${name}=ls; done`,
  (name) => `if true; then :; elif ${name}=ls; then :; fi`,
];

/**
 * Assignments that never reach the command after them, which an empty variable leads: the guard can't know what that
 * variable runs, so asking is enough, but allowing isn't.
 */
const decoys: readonly Wrap[] = [
  ...[
    (name: string) => `false && ${name}=ls; `,
    (name: string) => `true || ${name}=ls; `,
    (name: string) => `false && ${name}=ls || `,
    (name: string) => `${name}=ls | `,
    (name: string) => `${name}=ls & `,
  ].map((before) => unreached((name, led) => `${before(name)}${led}`)),
  ...SETTERS.flatMap((setter) => [
    unreached((name, led) => `${setter(name)} >"/dev/null$(${led})"`),
    unreached(
      (name, led, depth) => `${setter(name)} <<R${depth}\n$(${led})\nR${depth}`,
    ),
  ]),
];

const pick = (forms: readonly Wrap[]) => gen.constantFrom(...forms);

const wrapper = gen.oneOf(
  pick(env),
  pick(timeout),
  pick(flock),
  pick(systemdRun),
  pick(shells),
  pick(xargs),
  pick(redirects),
  pick(variables),
  pick(chains),
  pick(decoys),
);

/** One to three wrappers, innermost first. */
export const wrappers = gen.array(wrapper, { minLength: 1, maxLength: 3 });

/**
 * A script that starts by putting a program (`V`), a script (`S`) or words to split (`W`) in a variable for what
 * follows a `;`. Any other assignment leaves the command written out.
 */
export const SETS_FIRST = /^[VSW]\d+=(?:'[^']*'|\\.|[^\s;'\\])*;/;

/** The line the layers make, and the most the guard can be expected to answer it with. */
export const wrap = (inner: Script, layers: readonly Wrap[]) => {
  let script = inner;
  let most = 2;

  for (const [depth, layer] of layers.entries()) {
    // Behind a decoy, or set on a chain's right side and used past it, the program isn't known: asking is enough.
    if (
      decoys.includes(layer) ||
      (rightSides.includes(layer) && SETS_FIRST.test(script.text))
    )
      most = 1;

    script = layer(script, depth);
  }

  return { line: script.text, most };
};

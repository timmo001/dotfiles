/**
 * Tear property tests for the app-written settings normaliser
 * (dot/src/lib/appWrittenSettings.ts), which decides whether a file an app
 * rewrote holds a real change. Key order and volatile fields must never
 * matter, and any other value must. A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { normaliseSettings } from "../../src/lib/appWrittenSettings.js";

const volatile = ["stamp", "bases.*.own", "*Rev"];

const word = gen.stringOf(gen.constantFrom("a", "b", "c", "é", " "), {
  maxLength: 6,
});

const count = gen.int({ min: 0, max: 10_000 });

// A file as one machine's app saved it: settings, then churn in the volatile
// fields, with the keys in whichever order the app wrote them.
const file = gen.record({
  theme: word,
  rules: gen.array(word, { maxLength: 4 }),
  stamp: count,
  rowsRev: count,
  own: count,
  peer: word,
  reversed: gen.bool(),
});

const render = (input: {
  theme: string;
  rules: string[];
  stamp: number;
  rowsRev: number;
  own: number;
  peer: string;
  reversed: boolean;
}) => {
  const entries: [string, unknown][] = [
    ["theme", input.theme],
    ["rules", input.rules],
    ["stamp", input.stamp],
    ["rowsRev", input.rowsRev],
    ["bases", { [input.peer]: { own: input.own, kinds: true } }],
  ];

  return JSON.stringify(
    Object.fromEntries(input.reversed ? entries.toReversed() : entries),
  );
};

propTest(
  "normaliseSettings ignores key order and volatile fields",
  property(file, file, (first, second) => {
    const same = {
      ...second,
      theme: first.theme,
      rules: first.rules,
      peer: first.peer,
    };

    expect(normaliseSettings(render(first), volatile)).toBe(
      normaliseSettings(render(same), volatile),
    );
  }),
);

propTest(
  "normaliseSettings sees a changed setting",
  property(file, word, (input, theme) => {
    const changed = {
      ...input,
      theme: `${input.theme}${theme}x`,
      reversed: !input.reversed,
    };

    expect(normaliseSettings(render(input), volatile)).not.toBe(
      normaliseSettings(render(changed), volatile),
    );
  }),
);

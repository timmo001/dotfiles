/**
 * Tear property tests for the app-written settings normaliser
 * (dot/src/lib/appWrittenSettings.ts), which decides whether a file an app
 * rewrote holds a real change. Key order and volatile fields must never
 * matter, and any other value must. A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect, test } from "bun:test";
import {
  describeSettingsChange,
  diffSettings,
  mergeSettings,
  normaliseSettings,
} from "../../src/lib/appWrittenSettings.js";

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

    expect(normaliseSettings(render(first), volatile, "a.json")).toBe(
      normaliseSettings(render(same), volatile, "a.json"),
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

    expect(normaliseSettings(render(input), volatile, "a.json")).not.toBe(
      normaliseSettings(render(changed), volatile, "a.json"),
    );
  }),
);

const solaar = (cookie: number, battery: number, dpi: number) =>
  `- 1.1.20\n- _NAME: Mouse\n  _battery: ${battery}\n  _config_cookie: [${cookie}, 55]\n  dpi: ${dpi}\n`;

propTest(
  "normaliseSettings ignores volatile list positions in YAML and sees a setting",
  property(count, count, count, count, (cookie, battery, dpi, other) => {
    const paths = ["0", "*._battery", "*._config_cookie"];

    expect(
      normaliseSettings(solaar(cookie, battery, dpi), paths, "c.yaml"),
    ).toBe(normaliseSettings(solaar(other, other + 1, dpi), paths, "c.yaml"));
    expect(
      normaliseSettings(solaar(cookie, battery, dpi), paths, "c.yaml"),
    ).not.toBe(
      normaliseSettings(solaar(cookie, battery, dpi + 1), paths, "c.yaml"),
    );
  }),
);

const merged = (stamp: number, theme: string, rules: string[]) =>
  `${JSON.stringify({ rules, stamp, theme }, null, 2)}\n`;

propTest(
  "mergeSettings keeps upstream's volatile fields and this machine's setting",
  property(count, count, word, (upstreamStamp, localStamp, theme) => {
    const base = merged(1, "dark", []);
    const ours = merged(upstreamStamp + 2, "dark", []);
    const theirs = merged(localStamp + 2, `${theme}x`, []);

    expect(
      mergeSettings({
        base,
        ours,
        theirs,
        volatile: ["stamp"],
        file: "a.json",
      }),
    ).toBe(merged(upstreamStamp + 2, `${theme}x`, []));
  }),
);

propTest(
  "mergeSettings takes upstream whole when this machine only moved volatile fields",
  property(count, count, (upstreamStamp, localStamp) => {
    const base = merged(1, "dark", []);
    const ours = merged(upstreamStamp, "light", []);
    const theirs = merged(localStamp, "dark", []);

    expect(
      mergeSettings({
        base,
        ours,
        theirs,
        volatile: ["stamp"],
        file: "a.json",
      }),
    ).toBe(ours);
  }),
);

propTest(
  "mergeSettings gives up when both sides changed the same setting",
  property(count, word, (stamp, theme) => {
    const base = merged(1, "dark", []);
    const ours = merged(stamp, `${theme}a`, []);
    const theirs = merged(stamp, `${theme}b`, []);

    expect(
      mergeSettings({
        base,
        ours,
        theirs,
        volatile: ["stamp"],
        file: "a.json",
      }),
    ).toBeNull();
  }),
);

interface Settings {
  readonly [key: string]: string | number | Settings;
}

const summary = (
  before: string,
  after: string,
  paths: string[],
  file: string,
) =>
  describeSettingsChange(
    diffSettings(
      normaliseSettings(before, paths, file) ?? "",
      normaliseSettings(after, paths, file) ?? "",
    ),
  );

test("a change in a file that is a list is named by position, as the volatile paths are", () => {
  const paths = ["0", "*._battery", "*._config_cookie"];

  expect(
    summary(
      "- 1.1.20\n- _NAME: A\n  _battery: 1\n  dpi: 800\n- _NAME: B\n  dpi: 400\n",
      "- 1.1.21\n- _NAME: A\n  _battery: 9\n  dpi: 800\n- _NAME: B\n  dpi: 1600\n",
      paths,
      "config.yaml",
    ),
  ).toBe("2.dpi changed");
});

test("a changed item in a list of objects is named by position", () => {
  expect(
    summary(
      "twitch:\n  - name: a\n    open: true\n  - name: b\n    open: true\n",
      "twitch:\n  - name: a\n    open: true\n  - name: b\n    open: false\n",
      [],
      "channels.yml",
    ),
  ).toBe("twitch.1.open changed");
});

test("a list of plain values stays one setting", () => {
  expect(
    summary('{"asked":["a","b"]}', '{"asked":["a","b","c"]}', [], "a.json"),
  ).toBe("asked changed");
});

test("mergeSettings drops a nested object whose last setting was removed", () => {
  const text = (value: Settings) => `${JSON.stringify(value, null, 2)}\n`;

  expect(
    mergeSettings({
      base: text({ group: { only: 1 }, stamp: 1, theme: "dark" }),
      ours: text({ group: { only: 1 }, stamp: 5, theme: "dark" }),
      theirs: text({ stamp: 2, theme: "dark" }),
      volatile: ["stamp"],
      file: "a.json",
    }),
  ).toBe(text({ stamp: 5, theme: "dark" }));
});

test("mergeSettings keeps upstream's volatile fields when this machine's file has no settings", () => {
  const text = (value: Settings) => `${JSON.stringify(value, null, 2)}\n`;

  expect(
    mergeSettings({
      base: text({ stamp: 1, theme: "dark" }),
      ours: text({ stamp: 5, theme: "dark" }),
      theirs: text({}),
      volatile: ["stamp"],
      file: "a.json",
    }),
  ).toBe(text({ stamp: 5 }));
});

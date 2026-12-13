/**
 * Tear property tests for small pure helpers. A failure prints a replay
 * token: `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { Schema } from "effect";
import { mkdtempSync, readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { plainStyler } from "../../src/lib/ansi.js";
import { writeRepoPicker } from "../../src/lib/repoShortcuts.js";
import { attachmentFor, attachmentTarget } from "../../src/lib/sessionQueue.js";
import { renderTable, truncate } from "../../src/lib/table.js";
import type { GitRepoShortcut } from "../../src/services/GitConfig.js";
import { formatDuration } from "../../src/services/OutputLog.js";

// Mostly tenths of a millisecond around the unit boundaries.
const durationMs = gen.oneOf(
  gen.int({ min: 9_990, max: 10_000 }).map((n) => n / 10),
  gen.int({ min: 599_400, max: 600_000 }).map((n) => n / 10),
  gen.int({ min: 0, max: 200_000 }),
);

propTest(
  "formatDuration stays within its unit's range",
  property(durationMs, (ms) => {
    const text = formatDuration(ms);
    const msForm = /^(\d+)ms$/.exec(text);
    const sForm = /^(\d+\.\d)s$/.exec(text);
    const mForm = /^(\d+)m (\d+)s$/.exec(text);

    if (msForm) expect(Number(msForm[1])).toBeLessThan(1000);
    else if (sForm) expect(Number(sForm[1])).toBeLessThan(60);
    else if (mForm) expect(Number(mForm[2])).toBeLessThan(60);
    else throw new Error(`Unexpected shape: ${text}`);
  }),
);

const cellText = gen.stringOf(gen.constantFrom("a", "b", " ", "界", "é", "…"), {
  maxLength: 12,
});

propTest(
  "truncate never exceeds the width and keeps text that fits",
  property(cellText, gen.int({ min: 0, max: 8 }), (text, width) => {
    const out = truncate(text, width);

    expect(Bun.stringWidth(out)).toBeLessThanOrEqual(width);

    if (Bun.stringWidth(text) <= width) expect(out).toBe(text);
  }),
);

const tableInput = gen
  .record({
    columns: gen.array(
      gen.record({
        header: gen.option(cellText, { nil: undefined }),
        flex: gen.bool(),
        align: gen.constantFrom("left", "right"),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    rows: gen.array(
      gen.record({
        group: gen.option(gen.constantFrom("g1", "group two"), {
          nil: undefined,
        }),
        rule: gen.bool(),
        cells: gen.array(cellText, { maxLength: 4 }),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    title: gen.option(cellText, { nil: undefined }),
    width: gen.int({ min: 4, max: 40 }),
  })
  .map((input) => ({ ...input, style: plainStyler }));

propTest(
  "renderTable lines all have the same width",
  property(tableInput, (input) => {
    const widths = renderTable(input).map((line) => Bun.stringWidth(line));

    expect(new Set(widths).size).toBe(1);
  }),
);

propTest(
  "renderTable top border closes with its corner",
  property(tableInput, (input) => {
    expect(renderTable(input)[0]?.endsWith("╮")).toBe(true);
  }),
);

const absolutePath = gen
  .array(gen.constantFrom("a", "b", "..a", "a.."), { maxLength: 4 })
  .map((parts) => `/${parts.join("/")}`);

propTest(
  "attachmentTarget(attachmentFor(path)) gives the path back",
  property(
    absolutePath,
    absolutePath,
    absolutePath,
    (path, directory, home) => {
      const target = attachmentTarget(
        attachmentFor(path, directory, home),
        directory,
        home,
      );

      // Only "/" itself has no place under any base.
      expect(target).toBe(path === "/" ? null : path);
    },
  ),
);

const NAMES = ["a", "b", "c", "[T] d", "[T] e", "[U] f"] as const;

const repoList = gen
  .array(
    gen.option(gen.constantFrom(...NAMES, "missing"), { nil: undefined }),
    { minLength: NAMES.length, maxLength: NAMES.length },
  )
  .flatMap((afters) =>
    gen
      .uniqueArray(gen.int({ min: 0, max: NAMES.length - 1 }), {
        minLength: 1,
        maxLength: NAMES.length,
      })
      .map((picked) =>
        picked.map((index): GitRepoShortcut => ({
          name: NAMES[index] ?? "",
          path: `/r/${index}`,
          aliases: [],
          herdrAfter: afters[index],
        })),
      ),
  );

const decodePicker = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Struct({ name: Schema.String }))),
);

propTest(
  "repo picker lists every repository once, after its predecessor",
  property(repoList, (repos) => {
    const directory = mkdtempSync(join(tmpdir(), "tear-picker-"));

    const names = decodePicker(
      readFileSync(writeRepoPicker(directory, repos), "utf8"),
    ).map((repo) => repo.name);

    expect([...names].sort()).toEqual(repos.map((repo) => repo.name).sort());

    const byName = new Map(repos.map((repo) => [repo.name, repo]));

    const predecessor = (repo: GitRepoShortcut | undefined) =>
      repo?.herdrAfter !== undefined && repo.herdrAfter !== repo.name
        ? byName.get(repo.herdrAfter)
        : undefined;

    // Entries round a cycle of predecessors have no place to follow.
    const reachesRoot = (repo: GitRepoShortcut) => {
      const seen = new Set<GitRepoShortcut>();

      for (let at = predecessor(repo); at; at = predecessor(at)) {
        if (seen.has(at)) return false;
        seen.add(at);
      }

      return true;
    };

    for (const repo of repos) {
      const before = predecessor(repo);

      if (before && reachesRoot(repo))
        expect(names.indexOf(before.name)).toBeLessThan(
          names.indexOf(repo.name),
        );
    }
  }),
);

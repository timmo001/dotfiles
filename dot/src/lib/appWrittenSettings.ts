import { Option, Schema } from "effect";
import {
  decodeJson,
  isJsonObject,
  isString,
  type JsonValue,
} from "./schema.js";

/**
 * The list of volatile fields, kept in the repository root beside the
 * `.gitattributes` that marks files `dot-app-written`. Each key is a file
 * path, relative to the repository, that the repository marks; its `volatile`
 * entries are the fields an app rewrites on its own (timestamps, counters,
 * machine ids) rather than ones a person changes on purpose.
 */
export const APP_WRITTEN_VOLATILE_FILE = ".dot-app-written.yml";

/** Volatile fields per app-written file. */
const VolatileList = Schema.Record(
  Schema.String,
  Schema.Struct({ volatile: Schema.Array(Schema.String) }),
);

/** Decode the text of {@link APP_WRITTEN_VOLATILE_FILE}; none when it isn't valid. */
export function parseVolatileList(
  text: string,
): Readonly<Record<string, readonly string[]>> | null {
  try {
    const decoded = Schema.decodeUnknownOption(VolatileList)(
      Bun.YAML.parse(text),
    );

    if (Option.isNone(decoded)) return null;

    return Object.fromEntries(
      Object.entries(decoded.value).map(([file, entry]) => [
        file,
        entry.volatile,
      ]),
    );
  } catch {
    return null;
  }
}

/** One key segment of a volatile field. */
interface FieldSegment {
  readonly pattern: RegExp;
  /** A segment of plain digits or a lone `*`, which also names a position in a list. */
  readonly index: boolean;
}

/** A volatile field as one pattern per key segment. */
type FieldPattern = readonly FieldSegment[];

/**
 * Turn a dotted field path into segment patterns. A segment matches one key
 * whole, and `*` inside it stands for any run of characters, so `*.stamp`
 * covers the `stamp` of every entry and `inbox*Rev` every revision counter.
 * A segment of digits or a lone `*` also names a position in a list, so
 * `*._battery` is the `_battery` of every item of a file that is a list.
 */
function compileField(field: string): FieldPattern {
  return field.split(".").map((segment) => {
    const escaped = segment
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");

    return {
      pattern: new RegExp(`^${escaped}$`, "s"),
      index: /^(\d+|\*)$/.test(segment),
    };
  });
}

/** What a key means to the volatile fields: whether it is one, and the patterns left below it. */
interface Descent {
  readonly volatile: boolean;
  readonly next: FieldPattern[];
}

/** Match a key against the volatile fields at one level. */
function descend(
  patterns: readonly FieldPattern[],
  key: string,
  inList: boolean,
): Descent {
  const next: FieldPattern[] = [];
  let volatile = false;

  for (const [head, ...rest] of patterns) {
    if (!head || (inList && !head.index) || !head.pattern.test(key)) continue;

    if (rest.length === 0) volatile = true;
    else next.push(rest);
  }

  return { volatile, next };
}

/** Copy a value with its object keys sorted and the volatile fields removed. */
function canonical(
  value: JsonValue,
  patterns: readonly FieldPattern[],
): JsonValue {
  if (Array.isArray(value))
    // A removed item stays as a null, so the items after it keep the position
    // the file gives them, which is what a summary names
    return value.map((item: JsonValue, position) => {
      const { volatile, next } = descend(patterns, String(position), true);

      return volatile ? null : canonical(item, next);
    });

  if (!isJsonObject(value)) return value;

  const entries: [string, JsonValue][] = [];

  for (const key of Object.keys(value).sort()) {
    const { volatile, next } = descend(patterns, key, false);

    if (volatile) continue;

    const child = value[key];
    const kept = canonical(child, next);

    // An object left empty only by removing its volatile fields is no setting
    const emptied =
      isJsonObject(child) &&
      Object.keys(child).length > 0 &&
      isJsonObject(kept) &&
      Object.keys(kept).length === 0;

    if (!emptied) entries.push([key, kept]);
  }

  return Object.fromEntries(entries);
}

/** How an app-written file is written: JSON, or YAML for a `.yml` or `.yaml` file. */
type SettingsFormat = "json" | "yaml";

const settingsFormat = (file: string): SettingsFormat =>
  /\.ya?ml$/i.test(file) ? "yaml" : "json";

/** Parse a settings file; throws when it isn't valid or isn't plain data. */
function parseSettings(text: string, file: string): JsonValue {
  return decodeJson(
    settingsFormat(file) === "yaml" ? Bun.YAML.parse(text) : JSON.parse(text),
  );
}

/**
 * The comparable form of an app-written JSON or YAML file: keys sorted at
 * every depth and the volatile fields removed, as `jq -S 'del(...)'` would
 * print it. The same edit gives the same answer on every machine. Returns
 * null when the text isn't valid, so the caller leaves such a file alone.
 */
export function normaliseSettings(
  text: string,
  volatile: readonly string[],
  file: string,
): string | null {
  let parsed: JsonValue;

  try {
    parsed = parseSettings(text, file);
  } catch {
    return null;
  }

  return JSON.stringify(canonical(parsed, volatile.map(compileField)));
}

/** Leaf settings by path, as JSON text of the key list; arrays and empty objects are leaves. */
function leafPaths(
  value: JsonValue,
  path: readonly string[],
  into: Map<string, JsonValue>,
): Map<string, JsonValue> {
  if (isJsonObject(value) && Object.keys(value).length > 0) {
    for (const [key, child] of Object.entries(value))
      leafPaths(child, [...path, key], into);
  } else if (path.length > 0 || !isJsonObject(value)) {
    // A file with no settings is no leaf: its settings are the ones missing,
    // and replacing the root would take the volatile fields with it
    into.set(JSON.stringify(path), value);
  }

  return into;
}

const decodeKeyPath = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

/**
 * A copy of `value` with the leaf at `path` set, or removed when `leaf` is
 * undefined. A parent left without keys by a removal goes too, so a nested
 * object whose last setting is deleted doesn't stay behind as `{}`.
 */
function withLeaf(
  value: JsonValue,
  path: readonly string[],
  leaf: JsonValue | undefined,
): JsonValue | undefined {
  const [key, ...rest] = path;

  if (key === undefined) return leaf;

  const entries: Record<string, JsonValue> = isJsonObject(value)
    ? { ...value }
    : {};

  const child =
    rest.length === 0 && leaf === undefined
      ? undefined
      : withLeaf(entries[key] ?? {}, rest, leaf);

  if (child === undefined) delete entries[key];
  else entries[key] = child;

  return Object.keys(entries).length === 0 ? undefined : entries;
}

const sameValue = (
  first: JsonValue | undefined,
  second: JsonValue | undefined,
) => JSON.stringify(first) === JSON.stringify(second);

/**
 * `merged` laid out as the file is, when `text` (the copy it was merged into)
 * is exactly `value` in that layout, so a merge writes only what changed.
 */
function jsonLayout(
  merged: JsonValue,
  value: JsonValue,
  text: string,
): string | null {
  return `${JSON.stringify(value, null, 2)}\n` === text
    ? `${JSON.stringify(merged, null, 2)}\n`
    : null;
}

/**
 * Merge an app-written file that this machine and upstream both changed since
 * `base`, as a rebase would, but counting only settings: volatile fields never
 * conflict, and upstream's values for them are kept. Returns the text to
 * commit, or null when the two sides changed the same setting differently, or
 * the merge would need the file reformatted (only JSON written two-space is
 * rewritten), so the caller asks instead. `ours` is upstream's copy and
 * `theirs` this machine's.
 */
export function mergeSettings(input: {
  readonly base: string;
  readonly ours: string;
  readonly theirs: string;
  readonly volatile: readonly string[];
  readonly file: string;
}): string | null {
  const patterns = input.volatile.map(compileField);
  let base: JsonValue;
  let ours: JsonValue;
  let theirs: JsonValue;

  try {
    base = parseSettings(input.base, input.file);
    ours = parseSettings(input.ours, input.file);
    theirs = parseSettings(input.theirs, input.file);
  } catch {
    return null;
  }

  const settings = (value: JsonValue) =>
    leafPaths(canonical(value, patterns), [], new Map());

  const [from, upstream, here] = [
    settings(base),
    settings(ours),
    settings(theirs),
  ];

  let merged = ours;
  let changes = 0;
  let replacedRoot = false;

  for (const key of new Set([...from.keys(), ...here.keys()])) {
    const [was, mine, now] = [from.get(key), upstream.get(key), here.get(key)];

    if (sameValue(was, now)) continue;

    if (!sameValue(was, mine)) {
      if (sameValue(mine, now)) continue;

      return null;
    }

    const path = decodeKeyPath(key);

    // A file with no settings in it, or a list, is one leaf: setting it
    // replaces everything including the volatile fields, so it isn't laid out
    // from upstream's copy
    if (path.length === 0) replacedRoot = true;

    merged = withLeaf(merged, path, now) ?? {};
    changes += 1;
  }

  if (changes === 0) return input.ours;

  const rendered =
    settingsFormat(input.file) === "json" && !replacedRoot
      ? jsonLayout(merged, ours, input.ours)
      : null;

  if (rendered !== null) return rendered;

  // Upstream only moved volatile fields, so this machine's copy holds every
  // setting; its own volatile values are the only thing that differs
  return sameValue(canonical(base, patterns), canonical(ours, patterns))
    ? input.theirs
    : null;
}

/** Whether a list holds other lists or objects, so its items are settings of their own. */
const hasNested = (items: readonly JsonValue[]) =>
  items.some((item) => isJsonObject(item) || Array.isArray(item));

/**
 * Leaf settings by dotted path. Objects are walked by key, and a list of
 * objects (or the whole file, when it is a list) by position, such as
 * `1.onboard_profiles`; a list of plain values, like an empty object, is one leaf.
 */
function leaves(
  value: JsonValue,
  path: string,
  into: Map<string, JsonValue>,
): Map<string, JsonValue> {
  const child = (key: string) => (path === "" ? key : `${path}.${key}`);

  if (isJsonObject(value) && Object.keys(value).length > 0) {
    for (const [key, item] of Object.entries(value))
      leaves(item, child(key), into);
  } else if (
    Array.isArray(value) &&
    value.length > 0 &&
    (path === "" || hasNested(value))
  ) {
    value.forEach((item, position) =>
      leaves(item, child(String(position)), into),
    );
  } else if (path !== "" || !isJsonObject(value)) {
    into.set(path, value);
  }

  return into;
}

const lineSet = (value: JsonValue) =>
  isString(value) ? value.split("\n").filter(Boolean) : [];

/** What differs between two normalised settings files, by dotted path. */
export interface SettingsChange {
  /** Paths present only after. */
  readonly added: readonly string[];
  /** Paths present only before. */
  readonly removed: readonly string[];
  /** Paths whose value differs, with the lines gained and lost in a multi-line string. */
  readonly changed: readonly {
    readonly path: string;
    readonly linesAdded: number;
    readonly linesRemoved: number;
  }[];
}

/**
 * What `after` changes in `before`, two copies of a file, by settings: null
 * when they differ only in volatile fields or layout, undefined when either
 * copy isn't valid.
 */
export function settingsChangeBetween(
  before: string,
  after: string,
  volatile: readonly string[],
  file: string,
): SettingsChange | null | undefined {
  const from = normaliseSettings(before, volatile, file);
  const to = normaliseSettings(after, volatile, file);

  if (from === null || to === null) return undefined;

  return from === to ? null : diffSettings(from, to);
}

/** Compare two normalised settings texts (see {@link normaliseSettings}). */
export function diffSettings(before: string, after: string): SettingsChange {
  const from = leaves(decodeJson(JSON.parse(before)), "", new Map());
  const to = leaves(decodeJson(JSON.parse(after)), "", new Map());
  const changed: SettingsChange["changed"][number][] = [];

  for (const [path, value] of to) {
    const old = from.get(path);

    if (old === undefined || JSON.stringify(old) === JSON.stringify(value))
      continue;

    const [was, now] = [lineSet(old), lineSet(value)];

    changed.push({
      path,
      linesAdded: now.filter((line) => !was.includes(line)).length,
      linesRemoved: was.filter((line) => !now.includes(line)).length,
    });
  }

  return {
    added: [...to.keys()].filter((path) => !from.has(path)),
    removed: [...from.keys()].filter((path) => !to.has(path)),
    changed,
  };
}

/** How many settings a change touches. */
export const countSettingsChange = (change: SettingsChange) =>
  change.changed.length + change.added.length + change.removed.length;

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** A short phrase for a change, such as `prompts.inbox.rules +2 lines, inboxFloatDrafts added`. */
export function describeSettingsChange(
  change: SettingsChange,
  limit = 4,
): string {
  const parts = [
    ...change.changed.map(({ path, linesAdded, linesRemoved }) => {
      const lines = [
        linesAdded > 0 ? `+${plural(linesAdded, "line")}` : "",
        linesRemoved > 0 ? `-${plural(linesRemoved, "line")}` : "",
      ].filter(Boolean);

      return lines.length > 0
        ? `${path} ${lines.join(" ")}`
        : `${path} changed`;
    }),
    ...change.added.map((path) => `${path} added`),
    ...change.removed.map((path) => `${path} removed`),
  ];

  if (parts.length <= limit) return parts.join(", ");

  return `${parts.slice(0, limit).join(", ")} and ${parts.length - limit} more`;
}

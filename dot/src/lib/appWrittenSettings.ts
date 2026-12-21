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

/** A volatile field as one regular expression per key segment. */
type FieldPattern = readonly RegExp[];

/**
 * Turn a dotted field path into segment patterns. A segment matches one key
 * whole, and `*` inside it stands for any run of characters, so `*.stamp`
 * covers the `stamp` of every entry and `inbox*Rev` every revision counter.
 */
function compileField(field: string): FieldPattern {
  return field.split(".").map((segment) => {
    const escaped = segment
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");

    return new RegExp(`^${escaped}$`, "s");
  });
}

/** Copy a value with its object keys sorted and the volatile fields removed. */
function canonical(
  value: JsonValue,
  patterns: readonly FieldPattern[],
): JsonValue {
  if (Array.isArray(value))
    return value.map((item: JsonValue) => canonical(item, []));

  if (!isJsonObject(value)) return value;

  const entries: [string, JsonValue][] = [];

  for (const key of Object.keys(value).sort()) {
    const next: FieldPattern[] = [];
    let volatile = false;

    for (const [head, ...rest] of patterns) {
      if (!head?.test(key)) continue;

      if (rest.length === 0) volatile = true;
      else next.push(rest);
    }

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

/**
 * The comparable form of an app-written JSON file: keys sorted at every
 * depth and the volatile fields removed, as `jq -S 'del(...)'` would print it.
 * The same edit gives the same answer on every machine. Returns null when the
 * text isn't JSON, so the caller leaves such a file alone.
 */
export function normaliseSettings(
  text: string,
  volatile: readonly string[],
): string | null {
  let parsed: JsonValue;

  try {
    parsed = decodeJson(JSON.parse(text));
  } catch {
    return null;
  }

  return JSON.stringify(canonical(parsed, volatile.map(compileField)));
}

/** Leaf settings by dotted path; arrays and empty objects are leaves. */
function leaves(
  value: JsonValue,
  path: string,
  into: Map<string, JsonValue>,
): Map<string, JsonValue> {
  if (isJsonObject(value) && Object.keys(value).length > 0) {
    for (const [key, child] of Object.entries(value))
      leaves(child, path === "" ? key : `${path}.${key}`, into);
  } else {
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

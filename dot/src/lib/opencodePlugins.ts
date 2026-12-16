import { Effect, FileSystem, Schema } from "effect";
import { join } from "path";
import { formatJson } from "../mcp/sync/formatJson.js";
import { Config } from "../services/Config.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { HOME_DIR } from "./paths.js";
import { runQuiet } from "./quietCommand.js";
import {
  decodeJsonObject,
  isJsonObject,
  isString,
  type JsonValue,
} from "./schema.js";

/** Failure while installing the shared OpenCode plugin dependencies. */
export class OpencodePluginInstallError extends Schema.TaggedError<OpencodePluginInstallError>()(
  "OpencodePluginInstallError",
  { message: Schema.String },
) {}

/**
 * Install the locked OpenCode plugin dependencies in the stow source.
 *
 * Stowed plugin files resolve imports from their symlink target, so the
 * dependencies must live beside the source rather than under `~/.config`.
 */
export const installOpencodePluginDependencies = Effect.gen(function* () {
  const config = yield* Config;

  const source = join(
    config.publicDotfiles,
    "agents",
    ".config",
    "opencode",
    "plugins",
  );

  const { exitCode: code } = yield* runQuiet(
    "bun",
    ["install", "--frozen-lockfile"],
    { cwd: source },
  );

  if (code !== 0) {
    return yield* new OpencodePluginInstallError({
      message: `Locked OpenCode plugin dependency install exited ${code}`,
    });
  }

  return source;
});

/**
 * Plugins every machine loads from the global OpenCode config.
 *
 * They name no branch (`#path:` alone, so npm still reads the folder), so
 * they use each repository's default branch without OpenCode updating them
 * by itself: a spec with a branch is updated on every check and on any
 * commit to the repository, each update a full install kept for a week.
 * `dot up` updates them instead, only when their package folder changed.
 */
export const GLOBAL_PLUGINS = [
  "github:timmo001/ha-bridge#path:packages/opencode",
  "github:timmo001/system-bridge#path:opencode-plugin",
  "github:timmo001/triage#path:opencode-plugin",
  "github:timmo001/upnext#path:opencode-plugin",
  "github:timmo001/skills#path:opencode-plugin",
  "github:timmo001/notes#path:opencode-plugin",
  "github:timmo001/context#path:opencode-plugin",
  "github:timmo001/effect-gh#path:opencode-plugin",
  "github:timmo001/kestrel#path:opencode-plugin",
];

/**
 * A GitHub spec in the `#path:` form, so an old `#main::path:` entry matches
 * its replacement.
 */
const withoutBranch = (spec: string) =>
  spec.replace(/(?:#[^:#]+::|::)path:/, "#path:");

const CONFIG_PATH = join("agents", ".config", "opencode", "opencode.json");

/** A `plugins` entry's package spec, whether a string or `{ package }`. */
const pluginSpec = (entry: JsonValue) =>
  isString(entry)
    ? entry
    : isJsonObject(entry) && isString(entry.package)
      ? entry.package
      : null;

/**
 * Add the missing {@link GLOBAL_PLUGINS} to the global OpenCode config, and
 * move entries that still name a branch to them, leaving every other entry
 * alone.
 *
 * The global config is stowed from the private overlay, so the entries are
 * written into its source there, as `dot mcp sync` does; without the overlay
 * they go into the live file.
 */
export const ensureGlobalOpencodePlugins = Effect.gen(function* () {
  const config = yield* Config;
  const fs = yield* FileSystem.FileSystem;

  const path =
    config.canUsePrivate && config.privateDotfiles !== null
      ? join(config.privateDotfiles, CONFIG_PATH)
      : join(HOME_DIR, ".config", "opencode", "opencode.json");

  const existing = (yield* fs.exists(path))
    ? decodeJsonObject(JSON.parse(yield* fs.readFileString(path)))
    : {};

  const global = new Set(GLOBAL_PLUGINS);

  const current = Schema.decodeUnknownSync(Schema.Array(Schema.Json))(
    existing.plugins ?? [],
  );

  // Entries that still name a branch move to the `#path:` spec, keeping their
  // options
  const plugins = current.map((entry): JsonValue => {
    const spec = pluginSpec(entry);
    const bare = spec === null ? null : withoutBranch(spec);

    if (bare === null || bare === spec || !global.has(bare)) return entry;

    return isJsonObject(entry)
      ? Object.fromEntries([...Object.entries(entry), ["package", bare]])
      : bare;
  });

  const present = new Set(plugins.map(pluginSpec));
  const added = GLOBAL_PLUGINS.filter((spec) => !present.has(spec));

  const moved = plugins.flatMap((entry, index) => {
    const spec = pluginSpec(entry);

    return entry !== current[index] && spec !== null ? [spec] : [];
  });

  if (added.length > 0 || moved.length > 0) {
    yield* Effect.sync(() =>
      writeFileAtomic(
        path,
        formatJson({ ...existing, plugins: [...plugins, ...added] }),
        { createDirectory: true },
      ),
    );
  }

  return { path, added, moved };
});

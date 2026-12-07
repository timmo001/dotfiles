import { Effect, FileSystem } from "effect";
import { cliStyler } from "./ansi.js";
import { join } from "path";
import { writeFileAtomic } from "./atomicWrite.js";
import { Config } from "../services/Config.js";
import { OutputLog } from "../services/OutputLog.js";
import { CONFIG_DIR, HOME_DIR, displayPath } from "./paths.js";
import { ENV, envString } from "./env.js";
import { resolvedOmarchyHost } from "./omarchyHost.js";
import { pathExists, readTextOrNull } from "./fsProbe.js";
import {
  decodeJson,
  isBoolean,
  isJsonObject,
  isNumber,
  isString,
  type JsonObject,
  type JsonValue,
} from "./schema.js";

/** A single bar layout entry: a plugin id plus inline per-instance settings. */
interface BarEntry {
  id: string;
  /** Which of several entries of the same widget this is, when it's one of them. */
  instance?: string;
  readonly format?: string;
  readonly run?: string;
  readonly revealOnHover?: boolean;
  readonly primaryOnly?: boolean;
  readonly primaryOutput?: string;
  readonly persistent?: boolean;
  readonly customAgentField?: string;
  readonly [key: string]: string | number | boolean | undefined;
}

/** The bar layout sections of an Omarchy `shell.json`. */
interface ShellLayout {
  left: BarEntry[];
  center: BarEntry[];
  right: BarEntry[];
  [key: string]: BarEntry[] | undefined;
}

const BAR_SECTIONS = [
  "left",
  "centerBegin",
  "center",
  "centerEnd",
  "tray",
  "right",
] as const;

/** A bar section accepted by Omarchy's placement commands. */
type BarSection = (typeof BAR_SECTIONS)[number];

/** Persisted placement for a managed third-party bar widget. */
export interface ManagedPluginPlacement {
  /** Target bar section. */
  readonly section: BarSection;
  /** Insert before this widget when present. */
  readonly before?: string;
  /** Insert after this widget when present. */
  readonly after?: string;
  /** Insert at this zero-based index when supplied. */
  readonly index?: number;
}

interface PluginSettings {
  readonly [key: string]: JsonValue | undefined;
}

/** A third-party plugin whose source and layout are managed by dotfiles. */
export interface ManagedPlugin {
  /** Plugin manifest id. */
  readonly id: string;
  /**
   * Names one of several bar entries of a widget that allows more than one,
   * such as `timmo.command`. Each id and instance pair is placed on its own.
   */
  readonly instance?: string;
  /** Whether the plugin is included in generated shell configuration. */
  readonly enabled?: boolean;
  /** Whether dotfiles manages the plugin's source and deployment. */
  readonly managed?: boolean;
  /**
   * GitHub `owner/repo` of a tracked repository whose remote default branch
   * supplies the plugin, in place of a Git submodule.
   */
  readonly repository?: string;
  /** Plugin directory inside a submodule or tracked repository, when not at its root. */
  readonly path?: string;
  /** Hosts that include the plugin; omit for every host. */
  readonly onlyHosts?: readonly string[];
  /** Stock widget id replaced by this plugin. */
  readonly replace?: string;
  /** Whether settings from a replaced stock entry are preserved. */
  readonly inheritSettings?: boolean;
  /** Persistent bar placement. Omit for a non-widget shell plugin. */
  readonly placement?: ManagedPluginPlacement;
  /** Settings applied to every host. */
  readonly settings?: PluginSettings;
  /** Settings applied only to a named host. */
  readonly hosts?: ManagedPluginHosts;
}

interface ManagedPluginHosts {
  readonly [host: string]: PluginSettings;
}

/** A stock plugin disabled outright, such as a service another program replaces. */
export interface DisabledPlugin {
  /** Plugin manifest id. */
  readonly id: string;
  /** Hosts that disable the plugin; omit for every host. */
  readonly onlyHosts?: readonly string[];
}

/** Declarative customisation applied to Omarchy's stock shell layout. */
export interface ManagedPluginConfig {
  /** Stock widgets removed from the generated layout. */
  readonly remove: readonly string[];
  /** Stock plugins disabled outright, written as an id or `{ id, onlyHosts }`. */
  readonly disable: readonly DisabledPlugin[];
  /** Custom widgets placed into the generated layout. */
  readonly plugins: readonly ManagedPlugin[];
}

/** A managed plugin's identity: its id, and its instance when it has one. */
function pluginKey({ id, instance }: ManagedPlugin): string {
  return instance === undefined ? id : `${id}#${instance}`;
}

/** Merge an optional private plugin registry over the public registry. */
export function mergeManagedPluginConfigs(
  publicConfig: ManagedPluginConfig,
  privateConfig: ManagedPluginConfig,
): ManagedPluginConfig {
  const privateKeys = new Set(privateConfig.plugins.map(pluginKey));

  return {
    remove: [...new Set([...publicConfig.remove, ...privateConfig.remove])],
    disable: [...publicConfig.disable, ...privateConfig.disable],
    plugins: [
      ...publicConfig.plugins.filter(
        (plugin) => !privateKeys.has(pluginKey(plugin)),
      ),
      ...privateConfig.plugins,
    ],
  };
}

/** The `bar` block of an Omarchy `shell.json` (unknown fields preserved). */
interface ShellBar {
  position?: string;
  /** Bar background: `opaque`, `glassy` or `none`. */
  background?: string;
  layout: ShellLayout;
  [key: string]: JsonValue | ShellLayout | undefined;
}

/**
 * The parts of Omarchy's `shell.json` this generator reads and mutates. All
 * other fields (`version`, clock formats, weather, future
 * additions) are preserved verbatim via the index signatures.
 */
interface ShellConfig {
  idle?: { screensaver: number; lock: number };
  bar: ShellBar;
  dock?: ShellDock;
  plugins?: BarEntry[];
  [key: string]:
    | JsonValue
    | ShellBar
    | ShellDock
    | BarEntry[]
    | { screensaver: number; lock: number }
    | undefined;
}

/** The `dock` block of an Omarchy `shell.json` (unknown fields preserved). */
interface ShellDock {
  visibility?: string;
  [key: string]: JsonValue | undefined;
}

interface MutablePluginPlacement {
  section: BarSection;
  before?: string;
  after?: string;
  index?: number;
}

interface MutableManagedPlugin {
  id: string;
  instance?: string;
  enabled?: boolean;
  managed?: boolean;
  repository?: string;
  path?: string;
  onlyHosts?: readonly string[];
  replace?: string;
  inheritSettings?: boolean;
  placement?: ManagedPluginPlacement;
  settings?: PluginSettings;
  hosts?: ManagedPluginHosts;
}

/** Path to Omarchy's shipped default `shell.json` under `$OMARCHY_PATH`. */
function omarchyDefaultShellConfigPath(): string {
  const base =
    envString(ENV.OMARCHY_PATH) ?? join(HOME_DIR, ".local", "share", "omarchy");

  return join(base, "config", "omarchy", "shell.json");
}

/** Narrow an unknown value to a `BarEntry[]` (array of `{ id: string, ... }`). */
function isBarEntryArray(value: JsonValue): boolean {
  return (
    Array.isArray(value) &&
    value.every((entry) => isJsonObject(entry) && isString(entry.id))
  );
}

/** Narrow parsed JSON to the {@link ShellConfig} shape this generator mutates. */
function isShellConfig(value: JsonValue): value is JsonObject & ShellConfig {
  if (!isJsonObject(value)) return false;
  const bar = value.bar;

  if (bar === undefined || !isJsonObject(bar)) return false;
  const layout = bar.layout;

  if (layout === undefined || !isJsonObject(layout)) return false;
  const { left, center, right } = layout;

  return (
    isBarEntryArray(left) &&
    isBarEntryArray(center) &&
    isBarEntryArray(right) &&
    Object.values(layout).every(isBarEntryArray)
  );
}

/** Every section list present in a layout, including Omarchy's newer ones. */
function layoutSections(layout: ShellLayout): BarEntry[][] {
  return Object.values(layout).filter((entries) => entries !== undefined);
}

function isBarSection(value: JsonValue | undefined): value is BarSection {
  return BAR_SECTIONS.some((section) => section === value);
}

/** Place a managed widget after removing any previous instance. */
function placeManagedPlugin(
  layout: ShellLayout,
  plugin: ManagedPlugin,
  host: string,
): void {
  const placement = plugin.placement;

  if (!placement) return;
  let existing: BarEntry | undefined;

  // Only this instance is replaced, so other entries of the same widget stay
  const matches = (entry: BarEntry) =>
    (entry.id === plugin.id && entry.instance === plugin.instance) ||
    entry.id === plugin.replace;

  for (const entries of layoutSections(layout)) {
    let index = entries.findIndex(matches);

    while (index !== -1) {
      existing ??= entries[index];
      entries.splice(index, 1);
      index = entries.findIndex(matches);
    }
  }

  const entries = (layout[placement.section] ??= []);

  const beforeIndex = placement.before
    ? entries.findIndex((entry) => entry.id === placement.before)
    : -1;

  const afterIndex = placement.after
    ? entries.findIndex((entry) => entry.id === placement.after)
    : -1;

  const index =
    beforeIndex !== -1
      ? beforeIndex
      : afterIndex !== -1
        ? afterIndex + 1
        : placement.index === undefined
          ? entries.length
          : Math.min(placement.index, entries.length);

  const entry: BarEntry = { id: plugin.id };

  if (plugin.inheritSettings !== false && existing)
    Object.assign(entry, existing);
  entry.id = plugin.id;

  if (plugin.settings) Object.assign(entry, plugin.settings);

  if (plugin.hosts?.[host]) Object.assign(entry, plugin.hosts[host]);

  if (plugin.instance !== undefined) entry.instance = plugin.instance;
  entries.splice(index, 0, entry);
}

/** Parse the managed-plugin registry consumed by the shell generator. */
export function parseManagedPlugins(
  value: JsonValue,
): ManagedPluginConfig | null {
  if (!isJsonObject(value)) return null;
  const { remove, disable = [], plugins } = value;

  if (
    !Array.isArray(remove) ||
    !remove.every((id) => isString(id) && isPluginId(id))
  )
    return null;

  if (!Array.isArray(disable)) return null;

  const disabled: DisabledPlugin[] = [];

  for (const entry of disable) {
    if (isPluginId(entry)) {
      disabled.push({ id: entry });
      continue;
    }

    if (!isJsonObject(entry)) return null;
    const { id, onlyHosts } = entry;

    if (!isPluginId(id)) return null;

    if (onlyHosts === undefined) {
      disabled.push({ id });
      continue;
    }

    if (!Array.isArray(onlyHosts) || !onlyHosts.every(isString)) return null;
    disabled.push({ id, onlyHosts: onlyHosts.filter(isString) });
  }

  if (!Array.isArray(plugins)) return null;

  const parsed: ManagedPlugin[] = [];
  const ids = new Set<string>();

  for (const plugin of plugins) {
    if (!isJsonObject(plugin)) return null;

    const {
      id,
      instance,
      enabled,
      managed,
      repository,
      path,
      onlyHosts,
      replace,
      inheritSettings,
      placement,
      settings,
      hosts,
    } = plugin;

    if (!isString(id) || !isPluginId(id)) return null;

    if (instance !== undefined && !isPluginId(instance)) return null;
    const key = instance === undefined ? id : `${id}#${instance}`;

    if (ids.has(key)) return null;
    ids.add(key);

    if (enabled !== undefined && !isBoolean(enabled)) return null;

    if (managed !== undefined && !isBoolean(managed)) return null;

    if (repository !== undefined && !isRepositorySlug(repository)) return null;

    if (path !== undefined && !isPluginPath(path)) return null;

    if (
      onlyHosts !== undefined &&
      (!Array.isArray(onlyHosts) || !onlyHosts.every(isString))
    )
      return null;

    if (replace !== undefined && !isPluginId(replace)) return null;

    if (inheritSettings !== undefined && !isBoolean(inheritSettings))
      return null;

    if (settings !== undefined && !isSettings(settings)) return null;

    if (
      hosts !== undefined &&
      (!isJsonObject(hosts) || !Object.values(hosts).every(isSettings))
    )
      return null;
    const parsedPlugin: MutableManagedPlugin = { id };

    if (instance !== undefined && isString(instance))
      parsedPlugin.instance = instance;

    if (enabled !== undefined && isBoolean(enabled))
      parsedPlugin.enabled = enabled;

    if (placement !== undefined) {
      if (!isJsonObject(placement)) return null;
      const { section, before, after, index } = placement;

      if (!isBarSection(section)) return null;

      if (before !== undefined && !isString(before)) return null;

      if (after !== undefined && !isString(after)) return null;

      if (before !== undefined && after !== undefined) return null;

      if (
        index !== undefined &&
        (!isNumber(index) || !Number.isInteger(index) || index < 0)
      )
        return null;

      if (index !== undefined && (before !== undefined || after !== undefined))
        return null;
      const parsedPlacement: MutablePluginPlacement = { section };

      if (before !== undefined) parsedPlacement.before = before;

      if (after !== undefined) parsedPlacement.after = after;

      if (index !== undefined && isNumber(index)) parsedPlacement.index = index;
      parsedPlugin.placement = parsedPlacement;
    } else if (replace !== undefined || inheritSettings !== undefined) {
      return null;
    }

    if (managed !== undefined && isBoolean(managed))
      parsedPlugin.managed = managed;

    if (isRepositorySlug(repository)) parsedPlugin.repository = repository;

    if (path !== undefined && isPluginPath(path)) parsedPlugin.path = path;

    if (Array.isArray(onlyHosts))
      parsedPlugin.onlyHosts = onlyHosts.filter(isString);

    if (replace !== undefined && isString(replace))
      parsedPlugin.replace = replace;

    if (inheritSettings !== undefined && isBoolean(inheritSettings))
      parsedPlugin.inheritSettings = inheritSettings;

    if (settings !== undefined && isSettings(settings))
      parsedPlugin.settings = settings;

    if (hosts !== undefined && isJsonObject(hosts)) {
      parsedPlugin.hosts = Object.fromEntries(
        Object.entries(hosts).filter((entry): entry is [string, JsonObject] =>
          isSettings(entry[1]),
        ),
      );
    }

    parsed.push(parsedPlugin);
  }

  return { remove, disable: disabled, plugins: parsed };
}

function isPluginId(value: JsonValue): value is string {
  return (
    isString(value) &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) &&
    !value.includes("..")
  );
}

/** A GitHub `owner/repo` slug. */
function isRepositorySlug(value: JsonValue | undefined): value is string {
  return (
    isString(value) &&
    /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(value) &&
    !value.includes("..")
  );
}

/** Whether a path is a relative subdirectory that cannot escape its checkout. */
export function isRelativePluginPath(value: string): boolean {
  return (
    !value.startsWith("/") &&
    value
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}

/** A relative subdirectory that cannot escape its checkout. */
export function isPluginPath(value: JsonValue): value is string {
  return isString(value) && isRelativePluginPath(value);
}

function isSettings(value: JsonValue): value is JsonObject {
  return isJsonObject(value);
}

/**
 * Merge personal widgets and host overrides into Omarchy's default shell
 * config, mutating `base` in place. Default widgets are kept; personal modules
 * are inserted around them ("add, not remove"). The clock moves to the end of
 * the right section; the stock weather widget is replaced by the unified Home
 * Assistant dashboard immediately after the tray expansion. The bar background
 * is opaque and the dock is turned off on every host.
 *
 * @param base - Parsed Omarchy default `shell.json`.
 * @param host - The `OMARCHY_HOST` value (e.g. `desktop`, `laptop`).
 */
export function mergeOmarchyShellConfig(
  base: ShellConfig,
  host: string,
  managedPlugins: ManagedPluginConfig = {
    remove: [],
    disable: [],
    plugins: [],
  },
): ShellConfig {
  base.idle =
    host === "laptop"
      ? { screensaver: 150, lock: 300 }
      : { screensaver: 1800, lock: 3600 };
  base.bar.position = host === "laptop" ? "bottom" : "top";
  base.bar.background = "opaque";

  base.dock = { ...base.dock, visibility: "off" };

  for (const entries of layoutSections(base.bar.layout)) {
    for (const id of managedPlugins.remove) {
      let index = entries.findIndex((entry) => entry.id === id);

      while (index !== -1) {
        entries.splice(index, 1);
        index = entries.findIndex((entry) => entry.id === id);
      }
    }
  }

  const disable = managedPlugins.disable
    .filter(({ onlyHosts }) => !onlyHosts || onlyHosts.includes(host))
    .map(({ id }) => id);

  if (disable.length > 0) {
    const existing = Array.isArray(base.disabledPlugins)
      ? base.disabledPlugins.filter(isString)
      : [];

    base.disabledPlugins = [...new Set([...existing, ...disable])];
  }

  for (const plugin of managedPlugins.plugins) {
    if (
      plugin.enabled === false ||
      (plugin.onlyHosts && !plugin.onlyHosts.includes(host))
    )
      continue;

    if (plugin.placement) {
      placeManagedPlugin(base.bar.layout, plugin, host);
    } else {
      base.plugins ??= [];
      let entry = base.plugins.find(({ id }) => id === plugin.id);

      if (!entry) {
        entry = { id: plugin.id };
        base.plugins.push(entry);
      }

      if (plugin.settings) Object.assign(entry, plugin.settings);

      if (plugin.hosts?.[host]) Object.assign(entry, plugin.hosts[host]);
      entry.id = plugin.id;
    }
  }

  return base;
}

/** Rendered shell config, or null when there is nothing to apply. */
interface PreparedShellConfig {
  /** Live `shell.json` path. */
  readonly target: string;
  /** Config that {@link applyOmarchyShellConfig} would write. */
  readonly rendered: string;
  /** Current file contents, or null when the file is absent. */
  readonly existing: string | null;
  /** Host the render was built for. */
  readonly host: string;
}

/**
 * Render the per-host Quickshell `shell.json` without writing it.
 *
 * Skips when Omarchy is disabled, the host is unknown, Omarchy is not
 * installed, or no default shell config exists (pre-Omarchy 4).
 */
const prepareOmarchyShellConfig: Effect.Effect<
  PreparedShellConfig | null,
  never,
  Config | OutputLog | FileSystem.FileSystem
> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* Config;
  const log = yield* OutputLog;

  if (!config.omarchy.enabled) return null;

  const host = yield* resolvedOmarchyHost(config);

  if (!host) {
    yield* log.info(
      cliStyler().dim(
        "Skipping Omarchy shell config (OMARCHY_HOST and Hypr host link are unset)",
      ),
    );

    return null;
  }

  const omarchyDir = join(CONFIG_DIR, "omarchy");

  if (!(yield* pathExists(omarchyDir))) {
    yield* log.info(
      cliStyler().dim(
        `Skipping Omarchy shell config (${displayPath(omarchyDir)} not found)`,
      ),
    );

    return null;
  }

  const defaultPath = omarchyDefaultShellConfigPath();

  if (!(yield* pathExists(defaultPath))) {
    yield* log.info(
      cliStyler().dim(
        `Skipping Omarchy shell config (no default at ${displayPath(defaultPath)}; pre-Omarchy 4?)`,
      ),
    );

    return null;
  }

  const defaultText = yield* readTextOrNull(defaultPath);

  const parsed = ((): JsonValue | undefined => {
    try {
      if (defaultText === null) return undefined;

      return decodeJson(JSON.parse(defaultText));
    } catch {
      return undefined;
    }
  })();

  if (parsed === undefined) {
    yield* log.warn(
      `Skipping Omarchy shell config (could not read ${displayPath(defaultPath)})`,
    );

    return null;
  }

  if (!isShellConfig(parsed)) {
    yield* log.warn(
      `Skipping Omarchy shell config (unexpected default shape in ${displayPath(defaultPath)})`,
    );

    return null;
  }

  const managedPluginsPath = join(
    config.publicDotfiles,
    "omarchy-plugins.json",
  );

  const managedPluginsText = yield* readTextOrNull(managedPluginsPath);

  let managedPlugins = ((): ManagedPluginConfig | null => {
    try {
      if (managedPluginsText === null) return null;

      return parseManagedPlugins(decodeJson(JSON.parse(managedPluginsText)));
    } catch {
      return null;
    }
  })();

  if (managedPlugins === null) {
    yield* log.warn(
      `Skipping Omarchy shell config (invalid managed plugin registry at ${displayPath(managedPluginsPath)})`,
    );

    return null;
  }

  if (config.privateDotfiles) {
    const privateManagedPluginsPath = join(
      config.privateDotfiles,
      "omarchy-plugins.json",
    );

    if (yield* pathExists(privateManagedPluginsPath)) {
      const privateManagedPluginsText = yield* readTextOrNull(
        privateManagedPluginsPath,
      );

      const privateManagedPlugins = ((): ManagedPluginConfig | null => {
        try {
          if (privateManagedPluginsText === null) return null;

          return parseManagedPlugins(
            decodeJson(JSON.parse(privateManagedPluginsText)),
          );
        } catch {
          return null;
        }
      })();

      if (privateManagedPlugins === null) {
        yield* log.warn(
          `Skipping Omarchy shell config (invalid private managed plugin registry at ${displayPath(privateManagedPluginsPath)})`,
        );

        return null;
      }

      managedPlugins = mergeManagedPluginConfigs(
        managedPlugins,
        privateManagedPlugins,
      );
    }
  }

  const target = join(omarchyDir, "shell.json");

  const merged = mergeOmarchyShellConfig(parsed, host, managedPlugins);

  const rendered = `${JSON.stringify(merged, null, 2)}\n`;

  const existing = (yield* pathExists(target))
    ? yield* fs.readFileString(target).pipe(Effect.orDie)
    : null;

  return { target, rendered, existing, host } satisfies PreparedShellConfig;
}).pipe(Effect.withSpan("OmarchyShellConfig.prepare"));

/**
 * Whether applying the Omarchy shell config would rewrite `shell.json`.
 *
 * False when the step is skipped or the live file already matches.
 */
export const omarchyShellConfigNeedsApply = Effect.gen(function* () {
  const prepared = yield* prepareOmarchyShellConfig;

  return prepared !== null && prepared.existing !== prepared.rendered;
}).pipe(Effect.withSpan("OmarchyShellConfig.needsApply"));

/**
 * Generate and apply the per-host Quickshell `shell.json` by extending
 * Omarchy's shipped default with the personal modules. Reads the default from
 * `$OMARCHY_PATH/config/omarchy/shell.json`, inserts the custom widgets, and
 * writes the result. Idempotent: only writes when the rendered content
 * differs. Skips silently when Omarchy is disabled, the host is unknown,
 * Omarchy is not installed, or no default shell config exists (pre-Omarchy 4).
 *
 * @returns `true` when `shell.json` was rewritten (content changed), `false`
 *   when it was already up to date or the step was skipped. Callers use this to
 *   decide whether the running shell needs reloading.
 */
export const applyOmarchyShellConfig: Effect.Effect<
  boolean,
  never,
  Config | OutputLog | FileSystem.FileSystem
> = Effect.gen(function* () {
  const log = yield* OutputLog;
  const prepared = yield* prepareOmarchyShellConfig;

  if (prepared === null) return false;

  if (prepared.existing === prepared.rendered) {
    yield* log.info(
      cliStyler().dim(
        `Omarchy shell config up to date: ${displayPath(prepared.target)} (host: ${prepared.host})`,
      ),
    );

    return false;
  }

  yield* Effect.sync(() =>
    writeFileAtomic(prepared.target, prepared.rendered, { mode: 0o600 }),
  );
  yield* log.success(
    `Wrote Omarchy shell config: ${displayPath(prepared.target)} (host: ${prepared.host})`,
  );

  return true;
});

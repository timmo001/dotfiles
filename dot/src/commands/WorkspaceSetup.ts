import { Clock, Effect, FileSystem, Match, Option, Schema } from "effect";
import { dirname, join } from "path";
import { CONFIG_DIR, STATE_DIR, expandHomePath } from "../lib/paths.js";
import { ENV, envString } from "../lib/env.js";
import { decodeJson, type JsonValue } from "../lib/schema.js";
import { acquireWorkspaceMutationLock } from "../lib/workspaceMutationLock.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { isWorkTime } from "../lib/workTime.js";

const DEFAULT_TEMP_WORKSPACE = 99;

const LAUNCH_POLLS = 80;

const LOG_DIRECTORY = join(STATE_DIR, "workspace-setup", "runs");

const TAG_PREFIX = "wssetup-";

const TAGS = {
  slack: `${TAG_PREFIX}ws1-slack`,
  discord: `${TAG_PREFIX}ws1-discord`,
  browser: `${TAG_PREFIX}ws1-browser-main`,
  plannotator: `${TAG_PREFIX}ws1-plannotator`,
  workspace2Terminal: `${TAG_PREFIX}ws2-term`,
  upkeep: `${TAG_PREFIX}ws2-upkeep`,
  workspace2Cursor: `${TAG_PREFIX}ws2-cursor`,
  workBrowser: `${TAG_PREFIX}ws3-browser`,
} as const;

const MANAGED_TAGS = Object.values(TAGS);

/** Move dispatcher supported by workspace setup. */
export type WorkspaceMoveDispatcher =
  "movetoworkspace" | "movetoworkspacesilent";

/** Explicit workspace setup layout, bypassing work-time detection. */
export type WorkspaceSetupMode = "work" | "normal";

/** Raw workspace setup options supplied by the CLI. */
export interface WorkspaceSetupOptions {
  /** Delay startup by this many unscaled seconds. */
  readonly startupDelay: number;
  /** Explicit work or normal layout, skipping schedule detection. */
  readonly mode?: WorkspaceSetupMode;
}

/** Validated workspace setup configuration. */
export interface WorkspaceSetupConfig {
  /** Unscaled startup delay in seconds. */
  readonly startupDelay: number;
  /** Numeric temporary workspace used to rebuild split trees. */
  readonly temporaryWorkspace: number;
  /** Dispatcher name retained for compatibility and logging. */
  readonly moveDispatcher: WorkspaceMoveDispatcher;
  /** Whether moves follow the target workspace. */
  readonly follow: boolean;
  /** Optional explicit run log path. */
  readonly logFile?: string;
  /** Explicit work or normal layout, skipping schedule detection. */
  readonly mode?: WorkspaceSetupMode;
}

interface HyprlandClient {
  readonly address: string;
  readonly class: string;
  readonly initialClass: string;
  readonly title: string;
  readonly initialTitle: string;
  readonly workspace: { readonly id?: number };
  readonly tags: readonly string[];
  readonly focusHistoryID: number;
  readonly floating: boolean;
}

/** Client fields inspected when deciding whether setup must abort. */
export interface WorkspaceSetupLayoutClient {
  /** Window class. */
  readonly class: string;
  /** Class at map time. */
  readonly initialClass: string;
  /** Window title. */
  readonly title: string;
  /** Title at map time. */
  readonly initialTitle: string;
  /** Workspace containing the window; no id on a named one, such as agent. */
  readonly workspace: { readonly id?: number };
  /** Hyprland tags. */
  readonly tags: readonly string[];
  /** Whether the window is floating. */
  readonly floating: boolean;
}

/** Window that must be closed before workspace setup can continue. */
export interface WorkspaceSetupBlocker {
  /** Short name used in the close-first copy. */
  readonly name: string;
  /** Overlay, notification, and tagged-error copy. */
  readonly message: string;
}

interface WorkspaceSetupPreflight {
  readonly clients: readonly HyprlandClient[];
  readonly activeAddress: string;
}

interface Slot {
  readonly tag: string;
  /** jq-compatible regex, matching class, initialClass, title, or initialTitle. */
  readonly pattern: string;
  readonly command: string;
  readonly workspace: number;
  readonly skipOpenCode: boolean;
  /** jq-compatible regex of windows this slot must not claim. */
  readonly excludePattern?: string;
  /** Optional regex that class or initialClass must also match. */
  readonly classPattern?: string;
}

const PATTERN_SLACK = "^chrome-app\\.slack\\.com__client";

const PATTERN_DISCORD = "^chrome-discord\\.com__app";

const PATTERN_CHROMIUM = "^chromium$";

// The Inbox's web app window from dot plannotator inbox, by its title, which
// the Inbox prefixes with an unread count such as "(1) ".
const PATTERN_PLANNOTATOR = "Plannotator Inbox$";

// Upkeep's dashboard as a Chromium web app, whose class starts with `chrome-`
// and whose title is "Upkeep".
const PATTERN_UPKEEP = "^Upkeep$";
const PATTERN_CHROME_APP = "^chrome-";

const PATTERN_GHOSTTY = "^com\\.mitchellh\\.ghostty$";

const PATTERN_HERDR = "^herdr-app$";

const PATTERN_WORK_BROWSER = "^(work-browser|google-chrome)$";

/**
 * Work-time workspace names. Normal mode restores each one to its
 * `default_name` from the Hyprland workspace rules.
 */
const WORK_WORKSPACE_NAMES = [
  { id: "1", name: "Comms" },
  { id: "3", name: "Work Browser" },
] as const;

// Hyprland gives named workspaces, such as agent, no id
const WorkspaceSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.Finite),
});

const WorkspaceRulesSchema = Schema.Array(
  Schema.Struct({
    workspaceString: Schema.String,
    defaultName: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);

const ClientSchema = Schema.Struct({
  address: Schema.NonEmptyString,
  class: Schema.optional(Schema.String),
  initialClass: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  initialTitle: Schema.optional(Schema.String),
  workspace: WorkspaceSchema,
  tags: Schema.optional(Schema.Array(Schema.String)),
  focusHistoryID: Schema.optional(Schema.Finite),
  floating: Schema.optional(Schema.Boolean),
});

const ClientsSchema = Schema.Array(ClientSchema);

const ActiveWindowSchema = Schema.Struct({
  address: Schema.optional(Schema.String),
});

/** Domain error raised by the workspace setup command. */
export class WorkspaceSetupError extends Schema.TaggedError<WorkspaceSetupError>()(
  "WorkspaceSetupError",
  { message: Schema.String },
) {}

function fail(message: string): never {
  throw new WorkspaceSetupError({ message });
}

/** Overlay copy for a logged step, or `undefined` when the step is too detailed. */
function overlayProgress(message: string): string | undefined {
  if (
    message.startsWith("Preparing ") ||
    message.startsWith("Rebuilding ") ||
    message.startsWith("Applying ") ||
    message.startsWith("Switching ") ||
    message.startsWith("Using ") ||
    message.startsWith("Detected ") ||
    message.startsWith("Skipping ") ||
    message.startsWith("You must close ") ||
    message === "Workspace setup complete"
  ) {
    return message;
  }

  return undefined;
}

function positiveWorkspace(value: string | undefined, label: string): number {
  if (value === undefined || !/^\d+$/.test(value) || Number(value) <= 0) {
    return fail(`${label} must be a positive integer workspace id`);
  }

  return Number(value);
}

/** Resolve startup options and legacy environment defaults. */
export function resolveWorkspaceSetupConfig(
  options: WorkspaceSetupOptions,
  environment: Readonly<Record<string, string | undefined>> = process.env,
): WorkspaceSetupConfig {
  if (!Number.isFinite(options.startupDelay) || options.startupDelay < 0) {
    return fail("--sleep must be a non-negative number");
  }

  const temporaryWorkspace =
    environment.WORKSPACE_SETUP_TEMP_WS === undefined
      ? DEFAULT_TEMP_WORKSPACE
      : positiveWorkspace(
          environment.WORKSPACE_SETUP_TEMP_WS,
          "WORKSPACE_SETUP_TEMP_WS",
        );

  if ([1, 2, 3, 4].includes(temporaryWorkspace)) {
    return fail("Temporary workspace must not be workspace 1, 2, 3, or 4");
  }

  const moveDispatcher =
    environment.WORKSPACE_SETUP_MOVE_DISPATCHER ?? "movetoworkspace";

  if (
    moveDispatcher !== "movetoworkspace" &&
    moveDispatcher !== "movetoworkspacesilent"
  ) {
    return fail(
      "Move dispatcher must be movetoworkspace or movetoworkspacesilent",
    );
  }

  const configuredLog = environment.WORKSPACE_SETUP_LOG_FILE;

  return {
    startupDelay: options.startupDelay,
    temporaryWorkspace,
    moveDispatcher,
    follow: moveDispatcher === "movetoworkspace",
    logFile: configuredLog ? expandHomePath(configuredLog) : undefined,
    mode: options.mode,
  };
}

function parseJson(source: string, label: string): JsonValue {
  try {
    return decodeJson(JSON.parse(source));
  } catch (error) {
    return fail(
      `${label} returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function decodeClients(value: JsonValue): readonly HyprlandClient[] {
  try {
    return Schema.decodeUnknownSync(ClientsSchema)(value).map((client) => ({
      ...client,
      class: client.class ?? "",
      initialClass: client.initialClass ?? "",
      title: client.title ?? "",
      initialTitle: client.initialTitle ?? "",
      tags: client.tags ?? [],
      focusHistoryID: client.focusHistoryID ?? 999_999,
      floating: client.floating ?? false,
    }));
  } catch (error) {
    return fail(`Invalid Hyprland clients response: ${String(error)}`);
  }
}

function decodeWorkspaceRules(value: JsonValue) {
  try {
    return Schema.decodeUnknownSync(WorkspaceRulesSchema)(value);
  } catch (error) {
    return fail(`Invalid Hyprland workspace rules response: ${String(error)}`);
  }
}

function decodeActiveAddress(value: JsonValue): string {
  try {
    return Schema.decodeUnknownSync(ActiveWindowSchema)(value).address ?? "";
  } catch (error) {
    return fail(`Invalid Hyprland active window response: ${String(error)}`);
  }
}

/** Validate Hyprland preflight responses before the first workspace mutation. */
export function validateWorkspaceSetupPreflight(
  clientsJson: string,
  activeWindowJson: string,
  temporaryWorkspace: number,
): WorkspaceSetupPreflight {
  const clients = decodeClients(parseJson(clientsJson, "hyprctl clients"));

  const activeAddress = decodeActiveAddress(
    parseJson(activeWindowJson, "hyprctl activewindow"),
  );

  if (clients.some((client) => client.workspace.id === temporaryWorkspace)) {
    return fail(
      `Temporary workspace ${temporaryWorkspace} is already occupied`,
    );
  }

  return { clients, activeAddress };
}

function timestampedLogPath(now: number): string {
  const timestamp = new Date(now)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace("T", "-")
    .slice(0, 15);

  return join(LOG_DIRECTORY, `workspace-setup-${timestamp}.log`);
}

function fieldsMatch(
  client: Pick<
    WorkspaceSetupLayoutClient,
    "class" | "initialClass" | "title" | "initialTitle"
  >,
  pattern: string,
): boolean {
  return [
    client.class,
    client.initialClass,
    client.title,
    client.initialTitle,
  ].some((value) => new RegExp(pattern).test(value));
}

function classMatches(
  client: Pick<WorkspaceSetupLayoutClient, "class" | "initialClass">,
  pattern: string,
): boolean {
  return [client.class, client.initialClass].some((value) =>
    new RegExp(pattern).test(value),
  );
}

function isChromeApp(
  client: Pick<WorkspaceSetupLayoutClient, "class" | "initialClass">,
): boolean {
  return classMatches(client, PATTERN_CHROME_APP);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Chromium `--app` window class pattern for `url`: `chrome-<host>__<path>-`,
 * or `undefined` on loopback hosts where Plannotator Inbox shares
 * `chrome-localhost__-`.
 */
function upkeepAppClassPattern(url: string): string | undefined {
  const parsed = URL.parse(url);

  if (!parsed || !parsed.hostname || LOOPBACK_HOSTS.has(parsed.hostname)) {
    return undefined;
  }

  const pathSegment = parsed.pathname
    .replace(/^\/+|\/+$/g, "")
    .replaceAll("/", "_");

  return pathSegment === ""
    ? `^chrome-${escapeRegExp(parsed.hostname)}__-`
    : `^chrome-${escapeRegExp(parsed.hostname)}__${escapeRegExp(pathSegment)}_?-`;
}

function isUpkeepWindow(
  client: WorkspaceSetupLayoutClient,
  upkeepClassPattern?: string,
): boolean {
  if (!isChromeApp(client) || fieldsMatch(client, PATTERN_PLANNOTATOR)) {
    return false;
  }

  return (
    client.tags.includes(TAGS.upkeep) ||
    fieldsMatch(client, PATTERN_UPKEEP) ||
    (upkeepClassPattern !== undefined &&
      classMatches(client, upkeepClassPattern))
  );
}

function clientMatches(client: HyprlandClient, slot: Slot): boolean {
  return (
    fieldsMatch(client, slot.pattern) &&
    (slot.classPattern === undefined ||
      classMatches(client, slot.classPattern)) &&
    (!slot.skipOpenCode || !client.title.startsWith("OC |")) &&
    (slot.excludePattern === undefined ||
      !fieldsMatch(client, slot.excludePattern))
  );
}

const WORK_ONLY_PATTERNS = [
  PATTERN_SLACK,
  PATTERN_DISCORD,
  PATTERN_WORK_BROWSER,
] as const;

function closeFirst(name: string): WorkspaceSetupBlocker {
  return { name, message: `You must close ${name} first` };
}

function isWorkOnlyWindow(client: WorkspaceSetupLayoutClient) {
  return WORK_ONLY_PATTERNS.some((pattern) => fieldsMatch(client, pattern));
}

function humanizeClassName(className: string): string {
  const trimmed = className.trim();

  if (trimmed === "") return "window";

  const last = trimmed.includes(".")
    ? (trimmed.split(".").at(-1) ?? trimmed)
    : trimmed;

  return last
    .replace(/__+/g, " ")
    .replace(/[-_]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function applicationName(
  client: WorkspaceSetupLayoutClient,
  upkeepClassPattern?: string,
): string {
  if (fieldsMatch(client, PATTERN_SLACK)) return "Slack";

  if (fieldsMatch(client, PATTERN_DISCORD)) return "Discord";

  if (fieldsMatch(client, PATTERN_WORK_BROWSER)) return "the work browser";

  if (fieldsMatch(client, PATTERN_HERDR)) return "Herdr";

  if (fieldsMatch(client, PATTERN_GHOSTTY)) return "Ghostty";

  if (fieldsMatch(client, PATTERN_PLANNOTATOR)) return "Plannotator";

  if (isUpkeepWindow(client, upkeepClassPattern)) return "Upkeep";

  if (fieldsMatch(client, PATTERN_CHROMIUM)) return "Chromium";

  return humanizeClassName(client.class || client.initialClass);
}

function closeFirstName(
  client: WorkspaceSetupLayoutClient,
  upkeepClassPattern?: string,
): string {
  const app = applicationName(client, upkeepClassPattern);
  const title = client.title.trim();

  if (title === "" || title === app) return app;

  return `${title} - ${app}`;
}

function closeFirstWindow(
  client: WorkspaceSetupLayoutClient,
  upkeepClassPattern?: string,
): WorkspaceSetupBlocker {
  return closeFirst(closeFirstName(client, upkeepClassPattern));
}

function leftoverWorkspace1Window(
  clients: readonly WorkspaceSetupLayoutClient[],
  workLayout: boolean,
  upkeepClassPattern?: string,
): WorkspaceSetupLayoutClient | undefined {
  return clients.find(
    (client) =>
      client.workspace.id === 1 &&
      !client.floating &&
      !fieldsMatch(client, PATTERN_HERDR) &&
      !fieldsMatch(client, PATTERN_CHROMIUM) &&
      !fieldsMatch(client, PATTERN_PLANNOTATOR) &&
      !isUpkeepWindow(client, upkeepClassPattern) &&
      (!workLayout || !isWorkOnlyWindow(client)),
  );
}

/**
 * First window that must be closed before the requested layout can run.
 *
 * Work-only apps block the normal layout. Any other tiled window on
 * workspace 1 that no slot uses also blocks. Close-first copy is the window
 * title and application name.
 */
export function findWorkspaceSetupBlocker(
  clients: readonly WorkspaceSetupLayoutClient[],
  workLayout: boolean,
  upkeepUrl?: string,
): WorkspaceSetupBlocker | undefined {
  const upkeepClassPattern = upkeepUrl
    ? upkeepAppClassPattern(upkeepUrl)
    : undefined;

  if (!workLayout) {
    for (const pattern of WORK_ONLY_PATTERNS) {
      const workOnly = clients.find((client) => fieldsMatch(client, pattern));

      if (workOnly) return closeFirstWindow(workOnly, upkeepClassPattern);
    }
  }

  const leftover = leftoverWorkspace1Window(
    clients,
    workLayout,
    upkeepClassPattern,
  );

  if (leftover) return closeFirstWindow(leftover, upkeepClassPattern);

  return undefined;
}

const decodeShellLayout = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      bar: Schema.Struct({
        layout: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)),
      }),
    }),
  ),
);

const decodeUpkeepWidget = Schema.decodeUnknownOption(
  Schema.Struct({
    id: Schema.Literal("timmo.upkeep"),
    url: Schema.NonEmptyString,
  }),
);

/**
 * Upkeep's dashboard: under $UPKEEP_SERVER, or else under the address the
 * timmo.upkeep bar widget opens, since the Hyprland session doesn't carry the
 * shell's environment.
 */
const upkeepDashboardUrl = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  const server =
    envString(ENV.UPKEEP_SERVER) ??
    (yield* fs.readFileString(join(CONFIG_DIR, "omarchy", "shell.json")).pipe(
      Effect.flatMap(decodeShellLayout),
      Effect.map(
        (shell) =>
          Object.values(shell.bar.layout)
            .flat()
            .flatMap((entry) => Option.toArray(decodeUpkeepWidget(entry)))[0]
            ?.url,
      ),
      Effect.orElseSucceed(() => undefined),
    ));

  if (!server || !URL.canParse(server)) return undefined;

  return new URL("./", server.endsWith("/") ? server : `${server}/`).href;
}).pipe(Effect.withSpan("workspaceSetup.upkeepDashboardUrl"));

/** Run the native workspace setup workflow. */
export const workspaceSetup = Effect.fn("workspaceSetup")(function* (
  options: WorkspaceSetupOptions,
) {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const config = resolveWorkspaceSetupConfig(options);
  const startedAt = yield* Clock.currentTimeMillis;
  const logFile = config.logFile ?? timestampedLogPath(startedAt);
  yield* fs
    .makeDirectory(LOG_DIRECTORY, { recursive: true })
    .pipe(Effect.orDie);
  yield* fs
    .makeDirectory(dirname(logFile), { recursive: true })
    .pipe(Effect.orDie);
  yield* fs.writeFileString(logFile, "", { flag: "a" }).pipe(Effect.orDie);

  const appendLog = (line: string) =>
    fs.writeFileString(logFile, `${line}\n`, { flag: "a" }).pipe(Effect.orDie);

  const showOverlay = (message: string) =>
    executor.run("popup-loading", ["show", message]).pipe(Effect.ignore);

  const hideOverlay = () =>
    executor.run("popup-loading", ["hide"]).pipe(Effect.ignore);

  const notify = (title: string, message: string) =>
    executor
      .run("omarchy", ["notification", "send", "-g", "󱂬", title, message])
      .pipe(Effect.ignore);

  const logStep = (message: string) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const timestamp = new Date(now).toLocaleString("sv-SE");
      const line = `[workspace-setup ${timestamp}] ${message}`;
      console.log(line);
      yield* appendLog(line);
      const overlay = overlayProgress(message);

      if (overlay !== undefined) yield* showOverlay(overlay);
    });

  const sleep = (seconds: number) => Effect.sleep(`${seconds * 1.8} seconds`);

  const dispatch = (command: string) =>
    executor.run("hyprctl", ["dispatch", command]).pipe(Effect.ignore);

  let startFocusAddress = "";

  const readClients = Effect.fn("workspaceSetup.readClients")(function* () {
    return decodeClients(
      parseJson(
        yield* executor.run("hyprctl", ["-j", "clients"]),
        "hyprctl clients",
      ),
    );
  });

  const quote = (value: string) => JSON.stringify(value);

  const move = Effect.fn("workspaceSetup.move")(function* (
    workspace: number,
    address: string,
  ) {
    yield* logStep(
      `Moving window ${address} to workspace ${workspace} via ${config.moveDispatcher}`,
    );
    yield* dispatch(
      `hl.dsp.window.move({ workspace = ${quote(String(workspace))}, window = ${quote(`address:${address}`)}, follow = ${config.follow} })`,
    );
  });

  const renameWorkspaces = Effect.fn("workspaceSetup.renameWorkspaces")(
    function* (workTime: boolean) {
      const rules = decodeWorkspaceRules(
        parseJson(
          yield* executor.run("hyprctl", ["-j", "workspacerules"]),
          "hyprctl workspacerules",
        ),
      );

      for (const { id, name: workName } of WORK_WORKSPACE_NAMES) {
        const name = workTime
          ? workName
          : rules.find((rule) => rule.workspaceString === id)?.defaultName;

        if (!name) continue;
        yield* logStep(`Naming workspace ${id} '${name}'`);
        yield* dispatch(
          `hl.dsp.workspace.rename({ workspace = ${quote(id)}, name = ${quote(name)} })`,
        );
      }
    },
  );

  const focus = Effect.fn("workspaceSetup.focus")(function* (address: string) {
    if (!address) return false;
    yield* logStep(`Focusing window ${address}`);
    yield* dispatch(
      `hl.dsp.focus({ window = ${quote(`address:${address}`)} })`,
    );

    return true;
  });

  const addressByTag = Effect.fn("workspaceSetup.addressByTag")(function* (
    tag: string,
  ) {
    return (yield* readClients()).find((client) => client.tags.includes(tag))
      ?.address;
  });

  const clearTag = Effect.fn("workspaceSetup.clearTag")(function* (
    tag: string,
  ) {
    yield* logStep(`Clearing tag '${tag}' from all windows`);

    for (const client of yield* readClients()) {
      if (client.tags.includes(tag)) {
        yield* dispatch(
          `hl.dsp.window.tag({ tag = ${quote(`-${tag}`)}, window = ${quote(`address:${client.address}`)} })`,
        );
      }
    }
  });

  const tagAddress = Effect.fn("workspaceSetup.tagAddress")(function* (
    address: string,
    tag: string,
  ) {
    yield* logStep(`Tagging window ${address} as '${tag}'`);

    for (const managed of MANAGED_TAGS) {
      yield* dispatch(
        `hl.dsp.window.tag({ tag = ${quote(`-${managed}`)}, window = ${quote(`address:${address}`)} })`,
      );
    }

    yield* clearTag(tag);
    yield* dispatch(
      `hl.dsp.window.tag({ tag = ${quote(`+${tag}`)}, window = ${quote(`address:${address}`)} })`,
    );
  });

  const used = new Set<string>();

  const ensureSlot = Effect.fn("workspaceSetup.ensureSlot")(function* (
    slot: Slot,
    preferredAddress = "",
  ) {
    yield* logStep(
      `Ensuring slot '${slot.tag}' on workspace ${slot.workspace}`,
    );
    let clients = yield* readClients();

    let address = clients.find(
      (client) =>
        client.tags.includes(slot.tag) &&
        !used.has(client.address) &&
        (slot.tag === TAGS.upkeep
          ? isChromeApp(client) && !fieldsMatch(client, PATTERN_PLANNOTATOR)
          : clientMatches(client, slot)),
    )?.address;

    if (
      !address &&
      preferredAddress &&
      !used.has(preferredAddress) &&
      (yield* readClients()).some(
        (client) =>
          client.address === preferredAddress && clientMatches(client, slot),
      )
    ) {
      yield* logStep(
        `Using preferred window ${preferredAddress} for slot '${slot.tag}'`,
      );
      address = preferredAddress;
    }

    const candidates = (current: readonly HyprlandClient[]) =>
      current
        .filter(
          (client) =>
            client.address !== startFocusAddress &&
            !used.has(client.address) &&
            clientMatches(client, slot),
        )
        .sort(
          (left, right) =>
            Number(left.workspace.id !== slot.workspace) -
              Number(right.workspace.id !== slot.workspace) ||
            Number(left.tags.some((tag) => tag.startsWith(TAG_PREFIX))) -
              Number(right.tags.some((tag) => tag.startsWith(TAG_PREFIX))) ||
            left.focusHistoryID - right.focusHistoryID,
        );

    if (!address) {
      yield* logStep(
        `No existing slot for '${slot.tag}', looking for candidate windows`,
      );
      clients = yield* readClients();
      address = candidates(clients)[0]?.address;
    }

    if (!address) {
      yield* logStep(
        `No reusable candidate for '${slot.tag}', launching command`,
      );

      const before = new Set(
        (yield* readClients())
          .filter((client) => clientMatches(client, slot))
          .map((c) => c.address),
      );

      yield* dispatch(`hl.dsp.exec_cmd(${quote(slot.command)})`);

      for (let attempt = 0; attempt < LAUNCH_POLLS; attempt += 1) {
        clients = yield* readClients();
        address = clients.find(
          (client) =>
            client.address !== startFocusAddress &&
            clientMatches(client, slot) &&
            !before.has(client.address) &&
            !used.has(client.address),
        )?.address;

        if (address) break;
        yield* sleep(0.1);
      }
    }

    if (!address) {
      yield* logStep(`Fallback candidate lookup for '${slot.tag}'`);
      address = candidates(yield* readClients())[0]?.address;
    }

    if (!address) {
      yield* logStep(`Failed to resolve address for slot '${slot.tag}'`);

      return undefined;
    }

    yield* move(slot.workspace, address);
    yield* tagAddress(address, slot.tag);
    used.add(address);
    yield* logStep(`Slot '${slot.tag}' now bound to ${address}`);

    return address;
  });

  const resize = Effect.fn("workspaceSetup.resize")(function* (
    tag: string,
    width: number,
    height: number,
  ) {
    const address = yield* addressByTag(tag);

    if (!address) return;
    yield* logStep(`Resizing tag '${tag}' (${address}) to ${width}x${height}`);
    yield* dispatch(
      `hl.dsp.window.resize({ x = ${width}, y = ${height}, window = ${quote(`address:${address}`)} })`,
    );
  });

  const preselect = (direction: "d" | "r") =>
    dispatch(`hl.dsp.layout(${quote(`preselect ${direction}`)})`);

  const startPitchforkDaemon = Effect.fn("workspaceSetup.startPitchforkDaemon")(
    function* (id: string) {
      if (Bun.which("pitchfork") === null) {
        yield* logStep(`Skipping pitchfork ${id} (pitchfork not found)`);

        return;
      }

      yield* logStep(`Starting pitchfork ${id}`);
      const exit = yield* executor.exitCode("pitchfork", ["start", id]);

      if (exit !== 0) {
        yield* logStep(`pitchfork start ${id} exited with ${exit}`);
      }
    },
  );

  const slot = (
    tag: string,
    pattern: string,
    command: string,
    workspace: number,
    skipOpenCode: boolean,
    excludePattern?: string,
    classPattern?: string,
  ): Slot => ({
    tag,
    pattern,
    command,
    workspace,
    skipOpenCode,
    excludePattern,
    classPattern,
  });

  if (config.startupDelay > 0) {
    const line = `[workspace-setup] Sleeping ${config.startupDelay}s before startup`;
    console.log(line);
    yield* appendLog(line);
    yield* Effect.sleep(`${config.startupDelay} seconds`);
  }

  const run = Effect.gen(function* () {
    for (const dependency of ["hyprctl", "uwsm", "chromium", "herdr-app"]) {
      if (Bun.which(dependency) === null)
        return fail(`${dependency} is not available`);
    }

    const clientsJson = yield* executor.run("hyprctl", ["-j", "clients"]);

    const activeWindowJson = yield* executor.run("hyprctl", [
      "-j",
      "activewindow",
    ]);

    const { clients, activeAddress } = validateWorkspaceSetupPreflight(
      clientsJson,
      activeWindowJson,
      config.temporaryWorkspace,
    );

    startFocusAddress = activeAddress;
    yield* showOverlay("Setting up workspace...");

    const startupBrowser = clients.some(
      (client) =>
        client.address === activeAddress &&
        (client.class === "chromium" || client.initialClass === "chromium"),
    )
      ? activeAddress
      : "";

    const workTime = yield* Match.value(config.mode).pipe(
      Match.when("work", () => Effect.succeed(true)),
      Match.when("normal", () => Effect.succeed(false)),
      Match.orElse(() => isWorkTime(logStep)),
    );

    if (workTime && Bun.which("google-chrome-stable") === null) {
      return fail("google-chrome-stable is not available");
    }

    yield* logStep(
      `Starting workspace setup (move-dispatcher=${config.moveDispatcher}, log-file=${logFile})`,
    );

    if (startupBrowser) {
      yield* logStep(
        `Startup browser detected at ${startupBrowser}; preferring it for center browser slot`,
      );
    } else if (activeAddress) {
      yield* logStep(
        `Focused startup window ${activeAddress} is not chromium; center browser slot will use normal candidate selection`,
      );
    } else {
      yield* logStep(
        "No focused startup window detected; center browser slot will use normal candidate selection",
      );
    }

    yield* logStep(
      config.mode === undefined
        ? `Detected ${workTime ? "work-time" : "non-work-time"} mode`
        : `Using ${config.mode} mode`,
    );
    const upkeepUrl = yield* upkeepDashboardUrl;

    const upkeepClassPattern = upkeepUrl
      ? upkeepAppClassPattern(upkeepUrl)
      : undefined;

    const blocker = findWorkspaceSetupBlocker(clients, workTime, upkeepUrl);

    if (blocker) {
      yield* logStep(blocker.message);
      yield* notify("Workspace setup", blocker.message);

      return fail(blocker.message);
    }

    const personalBrowser = slot(
      TAGS.browser,
      PATTERN_CHROMIUM,
      'uwsm app -- chromium --new-window --ozone-platform=wayland --profile-directory="Default" --force-device-scale-factor=0.8',
      1,
      false,
    );

    if (!upkeepUrl)
      yield* logStep(
        "Skipping Upkeep (no $UPKEEP_SERVER or timmo.upkeep url setting)",
      );

    const upkeep = upkeepUrl
      ? slot(
          TAGS.upkeep,
          upkeepClassPattern
            ? `${upkeepClassPattern}|${PATTERN_UPKEEP}`
            : PATTERN_UPKEEP,
          `uwsm app -- chromium --new-window --ozone-platform=wayland --profile-directory="Default" --force-device-scale-factor=0.8 --app=${upkeepUrl}`,
          2,
          false,
          PATTERN_PLANNOTATOR,
          PATTERN_CHROME_APP,
        )
      : undefined;

    const herdr = slot(
      TAGS.workspace2Terminal,
      PATTERN_HERDR,
      "uwsm app -- herdr-app",
      2,
      false,
    );

    // Herdr on the left half of workspace 2 and Upkeep on the right half.
    const prepareWorkspace2 = Effect.fn("workspaceSetup.prepareWorkspace2")(
      function* () {
        yield* clearTag(TAGS.workspace2Cursor);
        yield* ensureSlot(herdr);

        if (!upkeep) return;
        yield* ensureSlot(upkeep);
        const terminal = yield* addressByTag(TAGS.workspace2Terminal);
        const upkeepWindow = yield* addressByTag(TAGS.upkeep);

        if (!terminal || !upkeepWindow) {
          yield* logStep(
            "Skipping workspace 2 tree rebuild (missing one or more windows)",
          );

          return;
        }

        yield* logStep("Rebuilding workspace 2 tree");
        yield* move(config.temporaryWorkspace, upkeepWindow);
        yield* sleep(0.2);
        yield* focus(terminal);
        yield* preselect("r");
        yield* sleep(0.1);
        yield* move(2, upkeepWindow);
        yield* sleep(0.2);
        yield* logStep("Applying workspace 2 layout sizes");
        // Half of the 2400-wide main monitor, leaving Upkeep the other half.
        // Resizing Upkeep itself moves the wrong edge.
        yield* resize(TAGS.workspace2Terminal, 1200, 1326);
      },
    );

    // Chrome takes its window class from whichever launch starts it, so every
    // work Chrome launch passes --class, including app windows.
    const workChrome =
      "uwsm app -- google-chrome-stable --new-window --ozone-platform=wayland --force-device-scale-factor=0.8 --profile-directory=Profile\\ 1 --user-data-dir=$HOME/.config/google-chrome-work --class=work-browser";

    const plannotator = slot(
      TAGS.plannotator,
      PATTERN_PLANNOTATOR,
      "dot plannotator inbox",
      1,
      false,
    );

    // Before the Inbox window, so it finds pitchfork's Inbox running rather
    // than starting one of its own.
    yield* startPitchforkDaemon("plannotator/server");

    if (workTime) {
      yield* logStep("Preparing workspace 1 work apps");

      const slackAddress = yield* ensureSlot(
        slot(
          TAGS.slack,
          PATTERN_SLACK,
          `${workChrome} --app=https://app.slack.com/client`,
          1,
          false,
        ),
      );

      const browserAddress = yield* ensureSlot(personalBrowser, startupBrowser);

      if (browserAddress) {
        yield* focus(browserAddress);
        yield* preselect("d");
        yield* sleep(0.2);
      }

      yield* ensureSlot(plannotator);

      if (slackAddress) {
        yield* focus(slackAddress);
        yield* preselect("r");
        yield* sleep(0.2);
      }

      yield* ensureSlot(
        slot(
          TAGS.discord,
          PATTERN_DISCORD,
          `${workChrome} --app=https://discord.com/app`,
          1,
          false,
        ),
      );

      const slack = yield* addressByTag(TAGS.slack);
      const discord = yield* addressByTag(TAGS.discord);
      const browser = yield* addressByTag(TAGS.browser);
      const review = yield* addressByTag(TAGS.plannotator);

      if (slack && discord && browser && review) {
        yield* logStep("Rebuilding workspace 1 work tree");

        for (const address of [slack, discord, browser, review]) {
          yield* move(config.temporaryWorkspace, address);
        }

        yield* sleep(0.2);
        yield* move(1, slack);
        yield* focus(slack);
        yield* preselect("d");
        yield* sleep(0.1);
        yield* move(1, browser);
        yield* focus(browser);
        yield* preselect("d");
        yield* sleep(0.1);
        yield* move(1, review);
        yield* focus(slack);
        yield* preselect("r");
        yield* sleep(0.1);
        yield* move(1, discord);
        yield* sleep(0.2);
      } else {
        yield* logStep(
          "Skipping workspace 1 work tree rebuild (missing one or more windows)",
        );
      }

      yield* logStep("Applying workspace 1 work layout sizes");
      yield* resize(TAGS.slack, 671, 660);
      yield* resize(TAGS.discord, 671, 660);
      yield* resize(TAGS.browser, 1348, 850);
      yield* resize(TAGS.plannotator, 1348, 850);

      if (activeAddress) yield* focus(activeAddress);

      yield* logStep("Preparing workspace 2 and 3 work apps");
      yield* prepareWorkspace2();
      yield* ensureSlot(
        slot(TAGS.workBrowser, PATTERN_WORK_BROWSER, workChrome, 3, false),
      );
    } else {
      yield* logStep("Preparing workspace 1 non-work apps");
      yield* clearTag(TAGS.slack);
      yield* clearTag(TAGS.discord);
      yield* ensureSlot(personalBrowser, startupBrowser);
      yield* ensureSlot(plannotator);

      const browser = yield* addressByTag(TAGS.browser);
      const review = yield* addressByTag(TAGS.plannotator);

      if (browser && review) {
        yield* logStep("Rebuilding workspace 1 non-work tree");

        for (const address of [browser, review]) {
          yield* move(config.temporaryWorkspace, address);
        }

        yield* sleep(0.2);
        yield* move(1, browser);
        yield* focus(browser);
        yield* preselect("d");
        yield* sleep(0.1);
        yield* move(1, review);
        yield* sleep(0.2);
      } else {
        yield* logStep(
          "Skipping workspace 1 non-work tree rebuild (missing one or more windows)",
        );
      }

      yield* logStep("Applying workspace 1 non-work layout sizes");
      yield* resize(TAGS.plannotator, 1348, 850);

      if (activeAddress) yield* focus(activeAddress);

      yield* logStep("Preparing workspace 2 non-work apps");
      yield* prepareWorkspace2();
    }

    yield* renameWorkspaces(workTime);

    yield* logStep("Switching to workspace 2");
    yield* dispatch('hl.dsp.focus({ workspace = "2" })');
    yield* logStep("Workspace setup complete");
    yield* logStep("Cleaning up logs older than 7 days");
    const now = yield* Clock.currentTimeMillis;
    const cutoff = now - 7 * 24 * 60 * 60 * 1000;

    const entries = yield* fs.readDirectory(LOG_DIRECTORY).pipe(Effect.orDie);

    for (const name of entries) {
      if (!/^workspace-setup-.*\.log$/.test(name)) continue;

      const entry = join(LOG_DIRECTORY, name);
      const info = yield* fs.stat(entry).pipe(Effect.orDie);
      const modified = Option.getOrElse(info.mtime, () => new Date(0));

      if (info.type === "File" && modified.getTime() < cutoff) {
        yield* fs.remove(entry, { force: true }).pipe(Effect.orDie);
      }
    }
  });

  yield* acquireWorkspaceMutationLock(
    (message) => new WorkspaceSetupError({ message }),
  ).pipe(
    Effect.andThen(run.pipe(Effect.ensuring(hideOverlay()))),
    Effect.scoped,
  );
});

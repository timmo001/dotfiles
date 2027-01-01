import { Clock, Effect, FileSystem, Option, Schema } from "effect";
import { dirname, join } from "path";
import { CONFIG_DIR, STATE_DIR, expandHomePath } from "../lib/paths.js";
import { ENV, envString } from "../lib/env.js";
import { acquireWorkspaceMutationLock } from "../lib/workspaceMutationLock.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { isWorkTime } from "../lib/workTime.js";
import {
  machineFor,
  NAMED_WINDOWS,
  TAG_PREFIX,
  TAGS,
  type LayoutWindow,
  type Mode,
  type Split,
  type WindowMatch,
  type Workspace,
  type WorkspaceSetupMode,
} from "./WorkspaceSetupMachines.js";

const DEFAULT_TEMP_WORKSPACE = 99;

const LAUNCH_POLLS = 80;

const LOG_DIRECTORY = join(STATE_DIR, "workspace-setup", "runs");

const MANAGED_TAGS = Object.values(TAGS);

/** Move dispatcher supported by workspace setup. */
export type WorkspaceMoveDispatcher =
  "movetoworkspace" | "movetoworkspacesilent";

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
  /** No id on a named one, such as agent. */
  readonly workspace: { readonly id?: number };
  readonly tags: readonly string[];
  readonly focusHistoryID: number;
  readonly floating: boolean;
  readonly at: readonly [number, number];
  readonly size: readonly [number, number];
  readonly monitor: number;
}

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

const Pair = Schema.Tuple([Schema.Finite, Schema.Finite]);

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
  at: Schema.optional(Pair),
  size: Schema.optional(Pair),
  monitor: Schema.optional(Schema.Finite),
});

const ActiveWindowSchema = Schema.Struct({
  address: Schema.optional(Schema.String),
});

const MonitorSchema = Schema.Struct({
  id: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  scale: Schema.Finite,
  transform: Schema.Finite,
});

type Monitor = Schema.Schema.Type<typeof MonitorSchema>;

const decodeClients = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(ClientSchema)),
);

const decodeActiveWindow = Schema.decodeUnknownEffect(
  Schema.fromJsonString(ActiveWindowSchema),
);

const decodeWorkspaceRules = Schema.decodeUnknownEffect(
  Schema.fromJsonString(WorkspaceRulesSchema),
);

const decodeMonitors = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(MonitorSchema)),
);

/** Domain error raised by the workspace setup command. */
export class WorkspaceSetupError extends Schema.TaggedError<WorkspaceSetupError>()(
  "WorkspaceSetupError",
  { message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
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

function timestampedLogPath(now: number): string {
  const timestamp = new Date(now)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace("T", "-")
    .slice(0, 15);

  return join(LOG_DIRECTORY, `workspace-setup-${timestamp}.log`);
}

function fieldsMatch(client: HyprlandClient, pattern: string): boolean {
  return [
    client.class,
    client.initialClass,
    client.title,
    client.initialTitle,
  ].some((value) => new RegExp(pattern).test(value));
}

function classMatches(client: HyprlandClient, pattern: string): boolean {
  return [client.class, client.initialClass].some((value) =>
    new RegExp(pattern).test(value),
  );
}

function matches(client: HyprlandClient, match: WindowMatch): boolean {
  return (
    (match.any === undefined || fieldsMatch(client, match.any)) &&
    (match.class === undefined || classMatches(client, match.class)) &&
    (match.not === undefined || !fieldsMatch(client, match.not))
  );
}

/** Whether the client is this window, by its match or by carrying its tag. */
function isWindow(client: HyprlandClient, window: LayoutWindow): boolean {
  return (
    matches(client, window.match) ||
    (window.tagged !== undefined &&
      client.tags.includes(window.tag) &&
      matches(client, window.tagged))
  );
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

/** The window with Upkeep's dashboard filled in, if it takes it. */
function withDashboard(
  window: LayoutWindow,
  url: string | undefined,
): LayoutWindow {
  if (!window.dashboard || !url) return window;
  const classPattern = upkeepAppClassPattern(url);

  return {
    ...window,
    match: classPattern
      ? { ...window.match, any: `${classPattern}|${window.match.any}` }
      : window.match,
    command: `${window.command} --app=${url}`,
  };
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

/** Close-first copy: the window's title and application name. */
function closeFirstMessage(
  client: HyprlandClient,
  upkeepUrl: string | undefined,
): string {
  const app =
    NAMED_WINDOWS.find((window) =>
      isWindow(client, withDashboard(window, upkeepUrl)),
    )?.name ?? humanizeClassName(client.class || client.initialClass);

  const title = client.title.trim();

  return `You must close ${title === "" || title === app ? app : `${title} - ${app}`} first`;
}

/** First window that must be closed before the mode's layouts can run. */
function findBlocker(
  mode: Mode,
  clients: readonly HyprlandClient[],
  upkeepUrl: string | undefined,
): HyprlandClient | undefined {
  return [
    ...(mode.closeFirst ?? []).map((window) =>
      clients.find((client) => isWindow(client, window)),
    ),
    ...mode.workspaces.map(
      ({ id, allows }) =>
        allows &&
        clients.find(
          (client) =>
            client.workspace.id === id &&
            !client.floating &&
            !allows.some((window) =>
              isWindow(client, withDashboard(window, upkeepUrl)),
            ),
        ),
    ),
  ].find((client) => client !== undefined);
}

/** Tiled windows on the workspace that the layout doesn't list. */
function unlisted(
  clients: readonly HyprlandClient[],
  workspace: number,
  listed: ReadonlyMap<LayoutWindow, string>,
) {
  const addresses = new Set(listed.values());

  return clients.filter(
    (client) =>
      client.workspace.id === workspace &&
      !client.floating &&
      !addresses.has(client.address),
  );
}

/**
 * Whether the windows already tile on the workspace as split, with nothing
 * between the two sides of a split.
 */
function isInPlace(
  clients: readonly HyprlandClient[],
  workspace: number,
  splits: readonly Split[],
  addresses: ReadonlyMap<LayoutWindow, string>,
): boolean {
  const client = (window: LayoutWindow) =>
    clients.find((other) => other.address === addresses.get(window));

  const others = unlisted(clients, workspace, addresses);

  return (
    [...addresses.keys()].every((window) => {
      const found = client(window);

      return found?.workspace.id === workspace && !found.floating;
    }) &&
    splits.every(({ window, side, of }) => {
      const axis = side === "right" ? 0 : 1;
      const first = client(of);
      const second = client(window);

      return (
        first !== undefined &&
        second !== undefined &&
        first.at[axis] + first.size[axis] <= second.at[axis] &&
        !others.some(
          (other) =>
            other.at[axis] > first.at[axis] && other.at[axis] < second.at[axis],
        )
      );
    })
  );
}

/** What to resize a window to for its share, or nothing if it's about that. */
function shareSize(
  client: HyprlandClient,
  share: number,
  clients: readonly HyprlandClient[],
  windows: readonly LayoutWindow[],
  monitors: readonly Monitor[],
) {
  const monitor = monitors.find((other) => other.id === client.monitor);

  if (!monitor) return undefined;

  const tiled = clients.filter(
    (other) => other.workspace.id === client.workspace.id && !other.floating,
  );

  const listed = tiled.filter((other) =>
    windows.some((window) => other.tags.includes(window.tag)),
  );

  // Beside another window they can't each have their share of the monitor, so
  // they split the width they hold between them. An odd transform is a quarter
  // turn, which swaps the monitor's sides.
  const across =
    tiled.length > listed.length
      ? listed.reduce((sum, other) => sum + other.size[0], 0)
      : (monitor.transform % 2 === 1 ? monitor.height : monitor.width) /
        monitor.scale;

  const width = Math.floor(across * share);

  // Gaps and borders leave a window a little off its share.
  return Math.abs(client.size[0] - width) <= 2
    ? undefined
    : { width, height: client.size[1] };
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

/** The modes this machine has, for `--list-modes`. */
export function workspaceSetupModes(): readonly WorkspaceSetupMode[] {
  return machineFor(envString(ENV.OMARCHY_HOST)).modes.map((mode) => mode.id);
}

/** Run the native workspace setup workflow. */
export const workspaceSetup = Effect.fn("workspaceSetup")(function* (
  options: WorkspaceSetupOptions,
) {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const config = resolveWorkspaceSetupConfig(options);
  const machine = machineFor(envString(ENV.OMARCHY_HOST));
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

  const query = <A>(
    name: string,
    decode: (reply: string) => Effect.Effect<A, Schema.SchemaError>,
  ) =>
    executor.run("hyprctl", ["-j", name]).pipe(
      Effect.mapError(
        (error) =>
          new WorkspaceSetupError({
            message: `hyprctl ${name} failed: ${error.stderr.trim()}`,
          }),
      ),
      Effect.flatMap((reply) =>
        decode(reply).pipe(
          Effect.mapError(
            (cause) =>
              new WorkspaceSetupError({
                message: `hyprctl ${name} returned an unexpected reply`,
                cause,
              }),
          ),
        ),
      ),
    );

  let startFocusAddress = "";

  const readClients = Effect.fn("workspaceSetup.readClients")(function* () {
    return (yield* query("clients", decodeClients)).map(
      (client): HyprlandClient => ({
        ...client,
        class: client.class ?? "",
        initialClass: client.initialClass ?? "",
        title: client.title ?? "",
        initialTitle: client.initialTitle ?? "",
        tags: client.tags ?? [],
        focusHistoryID: client.focusHistoryID ?? 999_999,
        floating: client.floating ?? false,
        at: client.at ?? [0, 0],
        size: client.size ?? [0, 0],
        monitor: client.monitor ?? 0,
      }),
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
    function* (mode: Mode) {
      // Every workspace any mode names, so the other modes restore it.
      const named = new Set(
        machine.modes
          .flatMap((other): readonly Workspace[] => other.workspaces)
          .flatMap((workspace) => (workspace.name ? [workspace.id] : [])),
      );

      if (named.size === 0) return;
      const rules = yield* query("workspacerules", decodeWorkspaceRules);

      for (const id of named) {
        const name =
          mode.workspaces.find((workspace) => workspace.id === id)?.name ??
          rules.find((rule) => rule.workspaceString === String(id))
            ?.defaultName;

        if (!name) continue;
        yield* logStep(`Naming workspace ${id} '${name}'`);
        yield* dispatch(
          `hl.dsp.workspace.rename({ workspace = ${quote(String(id))}, name = ${quote(name)} })`,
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
  const launched = new Set<string>();

  const ensureWindow = Effect.fn("workspaceSetup.ensureWindow")(function* (
    window: LayoutWindow,
    workspace: number,
    preferredAddress: string,
  ) {
    yield* logStep(`Ensuring slot '${window.tag}' on workspace ${workspace}`);
    let clients = yield* readClients();

    let address = clients.find(
      (client) =>
        client.tags.includes(window.tag) &&
        !used.has(client.address) &&
        matches(client, window.tagged ?? window.match),
    )?.address;

    if (
      !address &&
      preferredAddress &&
      !used.has(preferredAddress) &&
      (yield* readClients()).some(
        (client) =>
          client.address === preferredAddress && matches(client, window.match),
      )
    ) {
      yield* logStep(
        `Using preferred window ${preferredAddress} for slot '${window.tag}'`,
      );
      address = preferredAddress;
    }

    const candidates = (current: readonly HyprlandClient[]) =>
      current
        .filter(
          (client) =>
            client.address !== startFocusAddress &&
            !used.has(client.address) &&
            matches(client, window.match),
        )
        .sort(
          (left, right) =>
            Number(left.workspace.id !== workspace) -
              Number(right.workspace.id !== workspace) ||
            Number(left.tags.some((tag) => tag.startsWith(TAG_PREFIX))) -
              Number(right.tags.some((tag) => tag.startsWith(TAG_PREFIX))) ||
            left.focusHistoryID - right.focusHistoryID,
        );

    if (!address) {
      yield* logStep(
        `No existing slot for '${window.tag}', looking for candidate windows`,
      );
      clients = yield* readClients();
      address = candidates(clients)[0]?.address;
    }

    if (!address) {
      yield* logStep(
        `No reusable candidate for '${window.tag}', launching command`,
      );

      const before = new Set(
        (yield* readClients())
          .filter((client) => matches(client, window.match))
          .map((c) => c.address),
      );

      launched.add(window.tag);
      yield* dispatch(`hl.dsp.exec_cmd(${quote(window.command)})`);

      for (let attempt = 0; attempt < LAUNCH_POLLS; attempt += 1) {
        clients = yield* readClients();
        address = clients.find(
          (client) =>
            client.address !== startFocusAddress &&
            matches(client, window.match) &&
            !before.has(client.address) &&
            !used.has(client.address),
        )?.address;

        if (address) break;
        yield* sleep(0.1);
      }
    }

    if (!address) {
      yield* logStep(`Fallback candidate lookup for '${window.tag}'`);
      address = candidates(yield* readClients())[0]?.address;
    }

    if (!address) {
      yield* logStep(`Failed to resolve address for slot '${window.tag}'`);

      if (machine.onlyFixes) {
        yield* notify("Workspace setup", `${window.name} did not open`);
      }

      return undefined;
    }

    const current = machine.onlyFixes
      ? (yield* readClients()).find((client) => client.address === address)
      : undefined;

    if (current?.workspace.id !== workspace) yield* move(workspace, address);

    if (!current?.tags.includes(window.tag)) {
      yield* tagAddress(address, window.tag);
    }

    used.add(address);
    yield* logStep(`Slot '${window.tag}' now bound to ${address}`);

    return address;
  });

  const applySizes = Effect.fn("workspaceSetup.applySizes")(function* (
    sizes: NonNullable<Workspace["sizes"]>,
    windows: readonly LayoutWindow[],
  ) {
    const monitors = sizes.some(([, size]) => "share" in size)
      ? yield* query("monitors", decodeMonitors)
      : [];

    for (const [window, size] of sizes) {
      const clients = yield* readClients();
      const client = clients.find((other) => other.tags.includes(window.tag));

      if (!client) continue;

      const target =
        "share" in size
          ? shareSize(client, size.share, clients, windows, monitors)
          : size;

      if (!target) continue;
      yield* logStep(
        `Resizing tag '${window.tag}' (${client.address}) to ${target.width}x${target.height}`,
      );
      yield* dispatch(
        `hl.dsp.window.resize({ x = ${target.width}, y = ${target.height}, window = ${quote(`address:${client.address}`)} })`,
      );
    }
  });

  const preselect = (side: Split["side"]) =>
    dispatch(
      `hl.dsp.layout(${quote(`preselect ${side === "right" ? "r" : "d"}`)})`,
    );

  // Lift the windows to the temporary workspace and split them again.
  const rebuild = Effect.fn("workspaceSetup.rebuild")(function* (
    workspace: Workspace,
    root: LayoutWindow,
    splits: readonly Split[],
    addresses: ReadonlyMap<LayoutWindow, string>,
  ) {
    const address = (window: LayoutWindow) => addresses.get(window) ?? "";
    const parked = new Set<string>();

    const put = Effect.fnUntraced(function* (window: LayoutWindow) {
      yield* move(workspace.id, address(window));
      parked.delete(address(window));
    });

    yield* Effect.gen(function* () {
      if (machine.onlyFixes) {
        const listed = new Set(addresses.values());

        for (const client of yield* readClients()) {
          if (client.floating && listed.has(client.address)) {
            yield* dispatch(
              `hl.dsp.window.float({ action = "disable", window = ${quote(`address:${client.address}`)} })`,
            );
          }
        }
      }

      for (const window of addresses.keys()) {
        if (workspace.keepsFirst && window === root) continue;
        parked.add(address(window));
        yield* move(config.temporaryWorkspace, address(window));
      }

      yield* sleep(0.2);

      if (!workspace.keepsFirst) yield* put(root);

      for (const { window, side, of } of splits) {
        yield* focus(address(of));
        yield* preselect(side);
        yield* sleep(0.1);
        yield* put(window);
      }

      yield* sleep(0.2);
    }).pipe(
      // A stopped or failed run mustn't leave windows parked.
      Effect.ensuring(
        Effect.suspend(() =>
          Effect.forEach(parked, (left) => move(workspace.id, left), {
            discard: true,
          }),
        ),
      ),
    );
  });

  const layoutWorkspace = Effect.fn("workspaceSetup.layoutWorkspace")(
    function* (
      workspace: Workspace,
      title: string,
      upkeepUrl: string | undefined,
      startupBrowser: string,
    ) {
      for (const tag of workspace.untag ?? []) yield* clearTag(tag);

      const windows = workspace.windows.filter(
        (window) => !window.dashboard || upkeepUrl !== undefined,
      );

      const splits = (workspace.splits ?? []).filter(
        (split) => windows.includes(split.window) && windows.includes(split.of),
      );

      // The window nothing splits off opens first, then in the order split.
      const roots = windows.filter(
        (window) => !splits.some((split) => split.window === window),
      );

      const opened = new Map<LayoutWindow, string>();

      for (const window of [...roots, ...splits.map((split) => split.window)]) {
        const split = splits.find(
          (other) => other.window === window && other.onOpen,
        );

        const beside = split && opened.get(split.of);

        if (split && beside) {
          yield* focus(beside);
          yield* preselect(split.side);
          yield* sleep(0.2);
        }

        const address = yield* ensureWindow(
          withDashboard(window, upkeepUrl),
          workspace.id,
          window.preferFocused ? startupBrowser : "",
        );

        if (address) opened.set(window, address);
      }

      const root = roots[0];

      if (!root || splits.length === 0) return;

      const addresses = new Map<LayoutWindow, string>();

      for (const window of windows) {
        const address = yield* addressByTag(window.tag);

        if (address) addresses.set(window, address);
      }

      const complete = addresses.size === windows.length;

      if (!complete) {
        yield* logStep(
          `Skipping ${title} tree rebuild (missing one or more windows)`,
        );
      }

      let arranged = false;

      if (complete && machine.onlyFixes) {
        const clients = yield* readClients();

        // A window rule can leave ones that just opened beside another window
        // as slivers, so they're split again.
        arranged =
          isInPlace(clients, workspace.id, splits, addresses) &&
          !(
            windows.some((window) => launched.has(window.tag)) &&
            unlisted(clients, workspace.id, addresses).length > 0
          );
      }

      if (complete && !arranged) {
        yield* logStep(`Rebuilding ${title} tree`);
        yield* rebuild(workspace, root, splits, addresses);
      }

      if (workspace.sizes && (complete || workspace.sizesAnyway)) {
        yield* logStep(`Applying ${title} layout sizes`);
        yield* applySizes(workspace.sizes, windows);
      }
    },
  );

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

  if (config.startupDelay > 0) {
    const line = `[workspace-setup] Sleeping ${config.startupDelay}s before startup`;
    console.log(line);
    yield* appendLog(line);
    yield* Effect.sleep(`${config.startupDelay} seconds`);
  }

  const requirePrograms = Effect.fnUntraced(function* (
    programs: readonly string[],
  ) {
    const missing = programs.find((program) => Bun.which(program) === null);

    if (missing) {
      return yield* new WorkspaceSetupError({
        message: `${missing} is not available`,
      });
    }
  });

  const refuse = Effect.fnUntraced(function* (message: string) {
    yield* logStep(message);
    yield* notify("Workspace setup", message);

    return yield* new WorkspaceSetupError({ message });
  });

  const run = Effect.gen(function* () {
    const requested = machine.modes.find((mode) => mode.id === config.mode);

    if (config.mode !== undefined && !requested) {
      return yield* refuse(`The ${machine.name} has no ${config.mode} mode`);
    }

    yield* requirePrograms(["hyprctl", ...machine.requires]);

    const clients = yield* readClients();

    const activeAddress =
      (yield* query("activewindow", decodeActiveWindow)).address ?? "";

    if (
      clients.some(
        (client) => client.workspace.id === config.temporaryWorkspace,
      )
    ) {
      return yield* new WorkspaceSetupError({
        message: `Temporary workspace ${config.temporaryWorkspace} is already occupied`,
      });
    }

    startFocusAddress = machine.keepsFocusedWindow ? activeAddress : "";
    yield* showOverlay("Setting up workspace...");

    const preferred = machine.modes
      .flatMap((mode): readonly Workspace[] => mode.workspaces)
      .flatMap((workspace) => workspace.windows)
      .find((window) => window.preferFocused)?.preferFocused;

    const startupBrowser =
      preferred &&
      clients.some(
        (client) =>
          client.address === activeAddress && classMatches(client, preferred),
      )
        ? activeAddress
        : "";

    const workMode = machine.modes.find((mode) => mode.id === "work");

    // Work time is only looked up on a machine with a work mode.
    const mode =
      requested ??
      (workMode && (yield* isWorkTime(logStep)) ? workMode : machine.modes[0]);

    yield* requirePrograms(mode.requires ?? []);

    yield* logStep(
      `Starting workspace setup (move-dispatcher=${config.moveDispatcher}, log-file=${logFile})`,
    );

    if (preferred) {
      yield* logStep(
        startupBrowser
          ? `Startup browser detected at ${startupBrowser}; preferring it for center browser slot`
          : activeAddress
            ? `Focused startup window ${activeAddress} is not chromium; center browser slot will use normal candidate selection`
            : "No focused startup window detected; center browser slot will use normal candidate selection",
      );
    }

    yield* logStep(
      config.mode === undefined && workMode
        ? `Detected ${mode === workMode ? "work-time" : "non-work-time"} mode`
        : `Using ${mode.id} mode`,
    );

    const upkeepUrl = yield* upkeepDashboardUrl;
    const blocker = findBlocker(mode, clients, upkeepUrl);

    if (blocker) {
      return yield* refuse(closeFirstMessage(blocker, upkeepUrl));
    }

    const windows = mode.workspaces.flatMap(
      (workspace: Workspace) => workspace.windows,
    );

    if (!upkeepUrl && windows.some((window) => window.dashboard)) {
      yield* logStep(
        "Skipping Upkeep (no $UPKEEP_SERVER or timmo.upkeep url setting)",
      );
    }

    for (const daemon of new Set(
      windows.flatMap((window) => window.daemon ?? []),
    )) {
      yield* startPitchforkDaemon(daemon);
    }

    const label = mode.label ? ` ${mode.label}` : "";
    const [first, ...rest] = mode.workspaces;

    yield* logStep(`Preparing workspace ${first.id}${label} apps`);
    yield* layoutWorkspace(
      first,
      `workspace ${first.id}${label}`,
      upkeepUrl,
      startupBrowser,
    );

    if (startFocusAddress) yield* focus(startFocusAddress);

    if (rest.length > 0) {
      yield* logStep(
        `Preparing workspace ${rest.map((workspace) => workspace.id).join(" and ")}${label} apps`,
      );
    }

    for (const workspace of rest) {
      yield* layoutWorkspace(
        workspace,
        `workspace ${workspace.id}`,
        upkeepUrl,
        startupBrowser,
      );
    }

    yield* renameWorkspaces(mode);

    yield* logStep(`Switching to workspace ${mode.show}`);
    yield* dispatch(
      `hl.dsp.focus({ workspace = ${quote(String(mode.show))} })`,
    );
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

  // Losing the race interrupts the run, so its finalizers move parked windows
  // back and hide the overlay.
  const stopped = Effect.callback<never, WorkspaceSetupError>((resume) => {
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

    const stop = () =>
      resume(
        Effect.fail(
          new WorkspaceSetupError({ message: "Workspace setup stopped" }),
        ),
      );

    for (const signal of signals) process.on(signal, stop);

    return Effect.sync(() => {
      for (const signal of signals) process.off(signal, stop);
    });
  });

  yield* acquireWorkspaceMutationLock(
    (message) => new WorkspaceSetupError({ message }),
  ).pipe(
    Effect.andThen(run.pipe(Effect.ensuring(hideOverlay()))),
    Effect.scoped,
    Effect.raceFirst(stopped),
  );
});

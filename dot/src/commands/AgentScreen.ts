import { join } from "node:path";
import { Duration, Effect, FileSystem, Option, Schema } from "effect";
import { acquireFileLock } from "../lib/fileLock.js";
import { CommandError, CommandExecutor } from "../services/CommandExecutor.js";

/**
 * The headless Hyprland output that holds new agent windows. Every desk is a
 * headless output of its own, AGENT-1 and up, so each session shows on its
 * own. Their modes, positions and workspaces come from hypr/monitors.lua, and
 * a window rule there sends each new browse window to this one's workspace,
 * running `dot agent screen on` first when this output is off.
 */
const HOLD = "AGENT";

/** As many desks as hypr/monitors.lua sets up. */
const MAX_DESKS = 6;

const deskOutput = (desk: number) => `${HOLD}-${desk}`;

const deskWorkspace = (desk: number) => `name:agent-${desk}`;

const isAgentOutput = (name: string) =>
  name === HOLD || /^AGENT-\d+$/.test(name);

/** Whether a window is on a desk's output and its workspace. */
const isOnDesk = (
  window: { monitor: number; workspace: { name: string } },
  output: { id: number; name: string },
) =>
  window.monitor === output.id &&
  window.workspace.name === output.name.toLowerCase();

/**
 * The headless output behind the media screen (dot overlay), which holds
 * what the user or an agent puts on it. Its mode and workspace come from
 * hypr/monitors.lua.
 */
export const MEDIA = "OVERLAY";

/**
 * The headless output a copied workspace sits on while it's off your monitors,
 * shown by the media screen. hypr/lib/media-workspace.lua moves it.
 */
export const COPY = "OVERLAY-WS";

/** Whether an output is an agent screen or one the media screen shows. */
export const isHiddenOutput = (name: string) =>
  isAgentOutput(name) || name === MEDIA || name === COPY;

/** The agent screen can't do what was asked. */
export class AgentScreenError extends Schema.TaggedError<AgentScreenError>()(
  "AgentScreenError",
  {
    message: Schema.String,
  },
) {}

// Hyprland gives named workspaces, such as agent and overlay, no id
const WorkspaceSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.Finite),
  name: Schema.String,
});

export const MonitorSchema = Schema.Struct({
  id: Schema.Finite,
  name: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  scale: Schema.Finite,
  focused: Schema.Boolean,
  activeWorkspace: WorkspaceSchema,
});

export const ClientSchema = Schema.Struct({
  address: Schema.String,
  class: Schema.String,
  pid: Schema.Finite,
  title: Schema.String,
  fullscreen: Schema.Finite,
  monitor: Schema.Finite,
  workspace: WorkspaceSchema,
});

const CursorSchema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
});

/** hyprctl reports `{}` when no window has focus. */
export const ActiveWindowSchema = Schema.Struct({
  address: Schema.optionalKey(Schema.String),
});

/** A monitor as hyprctl reports it. */
export type Monitor = typeof MonitorSchema.Type;

/** A window as hyprctl reports it. */
export type Client = typeof ClientSchema.Type;

/** Who holds each desk, by output name, and the windows they moved there. */
const DesksSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    session: Schema.String,
    windows: Schema.Array(Schema.String),
  }),
);

type Desks = typeof DesksSchema.Type;

const decodeMonitors = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Array(MonitorSchema)),
);

const decodeClients = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Array(ClientSchema)),
);

const decodeDesks = Schema.decodeEffect(Schema.fromJsonString(DesksSchema));

const decodeCursor = Schema.decodeEffect(Schema.fromJsonString(CursorSchema));

const decodeActiveWindow = Schema.decodeEffect(
  Schema.fromJsonString(ActiveWindowSchema),
);

/** Print one line of output. */
export const say = (line: string) =>
  Effect.sync(() => process.stdout.write(`${line}\n`));

/** The error the agent and media screen commands fail with. */
export const fail = (message: string) => new AgentScreenError({ message });

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

/** Where the desks' owners are kept until the next login. */
const desksFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-agent-desks.json");

/** Held while the desks change, so claim, release, off and the sweep take turns. */
const lockDesks = (wait?: Duration.Input) =>
  acquireFileLock(
    join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-agent-desks.lock"),
    wait === undefined ? {} : { wait },
  );

/** How long a command waits its turn: long enough for a claim or release. */
const LOCK_WAIT = "10 seconds";

const decodeTaken = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

/** Where the windows you've had on a taken over screen are kept. */
const takenFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-agent-taken.json");

// A file that can't be read fails, rather than counting as nothing taken
const readTaken = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  if (!(yield* fs.exists(takenFile()))) return [];

  return yield* fs
    .readFileString(takenFile())
    .pipe(Effect.flatMap(decodeTaken));
}).pipe(Effect.withSpan("AgentScreen.readTaken"));

/** Keep the windows on a screen you've had as yours: they may hold your tabs. */
const recordTaken = Effect.fn("AgentScreen.recordTaken")(function* (
  output: Monitor,
  windows: readonly Client[],
) {
  const fs = yield* FileSystem.FileSystem;
  const taken = new Set(yield* readTaken);

  for (const window of windows)
    if (window.monitor === output.id) taken.add(window.address);

  yield* fs.writeFileString(takenFile(), JSON.stringify([...taken]));
});

/** Every monitor Hyprland has, headless ones included. */
export const monitors = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  return yield* executor
    .run("hyprctl", ["-j", "monitors"])
    .pipe(Effect.flatMap(decodeMonitors));
}).pipe(Effect.withSpan("AgentScreen.monitors"));

/** Every window Hyprland has. */
export const clients = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  return yield* executor
    .run("hyprctl", ["-j", "clients"])
    .pipe(Effect.flatMap(decodeClients));
}).pipe(Effect.withSpan("AgentScreen.clients"));

/** The focused window's address, when a window has focus. */
export const activeWindow = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  const active = yield* executor
    .run("hyprctl", ["-j", "activewindow"])
    .pipe(Effect.flatMap(decodeActiveWindow));

  return Option.fromNullishOr(active.address);
}).pipe(Effect.withSpan("AgentScreen.activeWindow"));

/** The agent outputs that are on, the holding one first. */
const agentOutputs = Effect.gen(function* () {
  return (yield* monitors)
    .filter((monitor) => isAgentOutput(monitor.name))
    .toSorted((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}).pipe(Effect.withSpan("AgentScreen.outputs"));

/** A monitor by name, when it's on. */
export const findOutput = Effect.fn("AgentScreen.findOutput")(function* (
  name: string,
) {
  return Option.fromNullishOr(
    (yield* monitors).find((monitor) => monitor.name === name),
  );
});

/**
 * Who holds which desk, leaving out desks that are gone and windows that are no
 * longer on their desk: one may have moved, or Hyprland may have given its
 * address to another window.
 */
const readDesks = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  const stored = yield* fs.readFileString(desksFile()).pipe(
    Effect.flatMap(decodeDesks),
    Effect.orElseSucceed((): Desks => ({})),
  );

  const outputs = yield* agentOutputs;
  const windows = yield* clients;

  const desks: Record<string, Desks[string]> = {};

  for (const [name, desk] of Object.entries(stored)) {
    const output = outputs.find((candidate) => candidate.name === name);

    if (!output) continue;

    desks[name] = {
      session: desk.session,
      windows: desk.windows.filter((address) =>
        windows.some(
          (window) => window.address === address && isOnDesk(window, output),
        ),
      ),
    };
  }

  return desks;
}).pipe(Effect.withSpan("AgentScreen.readDesks"));

const writeDesks = Effect.fn("AgentScreen.writeDesks")(function* (
  desks: Desks,
) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.writeFileString(desksFile(), JSON.stringify(desks, null, 2));
});

/** A CommandError has no message of its own, so say what the command said. */
const reason = (error: Error) =>
  error instanceof CommandError
    ? error.stderr.trim() || `${error.command} exited ${error.exitCode}`
    : error.message;

/** The session a claim or release is for. */
export const sessionLabel = (session: string | undefined) =>
  session ?? process.env.OPENCODE_SESSION_ID ?? "unnamed session";

/** Run a Hyprland Lua dispatch, failing unless Hyprland says ok. */
export const dispatch = Effect.fn("AgentScreen.dispatch")(function* (
  lua: string,
) {
  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("hyprctl", ["dispatch", lua])).trim();

  if (reply !== "ok") return yield* fail(`Hyprland refused ${lua}: ${reply}`);
});

/**
 * Remove headless outputs, then put the cursor and focus back where they
 * were. Hyprland warps the cursor to the middle of its first other monitor
 * whenever an output goes, and focus follows the cursor there. An agent screen
 * with a window on it stays, and this fails.
 */
export const removeOutputs = Effect.fn("AgentScreen.removeOutputs")(function* (
  names: readonly string[],
) {
  const executor = yield* CommandExecutor;

  const cursor = yield* executor
    .run("hyprctl", ["-j", "cursorpos"])
    .pipe(Effect.flatMap(decodeCursor));

  const focused = yield* executor
    .run("hyprctl", ["-j", "activewindow"])
    .pipe(Effect.flatMap(decodeActiveWindow));

  let occupied: string | undefined;

  for (const name of names) {
    // A window that has just arrived would move onto a real monitor, so look
    // for one as the very last step
    if (isAgentOutput(name)) {
      const output = yield* findOutput(name);
      const windows = yield* clients;

      if (
        Option.isSome(output) &&
        windows.some((window) => window.monitor === output.value.id)
      ) {
        occupied = name;
        break;
      }
    }

    yield* executor.run("hyprctl", ["output", "remove", name]);
  }

  // Omarchy reconciles workspaces just after an output goes; let it finish
  yield* Effect.sleep(Duration.millis(100));

  yield* Effect.gen(function* () {
    if (focused.address)
      yield* dispatch(
        `hl.dsp.focus({ window = "address:${focused.address}" })`,
      );

    yield* dispatch(`hl.dsp.cursor.move({ x = ${cursor.x}, y = ${cursor.y} })`);
  }).pipe(
    Effect.catch((error) =>
      say(`The cursor couldn't be put back: ${reason(error)}`),
    ),
  );

  if (occupied)
    return yield* fail(`A window arrived on ${occupied}, so it stays on.`);
});

/** Add a headless output and wait for Hyprland to report it. */
export const addOutput = Effect.fn("AgentScreen.addOutput")(function* (
  name: string,
) {
  const executor = yield* CommandExecutor;

  if (Option.isSome(yield* findOutput(name))) return;

  yield* executor.run("hyprctl", ["output", "create", "headless", name]);

  for (let attempt = 0; attempt < 20; attempt++) {
    if (Option.isSome(yield* findOutput(name))) return;

    yield* Effect.sleep(Duration.millis(100));
  }

  return yield* fail(`Hyprland didn't add ${name}.`);
});

/** One line saying what an agent output shows. */
const describeOutput = (
  output: Monitor,
  windows: readonly Client[],
  desks: Desks,
) => {
  const onIt = windows.filter((window) => window.monitor === output.id);
  const titles = onIt.map((window) => window.title).join(", ");

  const contents = onIt.length
    ? `${plural(onIt.length, "window")}: ${titles}`
    : "empty";

  if (output.name === HOLD)
    return `${HOLD} holds new agent windows, ${contents}.`;

  const owner = desks[output.name]?.session ?? "nobody";

  return `${output.name} is ${owner}'s desk, ${contents}.`;
};

/**
 * Add the holding screen, so new agent windows land off-screen, and show the
 * corner overlay, whatever view an earlier session left behind.
 */
export const agentScreenOn = Effect.gen(function* () {
  yield* addOutput(HOLD);

  const output = yield* findOutput(HOLD);

  if (Option.isNone(output)) return yield* fail(`Hyprland didn't add ${HOLD}.`);

  // The shell only resets its view once every agent screen is gone, so a
  // view hidden while AGENT stayed on would otherwise stick for this session
  const overlay = yield* applyMode("overlay").pipe(
    Effect.as("The corner overlay shows them."),
    Effect.catch((error) =>
      Effect.succeed(`The corner overlay couldn't be shown: ${reason(error)}`),
    ),
  );

  yield* say(
    `${HOLD} is on: ${output.value.width}x${output.value.height} at scale ${output.value.scale}. New browse windows land there until a session claims a desk. ${overlay}`,
  );
}).pipe(Effect.withSpan("AgentScreen.on"));

/**
 * Give a session a desk of its own and move its newest browse window there.
 * Run it straight after opening the session's first tab.
 */
export const agentScreenClaim = Effect.fn("AgentScreen.claim")(function* (
  session: string | undefined,
) {
  const label = sessionLabel(session);

  yield* lockDesks(LOCK_WAIT);
  yield* addOutput(HOLD);

  let desks = yield* readDesks;
  const claimed = new Set(Object.values(desks).flatMap((desk) => desk.windows));

  // The window rule holds new browse windows on the agent workspace; give a
  // window that has only just opened a moment to arrive
  let waiting: Client | undefined;

  for (let attempt = 0; attempt < 20 && !waiting; attempt++) {
    waiting = (yield* clients)
      .filter(
        (client) =>
          client.workspace.name === "agent" && !claimed.has(client.address),
      )
      .at(-1);

    if (!waiting) yield* Effect.sleep(Duration.millis(250));
  }

  const held = Object.entries(desks).find(([, desk]) => desk.session === label);

  if (!waiting) {
    if (held && held[1].windows.length > 0) {
      yield* say(
        `${label} already has ${held[0]}, and no new window is waiting.`,
      );

      return;
    }

    // browse opens every session's tabs in one shared window, so a later
    // session's tabs land in the window an earlier one already claimed
    const shared = Object.entries(desks).find(
      ([, desk]) => desk.windows.length > 0,
    );

    if (shared) {
      yield* say(
        `${label}'s tabs share ${shared[0]} with ${shared[1].session}, since browse puts every session's tabs in one window. Work there, and leave the other session's tabs alone.`,
      );

      return;
    }

    return yield* fail(
      `No browse window of ${label}'s is on an agent screen. Don't work in one on the user's screen: open a new tab in a new window, then claim.`,
    );
  }

  const numbers = Array.from({ length: MAX_DESKS }, (_, index) => index + 1);
  const windows = yield* clients;
  const outputs = yield* agentOutputs;

  // Sessions that ended leave their desks held, so an empty one can be taken
  const empty = (desk: number) => {
    const output = outputs.find(({ name }) => name === deskOutput(desk));

    return !windows.some((window) => window.monitor === output?.id);
  };

  const desk = held
    ? Number(held[0].slice(HOLD.length + 1))
    : (numbers.find((desk) => !desks[deskOutput(desk)] && empty(desk)) ??
      numbers.find(empty) ??
      numbers.find((desk) => !desks[deskOutput(desk)]));

  if (desk === undefined)
    return yield* fail(
      `All ${MAX_DESKS} desks have windows on them. Close one's tabs, then claim again.`,
    );

  yield* addOutput(deskOutput(desk));
  yield* dispatch(
    `hl.dsp.window.move({ workspace = "${deskWorkspace(desk)}", follow = false, window = "address:${waiting.address}" })`,
  );

  const output = yield* findOutput(deskOutput(desk));

  const moved = (yield* clients).find(
    (window) => window.address === waiting.address,
  );

  if (Option.isNone(output) || !moved || !isOnDesk(moved, output.value))
    return yield* fail(
      `${waiting.title} isn't on ${deskOutput(desk)} after moving it there. Don't work in it unless dot agent screen status lists it.`,
    );

  const kept = held ? (desks[deskOutput(desk)]?.windows ?? []) : [];

  desks = {
    ...desks,
    [deskOutput(desk)]: {
      session: label,
      windows: [...kept, waiting.address],
    },
  };

  yield* writeDesks(desks);
  yield* say(
    `${deskOutput(desk)} is ${label}'s desk, showing ${waiting.title}.`,
  );
}, Effect.scoped);

const BrowseStatusSchema = Schema.Struct({
  connected: Schema.Boolean,
  tabs: Schema.Array(Schema.Unknown),
});

const decodeBrowseStatus = Schema.decodeEffect(
  Schema.fromJsonString(BrowseStatusSchema),
);

/** Whether no agent has a tab open; when browse can't say, one might. */
const noAgentTabs = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  const status = yield* executor
    .run("browse", ["status", "--json"])
    .pipe(Effect.timeout("5 seconds"), Effect.flatMap(decodeBrowseStatus));

  return status.connected && status.tabs.length === 0;
}).pipe(
  Effect.orElseSucceed(() => false),
  Effect.withSpan("AgentScreen.noAgentTabs"),
);

/** Chromium's New Tab page, going by the window's title. */
// Chromium in British English calls it "New tab"
const isNewTab = (window: Client) =>
  window.class === "chromium" &&
  window.title.toLowerCase() === "new tab - chromium";

/**
 * What to do with a window left on a desk. Only one showing Chromium's New
 * Tab page with no agent tab behind it is cleared: closing a last tab, browse
 * leaves that page so Chromium doesn't quit. A window title only names the tab
 * in front, and browse opens tabs behind it. browse lists only agents' tabs,
 * so the window must also be one an agent claimed and you never took over, or
 * tabs of yours could be behind it.
 */
export const leftover = (
  window: Client,
  {
    windows,
    claimed,
    taken,
    inUse,
    agentTabs,
  }: {
    windows: readonly Client[];
    claimed: readonly string[];
    taken: readonly string[];
    inUse: boolean;
    agentTabs: boolean;
  },
) => {
  const agents =
    claimed.includes(window.address) && !taken.includes(window.address);

  if (!agents || inUse || agentTabs || !isNewTab(window)) return "leave";

  // Closing Chromium's last window would quit it
  return windows.some(
    (other) => other.pid === window.pid && other.address !== window.address,
  )
    ? "close"
    : "park";
};

/**
 * Clear lone New Tab pages in claimed windows off a desk, closing them, or
 * moving Chromium's last window back to the holding screen. Returns the windows
 * still on the desk.
 */
const clearNewTabs = Effect.fn("AgentScreen.clearNewTabs")(function* (
  output: Monitor,
  claimed: readonly string[],
) {
  const onDesk = (windows: readonly Client[]) =>
    windows.filter((window) => window.monitor === output.id);

  for (const candidate of onDesk(yield* clients)) {
    const { address } = candidate;

    if (!claimed.includes(address) || !isNewTab(candidate)) continue;

    // browse takes a while to answer, so decide on what's read after it has
    const agentTabs = !(yield* noAgentTabs);
    const windows = yield* clients;
    const window = windows.find((other) => other.address === address);
    const current = yield* findOutput(output.name);
    const active = Option.getOrUndefined(yield* activeWindow);
    const takeover = Option.getOrUndefined(yield* readTakeover);
    const taken = yield* readTaken;

    if (window?.monitor !== output.id || Option.isNone(current)) continue;

    const action = leftover(window, {
      windows,
      claimed,
      taken,
      inUse:
        current.value.focused ||
        active === address ||
        takeover?.desk === output.name,
      agentTabs,
    });

    if (action === "leave") continue;

    if (action === "park") yield* addOutput(HOLD);

    yield* dispatch(
      action === "park"
        ? `hl.dsp.window.move({ workspace = "name:agent", follow = false, window = "address:${address}" })`
        : `hl.dsp.window.close({ window = "address:${address}" })`,
    );

    // A window takes a moment to close
    let gone = false;

    for (let attempt = 0; attempt < 20 && !gone; attempt++) {
      gone = !onDesk(yield* clients).some((left) => left.address === address);

      if (!gone) yield* Effect.sleep(Duration.millis(100));
    }

    if (gone)
      yield* say(
        action === "park"
          ? `Moved an empty New Tab page, Chromium's last window, back to ${HOLD}.`
          : "Closed an empty New Tab page.",
      );
  }

  return onDesk(yield* clients);
});

/** Free a session's desk once its windows are closed, and remove its output. */
export const agentScreenRelease = Effect.fn("AgentScreen.release")(function* (
  session: string | undefined,
) {
  const label = sessionLabel(session);

  yield* lockDesks(LOCK_WAIT);

  const desks = yield* readDesks;
  const held = Object.entries(desks).find(([, desk]) => desk.session === label);

  if (!held) {
    yield* say(`${label} has no desk.`);

    return;
  }

  const [name, { windows }] = held;
  const output = yield* findOutput(name);

  if (Option.isSome(output)) {
    const left = yield* clearNewTabs(output.value, windows);

    // A removed output's windows would move onto a real monitor
    if (left.length > 0)
      return yield* fail(
        `Close ${label}'s tabs first, or they move onto a real monitor: ${left
          .map((window) => `${window.title} (${window.address})`)
          .join(", ")}`,
      );

    yield* stopMirror(name);
    yield* removeOutputs([name]);
  }

  const { [name]: _released, ...rest } = yield* readDesks;

  yield* writeDesks(rest);
  yield* say(`Released ${name} from ${label}.`);
}, Effect.scoped);

/**
 * The desks showing nothing, or only New Tab pages, that you aren't on. Whoever
 * holds one of these has nothing to lose: claiming again adds it back.
 */
export const idleDesks = (
  outputs: readonly Monitor[],
  windows: readonly Client[],
) =>
  outputs.flatMap((output) =>
    output.name !== HOLD &&
    !output.focused &&
    windows.filter((window) => window.monitor === output.id).every(isNewTab)
      ? [output.name]
      : [],
  );

/**
 * Give back idle desks, so a session that ended or never released leaves none.
 * A desk goes only if it was idle at the last sweep too, as claim adds a desk
 * just before moving a window there. Returns the desks to pass to the next.
 * Skips its turn while a command is changing the desks.
 */
export const agentScreenSweep = Effect.fn("AgentScreen.sweep")(function* (
  before: ReadonlySet<string>,
) {
  // Nothing to take turns over while no desk is on
  if ((yield* agentOutputs).every((output) => output.name === HOLD))
    return new Set<string>();

  const locked = yield* lockDesks().pipe(
    Effect.as(true),
    Effect.catchTag("FileLockError", () => Effect.succeed(false)),
  );

  if (!locked) return before;

  const outputs = yield* agentOutputs;

  const idle = new Set(idleDesks(outputs, yield* clients));

  for (const name of idle) {
    if (!before.has(name)) continue;

    const output = yield* findOutput(name);

    if (Option.isNone(output)) continue;

    const claimed = (yield* readDesks)[name]?.windows ?? [];

    if ((yield* clearNewTabs(output.value, claimed)).length > 0) continue;

    yield* stopMirror(name);
    yield* removeOutputs([name]);
    // Reading leaves out desks that are gone
    yield* writeDesks(yield* readDesks);
    yield* say(`Released ${name}, which showed nothing.`);
    idle.delete(name);
  }

  return idle;
}, Effect.scoped);

/** Remove the holding screen and every desk, once nothing is left on them. */
export const agentScreenOff = Effect.gen(function* () {
  yield* lockDesks(LOCK_WAIT);

  const outputs = yield* agentOutputs;

  if (outputs.length === 0) {
    yield* say(`${HOLD} is already off.`);

    return;
  }

  // Omarchy moves a removed output's workspaces, windows and all, onto a
  // real monitor, so windows left here would land on the user's screen
  const ids = new Set(outputs.map((output) => output.id));
  const left = (yield* clients).filter((client) => ids.has(client.monitor));

  if (left.length > 0)
    return yield* fail(
      `Close what's on the agent screens first, or it moves onto a real monitor: ${left
        .map((window) => `${window.title} (${window.address})`)
        .join(", ")}`,
    );

  yield* stopMirror(undefined);

  // Desks first, so the holding screen goes last
  yield* removeOutputs(outputs.toReversed().map((output) => output.name));

  yield* writeDesks({});
  yield* say(`${HOLD} and its desks are off.`);
}).pipe(Effect.scoped, Effect.withSpan("AgentScreen.off"));

/** How the agent screens can be shown, in the order the keybind steps through them. */
export const VIEW_MODES = ["overlay", "tile", "fullscreen", "hidden"] as const;

/** One of the ways to show the agent screens. */
export type ViewMode = (typeof VIEW_MODES)[number];

/** The Omarchy shell plugin that draws the agent and media screen views. */
export const SHELL_TARGET = "timmo.agent-screen";

/** The user units running a tiled wl-mirror window per agent output. */
const MIRROR_PREFIX = "agent-screen-mirror-";

const mirrorUnit = (output: string) =>
  `${MIRROR_PREFIX}${output.toLowerCase()}.service`;

const VIEW_MESSAGES: Record<ViewMode, string> = {
  overlay:
    "Showing each agent screen with windows as a translucent corner view that moves to the other corner when the pointer reaches it.",
  tile: "Showing each agent screen with windows in a tiled wl-mirror window, which closes once its screen empties.",
  fullscreen:
    "Showing the agent screens full screen. Escape or a click goes back to the corner views, and so does every screen emptying.",
  hidden:
    "Hiding the agent screens. They show in the corner again next time they're turned on.",
};

const ShellState = Schema.Struct({
  on: Schema.Boolean,
  mode: Schema.String,
  flagged: Schema.optionalKey(Schema.Array(Schema.String)),
  output: Schema.optionalKey(Schema.String),
});

type ShellStateValue = typeof ShellState.Type;

const decodeShellState = Schema.decodeEffect(Schema.fromJsonString(ShellState));

/** Current state reported by the timmo.agent-screen shell plugin. */
const readShellState = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  return yield* executor.run("omarchy-shell", [SHELL_TARGET, "state"]).pipe(
    Effect.flatMap(decodeShellState),
    Effect.asSome,
    Effect.orElseSucceed(() => Option.none<ShellStateValue>()),
  );
}).pipe(Effect.withSpan("AgentScreen.readShellState"));

const isViewMode = (value: string): value is ViewMode =>
  VIEW_MODES.some((mode) => mode === value);

/** Show a desktop notification. */
export const notify = Effect.fn("AgentScreen.notify")(function* (
  title: string,
  body: string,
) {
  const executor = yield* CommandExecutor;

  yield* executor.exitCode("omarchy", [
    "notification",
    "send",
    "-g",
    "󰍹",
    "--app-name",
    "Display",
    title,
    body,
  ]);
});

/** The mirror units that are running. */
const runningMirrors = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  const listed = yield* executor
    .run("systemctl", [
      "--user",
      "list-units",
      "--plain",
      "--no-legend",
      "--state=active",
      `${MIRROR_PREFIX}*`,
    ])
    .pipe(Effect.orElseSucceed(() => ""));

  return listed
    .split("\n")
    .map((line) => line.trim().split(/\s+/)[0] ?? "")
    .filter((unit) => unit.startsWith(MIRROR_PREFIX));
}).pipe(Effect.withSpan("AgentScreen.runningMirrors"));

/** Stop one output's mirror, or every mirror. */
const stopMirror = Effect.fn("AgentScreen.stopMirror")(function* (
  output: string | undefined,
) {
  const executor = yield* CommandExecutor;
  const running = yield* runningMirrors;

  const units = output
    ? running.filter((unit) => unit === mirrorUnit(output))
    : running;

  if (units.length > 0)
    yield* executor.run("systemctl", ["--user", "stop", ...units]);
});

/** How the agent screens show now: mirror windows, or the shell's view. */
const currentMode = Effect.gen(function* () {
  if ((yield* runningMirrors).length > 0) return "tile" as const;

  const state = yield* readShellState;
  // Without the plugin, treat it as hidden, so the keybind starts at overlay
  const mode = Option.isSome(state) ? state.value.mode : "hidden";

  return isViewMode(mode) ? mode : "hidden";
}).pipe(Effect.withSpan("AgentScreen.currentMode"));

const nextMode = (mode: ViewMode): ViewMode =>
  VIEW_MODES[(VIEW_MODES.indexOf(mode) + 1) % VIEW_MODES.length] ?? "overlay";

const applyMode = Effect.fn("AgentScreen.applyMode")(function* (
  mode: ViewMode,
) {
  const executor = yield* CommandExecutor;

  if (mode !== "tile") {
    yield* stopMirror(undefined);
    yield* executor.run("omarchy-shell", [SHELL_TARGET, "show", mode]);

    return;
  }

  yield* executor.run("omarchy-shell", [SHELL_TARGET, "show", "tile"]);

  const windows = yield* clients;
  const running = yield* runningMirrors;

  // One window per screen with something to show, as services, so this
  // returns while they stay open
  for (const output of yield* agentOutputs) {
    if (
      windows.filter((window) => window.monitor === output.id).every(isNewTab)
    )
      continue;

    if (running.includes(mirrorUnit(output.name))) continue;

    yield* executor.run("uwsm-app", [
      "-t",
      "service",
      "-u",
      mirrorUnit(output.name),
      "--",
      "wl-mirror",
      output.name,
    ]);
  }
});

/**
 * Show the agent screens as translucent corner views, tiled wl-mirror
 * windows, full screen, or not at all. Without a mode, step to the next one.
 */
export const agentScreenView = Effect.fn("AgentScreen.view")(function* (
  requested: ViewMode | undefined,
) {
  if ((yield* agentOutputs).length === 0) {
    // The keybind has no terminal, so say it where it can be seen
    yield* notify(
      "Agent screen",
      `${HOLD} is off, so there's nothing to show.`,
    );

    return yield* fail(`${HOLD} is off. Turn it on with dot agent screen on.`);
  }

  const mode = requested ?? nextMode(yield* currentMode);

  yield* applyMode(mode);
  yield* say(VIEW_MESSAGES[mode]);
});

/**
 * The places on the focused monitor the agent and media views can sit: the
 * four corners and the middle of each edge.
 */
export const PLACES = [
  "top-left",
  "top",
  "top-right",
  "left",
  "right",
  "bottom-left",
  "bottom",
  "bottom-right",
] as const;

/** One of the places a view can sit. */
export type Place = (typeof PLACES)[number];

/** Tell the shell where one kind of view sits; it keeps it across restarts. */
export const placeView = Effect.fn("AgentScreen.placeView")(function* (
  kind: "agent" | "media",
  place: Place,
) {
  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    "place",
    kind,
    place,
  ])).trim();

  if (reply !== "ok")
    return yield* fail(`The shell refused ${place}: ${reply}`);
});

/** Move the agent screens' corner views to another place. */
export const agentScreenPlace = Effect.fn("AgentScreen.place")(function* (
  place: Place,
) {
  yield* placeView("agent", place);
  yield* say(
    `The agent screens' views sit at ${place} of the focused monitor, moving to the opposite place while the pointer is there.`,
  );
});

/**
 * Tell the shell how wide one kind of view is, as smaller, larger or a
 * percentage of the monitor's width, and return the percentage it settled
 * on. It keeps it across restarts.
 */
export const sizeView = Effect.fn("AgentScreen.sizeView")(function* (
  kind: "agent" | "media",
  size: string,
) {
  const value = size.trim().replace(/%$/, "");

  if (!/^(smaller|larger|\d{1,3})$/.test(value))
    return yield* fail(
      `Give the size as smaller, larger or a percentage of the monitor's width, such as 25, not ${size}.`,
    );

  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    "size",
    kind,
    value,
  ])).trim();

  if (!/^\d+$/.test(reply))
    return yield* fail(`The shell refused ${size}: ${reply}`);

  return Number(reply);
});

/** Make the agent screens' corner views bigger or smaller. */
export const agentScreenSize = Effect.fn("AgentScreen.size")(function* (
  size: string,
) {
  const percent = yield* sizeView("agent", size);

  yield* say(
    `Each agent screen's view is ${percent}% of the monitor's width, smaller if they'd run off it.`,
  );
});

/**
 * Tell the shell how solid one kind of corner view is, as less, more or a
 * percentage, and return the percentage it settled on. Tile and full screen
 * are always solid. It keeps it across restarts.
 */
export const opacityView = Effect.fn("AgentScreen.opacityView")(function* (
  kind: "agent" | "media",
  opacity: string,
) {
  const value = opacity.trim().replace(/%$/, "");

  if (!/^(less|more|\d{1,3})$/.test(value))
    return yield* fail(
      `Give the opacity as less, more or a percentage, such as 70, not ${opacity}.`,
    );

  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    "opacity",
    kind,
    value,
  ])).trim();

  if (!/^\d+$/.test(reply))
    return yield* fail(`The shell refused ${opacity}: ${reply}`);

  return Number(reply);
});

/** Make the agent screens' corner views more or less see-through. */
export const agentScreenOpacity = Effect.fn("AgentScreen.opacity")(function* (
  opacity: string,
) {
  const percent = yield* opacityView("agent", opacity);

  yield* say(
    `The agent screens' corner views are ${percent}% opaque. Tile and full screen are always solid.`,
  );
});

/**
 * Tell the shell how far one kind of corner view sits from the monitor's
 * edges, as less, more or a number of pixels, and return the padding it
 * settled on. It keeps it across restarts.
 */
export const paddingView = Effect.fn("AgentScreen.paddingView")(function* (
  kind: "agent" | "media",
  padding: string,
) {
  const value = padding.trim().replace(/px$/, "");

  if (!/^(less|more|\d{1,3})$/.test(value))
    return yield* fail(
      `Give the padding as less, more or a number of pixels, such as 24, not ${padding}.`,
    );

  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    "padding",
    kind,
    value,
  ])).trim();

  if (!/^\d+$/.test(reply))
    return yield* fail(`The shell refused ${padding}: ${reply}`);

  return Number(reply);
});

/** Move the agent screens' corner views further from or nearer the edges. */
export const agentScreenPadding = Effect.fn("AgentScreen.padding")(function* (
  padding: string,
) {
  const pixels = yield* paddingView("agent", padding);

  yield* say(
    `The agent screens' corner views sit ${pixels}px from the monitor's edges.`,
  );
});

/**
 * Tell the shell how thick one kind of view's border is, as none, default
 * (the theme's), less, more or a number of pixels, and return the width it
 * settled on. It keeps it across restarts.
 */
export const borderView = Effect.fn("AgentScreen.borderView")(function* (
  kind: "agent" | "media",
  border: string,
) {
  const value = border.trim().replace(/px$/, "");

  if (!/^(none|default|less|more|\d{1,2})$/.test(value))
    return yield* fail(
      `Give the border as none, default, less, more or a number of pixels, such as 2, not ${border}.`,
    );

  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    "border",
    kind,
    value,
  ])).trim();

  if (!/^\d+$/.test(reply))
    return yield* fail(`The shell refused ${border}: ${reply}`);

  return Number(reply);
});

/** Describe a border width the shell settled on. */
export const describeBorder = (pixels: number) =>
  pixels === 0 ? "no border" : `a ${pixels}px border`;

/** Change the agent screens' views' border, or take it away. */
export const agentScreenBorder = Effect.fn("AgentScreen.border")(function* (
  border: string,
) {
  const pixels = yield* borderView("agent", border);

  yield* say(
    `The agent screens' views have ${describeBorder(pixels)}. A flagged view still shows its accent border.`,
  );
});

/** The ways to set whether a kind of view shows its label. */
export const LABEL_STATES = ["on", "off", "toggle"] as const;

/** Whether to show a kind of view's label, hide it or flip it. */
export type LabelState = (typeof LABEL_STATES)[number];

/**
 * Tell the shell whether one kind of view shows its label along the
 * bottom, and return whether it does now. It keeps it across restarts.
 */
export const labelView = Effect.fn("AgentScreen.labelView")(function* (
  kind: "agent" | "media",
  state: LabelState,
) {
  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    "label",
    kind,
    state,
  ])).trim();

  if (reply !== "on" && reply !== "off")
    return yield* fail(`The shell refused ${state}: ${reply}`);

  return reply === "on";
});

/** Show or hide the agent screens' views' labels. */
export const agentScreenLabel = Effect.fn("AgentScreen.label")(function* (
  state: LabelState,
) {
  const shown = yield* labelView("agent", state);

  yield* say(
    shown
      ? "The agent screens' views show their desk and session along the bottom."
      : "The agent screens' views show no label.",
  );
});

/** Say which agent screens are on, who holds each desk, and what's on them. */
export const agentScreenStatus = Effect.gen(function* () {
  const outputs = yield* agentOutputs;

  if (outputs.length === 0) {
    yield* say(`${HOLD} is off.`);

    return;
  }

  const windows = yield* clients;
  const desks = yield* readDesks;

  for (const output of outputs)
    yield* say(describeOutput(output, windows, desks));
}).pipe(Effect.withSpan("AgentScreen.status"));

/** The keybind in hypr/bindings.lua that takes over and gives back. */
const TAKEOVER_KEYS = "Super + Ctrl + S";

/** The desk a session works on: its own, or AGENT without one. */
const deskOf = Effect.fn("AgentScreen.deskOf")(function* (label: string) {
  const held = Object.entries(yield* readDesks).find(
    ([, desk]) => desk.session === label,
  );

  return held ? held[0] : HOLD;
});

/** Ask the shell to flag or unflag an agent screen's view. */
const setFlag = Effect.fn("AgentScreen.setFlag")(function* (
  desk: string,
  on: boolean,
) {
  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    on ? "flag" : "unflag",
    desk,
  ])).trim();

  if (reply !== "ok") return yield* fail(`The shell refused ${desk}: ${reply}`);
});

/**
 * Say a session needs the user on its desk, such as for a sign-in: its view
 * grows, stops dodging the pointer and takes an accent border, and a
 * notification says so. A takeover, unflag or the desk emptying clears it.
 */
export const agentScreenFlag = Effect.fn("AgentScreen.flag")(function* (
  session: string | undefined,
  message: string | undefined,
) {
  const label = sessionLabel(session);
  const desk = yield* deskOf(label);

  if (Option.isNone(yield* findOutput(desk)))
    return yield* fail(
      `${desk} isn't on, so there's nothing to show. Open a browse window first.`,
    );

  yield* setFlag(desk, true);

  const body = `${label} needs you on ${desk}${message ? `: ${message}` : ""}. ${TAKEOVER_KEYS} takes it over.`;

  yield* notify("Agent screen", body);
  yield* say(`Flagged ${desk}. ${body}`);
});

/** Clear a session's flag, once the user no longer needs to step in. */
export const agentScreenUnflag = Effect.fn("AgentScreen.unflag")(function* (
  session: string | undefined,
) {
  const desk = yield* deskOf(sessionLabel(session));

  yield* setFlag(desk, false);
  yield* say(`${desk} isn't flagged.`);
});

/** What a takeover puts back when the user gives the desk back. */
const TakeoverSchema = Schema.Struct({
  desk: Schema.String,
  host: Schema.String,
  cursor: CursorSchema,
  window: Schema.optionalKey(Schema.String),
  mode: Schema.String,
});

type Takeover = typeof TakeoverSchema.Type;

const decodeTakeover = Schema.decodeEffect(
  Schema.fromJsonString(TakeoverSchema),
);

const takeoverFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-agent-takeover.json");

/** The takeover in progress, if any, as dot agent screen take saved it. */
export const readTakeover = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(takeoverFile()).pipe(
    Effect.flatMap(decodeTakeover),
    Effect.map(Option.some),
    Effect.orElseSucceed(() => Option.none<Takeover>()),
  );
}).pipe(Effect.withSpan("AgentScreen.readTakeover"));

/** Move the pointer and keyboard onto an agent screen's newest window. */
const enterScreen = Effect.fn("AgentScreen.enterScreen")(function* (
  output: Monitor,
  windows: readonly Client[],
  host: string,
) {
  const executor = yield* CommandExecutor;

  yield* executor.run("omarchy-shell", [
    SHELL_TARGET,
    "takeover",
    output.name,
    host,
  ]);

  const window = windows
    .filter((client) => client.monitor === output.id)
    .at(-1);

  if (window)
    yield* dispatch(`hl.dsp.focus({ window = "address:${window.address}" })`);

  const x = Math.round(output.x + output.width / output.scale / 2);
  const y = Math.round(output.y + output.height / output.scale / 2);

  yield* dispatch(`hl.dsp.cursor.move({ x = ${x}, y = ${y} })`);
});

/**
 * Put the pointer, focus and view back where they were before the takeover,
 * leaving the agent's window on its desk.
 */
export const agentScreenGive = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const saved = yield* readTakeover;

  if (Option.isNone(saved)) {
    yield* say("No agent screen is taken over.");

    return;
  }

  const { desk, cursor, window, mode } = saved.value;

  // A window that arrived while you had the screen is yours to keep too, though
  // failing to record it mustn't keep you on the screen
  const output = yield* findOutput(desk);

  if (Option.isSome(output))
    yield* recordTaken(output.value, yield* clients).pipe(Effect.ignore);

  // A copied workspace's takeover you've already left, by the bar or a click:
  // leave the focus and pointer where you put them
  const left =
    desk === COPY &&
    (yield* monitors).some(
      (monitor) => monitor.focused && !isHiddenOutput(monitor.name),
    );

  if (desk === COPY)
    yield* executor.run("hyprctl", ["eval", "media_workspace.take(false)"]);

  yield* executor
    .run("omarchy-shell", [
      SHELL_TARGET,
      "show",
      isViewMode(mode) ? mode : "overlay",
    ])
    .pipe(Effect.ignore);

  if (!left) {
    if (window && (yield* clients).some((client) => client.address === window))
      yield* dispatch(`hl.dsp.focus({ window = "address:${window}" })`).pipe(
        Effect.ignore,
      );

    yield* dispatch(`hl.dsp.cursor.move({ x = ${cursor.x}, y = ${cursor.y} })`);
  }

  yield* fs.remove(takeoverFile()).pipe(Effect.ignore);
  yield* say(
    desk === MEDIA || desk === COPY
      ? "Gave the media screen back."
      : `Gave ${desk} back to its agent.`,
  );
}).pipe(Effect.withSpan("AgentScreen.give"));

/**
 * Take the media screen first, what's in front on it before what's behind,
 * then the agent screens in order.
 */
const byTakeOrder = (front: string) => {
  const rank = ({ name }: Monitor) =>
    name === front ? 0 : name === MEDIA || name === COPY ? 1 : 2;

  return (a: Monitor, b: Monitor) =>
    rank(a) - rank(b) || a.name.localeCompare(b.name, "en", { numeric: true });
};

/**
 * Take over an agent screen or the media screen, such as for a sign-in an
 * agent handed off: the pointer and keyboard move onto it and it shows full
 * screen on the monitor the user was on. Without a screen, take the first one
 * with windows (the media screen first), step to the next on each run while
 * taken over, and give it back after the last.
 */
export const agentScreenTake = Effect.fn("AgentScreen.take")(function* (
  requested: string | undefined,
) {
  const all = yield* monitors;
  const windows = yield* clients;

  // As dot overlay records it: the copied workspace, or a window on the media
  // screen. Read here, as Overlay.ts builds on this file
  const inFront = (yield* (yield* FileSystem.FileSystem)
    .readFileString(
      join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay-front"),
    )
    .pipe(Effect.orElseSucceed(() => ""))).trim();

  const outputs = all
    .filter((monitor) => isHiddenOutput(monitor.name))
    .toSorted(byTakeOrder(inFront === "workspace" ? COPY : MEDIA));

  // An agent screen with only New Tab pages has nothing to take over for
  const busy = outputs.filter((output) =>
    windows.some(
      (window) =>
        window.monitor === output.id &&
        !(isAgentOutput(output.name) && isNewTab(window)),
    ),
  );

  const focused = all.find((monitor) => monitor.focused);
  const saved = yield* readTakeover;

  // Taken over only while the pointer is still on a hidden screen; a saved
  // takeover the user has since left is stale
  const current =
    Option.isSome(saved) && focused && isHiddenOutput(focused.name)
      ? Option.some(saved.value)
      : Option.none<Takeover>();

  const shellState = Option.isNone(current)
    ? yield* readShellState
    : Option.none<ShellStateValue>();

  let target: Monitor | undefined;

  if (requested) {
    target = outputs.find((output) => output.name === requested);

    if (!target) return yield* fail(`${requested} isn't on.`);
  } else if (Option.isSome(current)) {
    const taken = outputs.findIndex(
      (output) => output.name === current.value.desk,
    );

    target = busy.find((output) => outputs.indexOf(output) > taken);

    if (!target) return yield* agentScreenGive;
  } else {
    // A screen whose agent asked for you comes first
    const flagged = Option.isSome(shellState)
      ? (shellState.value.flagged ?? [])
      : [];

    target = busy.find((output) => flagged.includes(output.name)) ?? busy[0];
  }

  if (!target) {
    yield* notify(
      "Agent screen",
      "Nothing is on the agent or media screens to take over.",
    );

    return yield* fail(
      "Nothing is on the agent or media screens to take over.",
    );
  }

  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;

  // Before the takeover shows, so nothing there is closed from under you
  yield* recordTaken(target, windows);

  let host: string;

  if (Option.isSome(current)) {
    host = current.value.host;

    yield* fs.writeFileString(
      takeoverFile(),
      JSON.stringify({ ...current.value, desk: target.name }, null, 2),
    );
  } else {
    const pinned = Option.isSome(shellState)
      ? shellState.value.output
      : undefined;

    const hostMonitor =
      (pinned && !isHiddenOutput(pinned)
        ? all.find((monitor) => monitor.name === pinned)
        : undefined) ??
      (focused && !isHiddenOutput(focused.name) ? focused : undefined) ??
      all.find((monitor) => !isHiddenOutput(monitor.name));

    host = hostMonitor?.name ?? "";

    const cursor = yield* executor
      .run("hyprctl", ["-j", "cursorpos"])
      .pipe(Effect.flatMap(decodeCursor));

    const active = yield* executor
      .run("hyprctl", ["-j", "activewindow"])
      .pipe(Effect.flatMap(decodeActiveWindow));

    const mode = yield* currentMode;

    const base = { desk: target.name, host, cursor, mode };

    const takeover: Takeover = active.address
      ? { ...base, window: active.address }
      : base;

    yield* fs.writeFileString(
      takeoverFile(),
      JSON.stringify(takeover, null, 2),
    );
  }

  // So focusing it there doesn't bring a copied workspace back to you
  if (
    target.name === COPY ||
    (Option.isSome(current) && current.value.desk === COPY)
  )
    yield* executor.run("hyprctl", [
      "eval",
      `media_workspace.take(${target.name === COPY})`,
    ]);

  yield* enterScreen(target, windows, host);
  yield* say(
    `You have ${target.name === MEDIA || target.name === COPY ? "the media screen" : target.name}, shown full screen on ${host}. ${TAKEOVER_KEYS} (dot agent screen take) steps to the next screen with windows, then gives it back.`,
  );
});

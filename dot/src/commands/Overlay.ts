import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Duration, Effect, FileSystem, Option, Schema } from "effect";
import { acquireFileLock } from "../lib/fileLock.js";
import { isBrowser } from "../lib/overlayCopy.js";
import {
  TWITCH_PLAYER_CLASS,
  twitchChannel,
  twitchPlayerUrl,
} from "../lib/twitchPlayer.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import {
  activeWindow,
  addOutput,
  agentScreenGive,
  borderView,
  type Client,
  clients,
  describeBorder,
  COPY,
  dispatch,
  fail,
  findOutput,
  isHiddenOutput,
  type LabelState,
  labelView,
  MEDIA,
  type Monitor,
  monitors,
  notify,
  opacityView,
  paddingView,
  type Place,
  placeView,
  readTakeover,
  removeOutputs,
  say,
  SHELL_TARGET,
  sizeView,
} from "./AgentScreen.js";
import {
  endWorkspaceCopy,
  readCopied,
  startWorkspaceCopy,
} from "./OverlayWorkspace.js";

/** The workspace hypr/monitors.lua puts on the media screen. */
const WORKSPACE = "name:overlay";

/** How the media screen can show, in the order the keybind steps through. */
export const OVERLAY_VIEWS = [
  "corner",
  "tile",
  "fullscreen",
  "hidden",
] as const;

/** One of the ways to show the media screen. */
export type OverlayView = (typeof OVERLAY_VIEWS)[number];

/** The views Super + Alt + V steps through; hidden is the toggle's. */
const STEPPED: readonly OverlayView[] = ["corner", "tile", "fullscreen"];

/**
 * The user unit running the media screen's tiled wl-mirror window. Its name
 * stays clear of the agent screens' agent-screen-mirror-* units, which dot
 * agent screen view stops all at once.
 */
const MIRROR_UNIT = "dot-overlay-mirror.service";

const VIEW_MESSAGES: Record<OverlayView, string> = {
  corner:
    "Showing the media screen in its corner, where it stays put and shows its controls when the pointer reaches it.",
  tile: "Showing the media screen in a tiled wl-mirror window.",
  fullscreen:
    "Showing the media screen full screen. Escape goes back to the corner.",
  hidden: "Hiding the media screen. Super + Alt + O shows it again.",
};

/** Who opened each window on the media screen, by address. */
const OpenedSchema = Schema.Record(
  Schema.String,
  Schema.Struct({
    by: Schema.String,
    title: Schema.String,
    // What to call it, where the window's title doesn't say
    name: Schema.optionalKey(Schema.String),
    // What was opened: the link, file or camera page
    target: Schema.optionalKey(Schema.String),
    // Whether it plays media the controls can pause and turn up or down
    player: Schema.optionalKey(Schema.Boolean),
    // Whether it's a Kestrel page, whose buttons never use the browser's player
    kestrel: Schema.optionalKey(Schema.Boolean),
    // A window copy's own player, or `""` for a copied page, which has none
    mpris: Schema.optionalKey(Schema.String),
    // Whether a copied page's tab is muted
    muted: Schema.optionalKey(Schema.Boolean),
    // Whether the page's own player started muted too, until first unmuted
    playerMuted: Schema.optionalKey(Schema.Boolean),
    // The media screen's shape while it's in front, as W:H
    aspect: Schema.optionalKey(Schema.String),
  }),
);

type Opened = typeof OpenedSchema.Type;

const decodeOpened = Schema.decodeEffect(Schema.fromJsonString(OpenedSchema));

const ShellState = Schema.Struct({
  media: Schema.Struct({ view: Schema.String }),
});

const decodeShellState = Schema.decodeEffect(Schema.fromJsonString(ShellState));

/**
 * The shell can take longer than omarchy-shell's 2s to answer while it sets
 * up its windows for an output just added.
 */
const SHELL_ENV = { OMARCHY_SHELL_IPC_TIMEOUT: "10s" };

export const isOverlayView = (value: string): value is OverlayView =>
  OVERLAY_VIEWS.some((view) => view === value);

export const openedFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay.json");

/**
 * The address of the window filling the media screen, or `workspace` for the
 * copied one, for the shell.
 */
const frontFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay-front");

const writeFront = Effect.fn("Overlay.writeFront")(function* (front: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.writeFileString(frontFile(), front).pipe(Effect.ignore);
});

const readFront = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return (yield* fs
    .readFileString(frontFile())
    .pipe(Effect.orElseSucceed(() => ""))).trim();
}).pipe(Effect.withSpan("Overlay.readFront"));

/** Whether the copied workspace is on its hidden screen, off your monitors. */
const copyAway = Effect.fn("Overlay.copyAway")(function* (id: number) {
  return (yield* monitors).some(
    (monitor) => monitor.name === COPY && monitor.activeWorkspace.id === id,
  );
});

/** Who opened what, leaving out windows that are gone. */
export const readOpened = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  const stored = yield* fs.readFileString(openedFile()).pipe(
    Effect.flatMap(decodeOpened),
    Effect.orElseSucceed((): Opened => ({})),
  );

  const open = new Set((yield* clients).map((client) => client.address));

  return Object.fromEntries(
    Object.entries(stored).filter(([address]) => open.has(address)),
  );
}).pipe(Effect.withSpan("Overlay.readOpened"));

export const writeOpened = Effect.fn("Overlay.writeOpened")(function* (
  opened: Opened,
) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.writeFileString(openedFile(), JSON.stringify(opened, null, 2));
});

/** Players the controls can pause and turn up or down, by window class. */
const PLAYER_CLASSES = new Set(["mpv"]);

/** Record who put a window on the media screen, and what it shows. */
const recordOpened = Effect.fn("Overlay.recordOpened")(function* (
  window: Client,
  by: string,
  target?: string,
  aspect?: string,
) {
  // Twitch's player calls every channel "Twitch"
  const name = target === undefined ? undefined : twitchChannel(target);

  const record = {
    by,
    title: name ?? window.title,
    ...(name && { name }),
    player: PLAYER_CLASSES.has(window.class),
    kestrel: isKestrelPage(window, target),
  };

  yield* writeOpened({
    ...(yield* readOpened),
    [window.address]: {
      ...record,
      ...(target !== undefined && { target }),
      ...(aspect !== undefined && { aspect }),
    },
  });
});

/**
 * The windows on the media screen, oldest first, when it's on, each titled
 * with the name it was recorded under, if any.
 */
const mediaWindows = Effect.gen(function* () {
  const output = yield* findOutput(MEDIA);

  if (Option.isNone(output)) return Option.none<readonly Client[]>();

  const opened = yield* readOpened;

  return Option.some(
    (yield* clients)
      .filter((client) => client.monitor === output.value.id)
      .map((client) => {
        const name = opened[client.address]?.name;

        return name ? { ...client, title: name } : client;
      }),
  );
}).pipe(Effect.withSpan("Overlay.mediaWindows"));

/**
 * Whether the copied workspace is what the media screen shows, as the shell
 * has it: off your monitors, and either put in front or with no window on the
 * media screen. While you're on it, it isn't: the hidden screen it left shows
 * the spare one.
 */
const copyInFront = Effect.gen(function* () {
  const copied = yield* readCopied;

  if (Option.isNone(copied)) return false;

  if (!(yield* copyAway(copied.value.id))) return false;

  return (
    (yield* readFront) === "workspace" ||
    Option.getOrElse(yield* mediaWindows, () => []).length === 0
  );
}).pipe(Effect.withSpan("Overlay.copyInFront"));

/**
 * Whether you're on the copied workspace with no window on the media screen, so
 * a tile would be of an empty screen.
 */
const nothingToTile = Effect.gen(function* () {
  const copied = yield* readCopied;

  if (Option.isNone(copied) || (yield* copyAway(copied.value.id))) return false;

  return Option.getOrElse(yield* mediaWindows, () => []).length === 0;
}).pipe(Effect.withSpan("Overlay.nothingToTile"));

/**
 * The window in front on the media screen: the one filling it, else the
 * newest. Fails when nothing is on it, or the copied workspace is in front of
 * it, saying what couldn't be done.
 */
const frontWindow = Effect.fn("Overlay.frontWindow")(function* (doing: string) {
  if (yield* copyInFront)
    return yield* fail(
      `The copied workspace is in front, so there's nothing to ${doing}.`,
    );

  const on = Option.getOrElse(yield* mediaWindows, () => []);
  const front = on.find((window) => window.fullscreen > 0) ?? on.at(-1);

  if (!front) return yield* fail(`Nothing is on the media screen to ${doing}.`);

  return front;
});

/** A window on the media screen by address, or the one in front. */
const mediaWindow = Effect.fn("Overlay.mediaWindow")(function* (
  address: string | undefined,
  doing: string,
) {
  if (!address || address === "front") return yield* frontWindow(doing);

  const window = Option.getOrElse(yield* mediaWindows, () => []).find(
    (candidate) => candidate.address === address,
  );

  if (!window) return yield* fail(`${address} isn't on the media screen.`);

  return window;
});

/** The media screen's view, as the shell has it. */
export const currentView = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  const view = yield* executor
    .run("omarchy-shell", [SHELL_TARGET, "state"], { env: SHELL_ENV })
    .pipe(
      Effect.flatMap(decodeShellState),
      Effect.map((state) => state.media.view),
      Effect.orElseSucceed(() => "hidden"),
    );

  return isOverlayView(view) ? view : "hidden";
}).pipe(Effect.withSpan("Overlay.currentView"));

const stopMirror = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  yield* executor.exitCode("systemctl", ["--user", "stop", MIRROR_UNIT]);
}).pipe(Effect.withSpan("Overlay.stopMirror"));

/**
 * The view to go back to while a window copy has the media screen hidden.
 * Asking for any view removes it, so your own choice stays.
 */
export const awayFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay-away");

/** Show the media screen one way, starting or stopping its mirror window. */
export const showView = Effect.fn("Overlay.showView")(function* (
  view: OverlayView,
) {
  const executor = yield* CommandExecutor;

  // Restarted for the tile, in case what's in front has changed
  yield* stopMirror;

  yield* executor.run("omarchy-shell", [SHELL_TARGET, "media", view], {
    env: SHELL_ENV,
  });

  if (view !== "tile") return;

  const source = (yield* copyInFront) ? COPY : MEDIA;

  // You can be back on the copied workspace by now, where a mirror of the empty
  // media screen would open. Not left as a tile, which would show nothing once
  // you leave again
  if (source === MEDIA && (yield* nothingToTile)) {
    yield* executor.run("omarchy-shell", [SHELL_TARGET, "media", "corner"], {
      env: SHELL_ENV,
    });

    return;
  }

  yield* executor.run("uwsm-app", [
    "-t",
    "service",
    "-u",
    MIRROR_UNIT,
    "--",
    "wl-mirror",
    source,
  ]);
});

/** Show the media screen as you've asked. */
const applyView = Effect.fn("Overlay.applyView")(function* (view: OverlayView) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.remove(awayFile(), { force: true }).pipe(Effect.ignore);
  yield* showView(view);
});

/** Show the media screen if it's hidden, leaving any other view alone. */
const reveal = Effect.gen(function* () {
  if ((yield* currentView) === "hidden") yield* applyView("corner");
}).pipe(Effect.withSpan("Overlay.reveal"));

/** The media screen's shape as hypr/monitors.lua sets it up, 2560x1440. */
const DEFAULT_ASPECT = "16:9";

/** The height every shape keeps, as hypr/monitors.lua's mode has it. */
const MODE_HEIGHT = 1440;

/** As wide as a mode gets, for the widest shapes. */
const MODE_MAX_WIDTH = 3840;
const SIZE_ROUNDS = 40;
const SIZE_POLL = Duration.millis(50);

const AspectsSchema = Schema.Record(Schema.String, Schema.String);

const decodeAspects = Schema.decodeEffect(Schema.fromJsonString(AspectsSchema));

/** The shape each link, file or camera page was last given, kept for good. */
const aspectsFile = () =>
  join(
    process.env.XDG_STATE_HOME ?? join(process.env.HOME ?? "", ".local/state"),
    "dot",
    "overlay-aspects.json",
  );

const readAspects = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(aspectsFile()).pipe(
    Effect.flatMap(decodeAspects),
    Effect.orElseSucceed((): Record<string, string> => ({})),
  );
}).pipe(Effect.withSpan("Overlay.readAspects"));

const writeAspects = Effect.fn("Overlay.writeAspects")(function* (
  aspects: Record<string, string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = aspectsFile();

  yield* fs.makeDirectory(dirname(path), { recursive: true });
  yield* fs.writeFileString(path, `${JSON.stringify(aspects, null, 2)}\n`);
});

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Width over height of a W:H shape. */
const aspectValue = (aspect: string) => {
  const [width = 16, height = 9] = aspect.split(":").map(Number);

  return width / height;
};

/** A shape as W:H in lowest terms, from W:H, WxH or W/H. */
const parseAspect = (value: string) => {
  const match = /^(\d{1,5})\s*[:x/]\s*(\d{1,5})$/.exec(value.trim());
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);

  if (!width || !height) return Option.none<string>();

  const divisor = gcd(width, height);

  return Option.some(`${width / divisor}:${height / divisor}`);
};

/** The media screen's mode for a shape: 1440 high, or 3840 wide at most. */
const modeFor = (aspect: string) => {
  const ratio = aspectValue(aspect);
  // Multiples of 8 keep the logical size whole at hypr/monitors.lua's 1.6
  let width = Math.round((MODE_HEIGHT * ratio) / 8) * 8;
  let height = MODE_HEIGHT;

  if (width > MODE_MAX_WIDTH) {
    width = MODE_MAX_WIDTH;
    height = Math.round(MODE_MAX_WIDTH / ratio / 8) * 8;
  }

  return { width, height };
};

/**
 * The mode the media screen was last given, which hypr/monitors.lua reads so a
 * Hyprland reload doesn't resize it under whatever is capturing it.
 */
const modeFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay-mode");

// The shell, or its media screen plugin, isn't there to be capturing anything
const NOTHING_CAPTURING =
  /not running|Target not found|OMARCHY_PATH is not set|config not found|NotFound|ENOENT/;

/**
 * Ask the shell to stop capturing an output. True once it has, false when there
 * is no shell to ask. Fails when a shell is there but doesn't say it has.
 */
const letGo = Effect.fn("Overlay.letGo")(function* (output: string) {
  const executor = yield* CommandExecutor;

  const reply = yield* executor
    .run("omarchy-shell", [SHELL_TARGET, "letGo", output], { env: SHELL_ENV })
    .pipe(
      Effect.catch((error) =>
        Effect.succeed(
          NOTHING_CAPTURING.test(`${error.stderr} ${error.stdout ?? ""}`)
            ? "nothing"
            : error.stderr,
        ),
      ),
    );

  if (reply.trim() === "ok") return true;

  if (reply === "nothing") return false;

  return yield* fail(
    `The shell didn't let go of the media screen, so its shape is unchanged: ${reply.trim()}. Reload the shell if it was updated since it started.`,
  );
});

/**
 * Run something that changes an output's size with the shell not capturing it,
 * since Quickshell dies when a captured screen changes size. The shell takes it
 * back by itself after a few seconds, should this never ask.
 */
const withoutCapture = <A, E, R>(
  output: string,
  resize: Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    letGo(output),
    () => resize,
    (released) =>
      released
        ? Effect.gen(function* () {
            const executor = yield* CommandExecutor;

            yield* executor
              .run("omarchy-shell", [SHELL_TARGET, "takeBack", output], {
                env: SHELL_ENV,
              })
              .pipe(Effect.ignore);
          })
        : Effect.void,
  );

/** Wait until Hyprland reports the media screen at a size. */
const waitForSize = Effect.fn("Overlay.waitForSize")(function* (
  width: number,
  height: number,
) {
  for (let round = 0; round < SIZE_ROUNDS; round++) {
    const output = yield* findOutput(MEDIA);

    if (Option.isNone(output)) return;

    if (output.value.width === width && output.value.height === height) return;

    yield* Effect.sleep(SIZE_POLL);
  }
});

/** Give the media screen a shape, keeping where it sits and its scale. */
const applyAspect = Effect.fn("Overlay.applyAspect")(function* (
  aspect: string,
) {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const output = yield* findOutput(MEDIA);

  if (Option.isNone(output)) return;

  const { width, height } = modeFor(aspect);
  const mode = `${width}x${height}@60`;

  const keep = (value: string) =>
    fs.writeFileString(modeFile(), value).pipe(Effect.ignore);

  if (output.value.width === width && output.value.height === height)
    return yield* keep(mode);

  yield* withoutCapture(
    MEDIA,
    Effect.gen(function* () {
      const previous = yield* fs
        .readFileString(modeFile())
        .pipe(Effect.orElseSucceed(() => ""));

      // Written first, so a reload from here on keeps the new shape
      yield* keep(mode);

      const reply = (yield* executor.run("hyprctl", [
        "eval",
        `hl.monitor({ output = "${MEDIA}", mode = "${mode}", position = "${output.value.x}x${output.value.y}", scale = ${output.value.scale} })`,
      ])).trim();

      if (reply !== "ok") {
        yield* keep(previous);

        return yield* fail(`Hyprland refused the ${aspect} shape: ${reply}`);
      }

      yield* waitForSize(width, height);
    }),
  );
});

/**
 * The shape a window on the media screen wants: its own, else the one its
 * link, file or camera page was last given, else the usual 16:9.
 */
const aspectFor = Effect.fn("Overlay.aspectFor")(function* (address: string) {
  const record = (yield* readOpened)[address];

  if (record?.aspect) return record.aspect;

  const remembered = record?.target
    ? (yield* readAspects)[record.target]
    : undefined;

  return remembered ?? DEFAULT_ASPECT;
});

/** Near black, as the bars around a letterboxed picture are. */
const BAR_LEVEL = 16;

/**
 * The size the media screen would be without the black bars a player puts
 * around its picture, from a screenshot: its controls, such as a bar along
 * the bottom, stay, so the picture fills the rest edge to edge. Its own size
 * when there are no bars.
 */
const measureFit = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;

  const path = join(
    process.env.XDG_RUNTIME_DIR ?? "/tmp",
    "dot-overlay-fit.ppm",
  );

  yield* executor.run("grim", ["-t", "ppm", "-o", MEDIA, path]);

  const bytes = yield* fs
    .readFile(path)
    .pipe(Effect.ensuring(fs.remove(path).pipe(Effect.ignore)));

  // P6, then width, height and the largest value, each after whitespace
  const header = /^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(
    new TextDecoder().decode(bytes.subarray(0, 64)),
  );

  if (!header)
    return yield* fail("The media screen's screenshot can't be read.");

  const width = Number(header[1]);
  const height = Number(header[2]);
  const start = header[0].length;

  const dark = (x: number, y: number) => {
    const at = start + (y * width + x) * 3;

    return (
      (bytes[at] ?? 255) < BAR_LEVEL &&
      (bytes[at + 1] ?? 255) < BAR_LEVEL &&
      (bytes[at + 2] ?? 255) < BAR_LEVEL
    );
  };

  // Where a bar runs down the left edge, below any controls along the top,
  // and along the top edge, right of any along the left
  let sideTop = 0;

  while (sideTop < height && !dark(2, sideTop)) sideTop++;

  let sideEnd = sideTop;

  while (sideEnd < height && dark(2, sideEnd)) sideEnd++;

  let topStart = 0;

  while (topStart < width && !dark(topStart, 2)) topStart++;

  let topEnd = topStart;

  while (topEnd < width && dark(topEnd, 2)) topEnd++;

  const step = 8;

  // Two bars a player put either side of a picture: both there, the same
  // within 1% of the screen, and not the whole screen
  const balanced = (first: number, second: number, across: number) =>
    first > 0 &&
    second > 0 &&
    first + second < across &&
    Math.abs(first - second) <= Math.max(4, across / 100);

  if (sideEnd - sideTop > height / 2) {
    // Bars left and right, as tall as the picture: a column is bar when
    // it's dark all the way down them
    const bar = (x: number) => {
      for (let y = sideTop; y < sideEnd; y += step)
        if (!dark(x, y)) return false;

      return true;
    };

    let left = 0;

    while (left < width && bar(left)) left++;

    let right = width - 1;

    while (right > left && bar(right)) right--;

    // A player centres the picture, so real bars match; dark picture along
    // one edge doesn't
    if (balanced(left, width - 1 - right, width))
      return { width: right - left + 1, height };
  }

  if (topEnd - topStart > width / 2) {
    // Bars above and below, as wide as the picture
    const bar = (y: number) => {
      for (let x = topStart; x < topEnd; x += step)
        if (!dark(x, y)) return false;

      return true;
    };

    let top = 0;

    while (top < height && bar(top)) top++;

    let bottom = height - 1;

    while (bottom > top && bar(bottom)) bottom--;

    if (balanced(top, height - 1 - bottom, height))
      return { width, height: bottom - top + 1 };
  }

  return { width, height };
}).pipe(Effect.withSpan("Overlay.measureFit"));

/** How many times fit reshapes and measures again, until no bars are left. */
const FIT_ROUNDS = 3;

/** How long a page gets to lay itself out again after the screen reshapes. */
const FIT_SETTLE = Duration.millis(1200);

/**
 * Reshape the media screen until the picture in front fills it, and return
 * the shape. A player's controls stay the same size as the screen grows or
 * shrinks around them, so one measurement can be a little off; each round
 * measures again at the new shape.
 */
const fitAspect = Effect.gen(function* () {
  let aspect = "";

  for (let round = 0; round < FIT_ROUNDS; round++) {
    const output = yield* findOutput(MEDIA);

    if (Option.isNone(output)) return yield* fail("The media screen is off.");

    const fitted = yield* measureFit;

    // Within a few pixels is as close as a mode can get
    const close =
      Math.abs(fitted.width - output.value.width) <= 8 &&
      Math.abs(fitted.height - output.value.height) <= 8;

    aspect = Option.getOrElse(
      parseAspect(`${fitted.width}:${fitted.height}`),
      () => "",
    );

    if (close || aspect === "") break;

    yield* applyAspect(aspect);
    yield* Effect.sleep(FIT_SETTLE);
  }

  return aspect;
}).pipe(Effect.withSpan("Overlay.fitAspect"));

/**
 * Make a window fill the media screen, without the bar or gaps by default,
 * and give the media screen the shape the window wants. The media screen
 * goes back to its own workspace first, since a numbered one has been seen
 * showing there instead, leaving the view empty. The app isn't told it's
 * full screen, so a browser shows no "press Esc" notice.
 */
const fillScreen = Effect.fn("Overlay.fillScreen")(function* (
  address: string,
  mode: "fullscreen" | "maximized",
  front: string = address,
) {
  const executor = yield* CommandExecutor;

  yield* executor.run("hyprctl", [
    "eval",
    `hl.get_monitor("${MEDIA}"):set_workspace("${WORKSPACE}")`,
  ]);

  // Setting the state leaves any other full-screen window as it was
  for (const other of yield* clients)
    if (
      other.workspace.name === "overlay" &&
      other.address !== address &&
      other.fullscreen > 0
    )
      yield* dispatch(
        `hl.dsp.window.fullscreen_state({ internal = 0, client = 0, window = "address:${other.address}" })`,
      );

  yield* dispatch(
    `hl.dsp.window.fullscreen_state({ internal = ${mode === "fullscreen" ? 2 : 1}, client = 0, window = "address:${address}" })`,
  );

  yield* applyAspect(yield* aspectFor(address));

  // The shell can't tell which window fills the media screen, since the app
  // isn't told it's full screen, so its controls read it from here
  yield* writeFront(front);
});

/**
 * Fill the media screen with the newest window on it, never the one closing,
 * even if it's still on its way out. A copied workspace in front stays there,
 * with that window filled behind it.
 */
export const fillNewest = Effect.fn("Overlay.fillNewest")(function* (
  closing: string,
) {
  const newest = Option.getOrElse(yield* mediaWindows, () => [])
    .filter((window) => window.address !== closing)
    .at(-1);

  if (!newest) return;

  // Also while you're on that workspace, so it's in front once you leave
  const held =
    Option.isSome(yield* readCopied) && (yield* readFront) === "workspace";

  yield* fillScreen(
    newest.address,
    "fullscreen",
    held ? "workspace" : newest.address,
  );
});

/** Turn the media screen on, empty, and show it in its corner. */
export const overlayOn = Effect.gen(function* () {
  yield* addOutput(MEDIA);
  yield* applyView("corner");
  yield* say(
    "The media screen is on. Super + O moves the focused window onto it.",
  );
}).pipe(Effect.withSpan("Overlay.on"));

/**
 * Close what's on the media screen and turn it off, or close one window on
 * it, by address or front for the one in front, and fill the screen with the
 * newest one left.
 */
export const overlayClose = Effect.fn("Overlay.close")(function* (
  requested: string | undefined,
) {
  if (
    requested === "workspace" ||
    (requested === "front" && (yield* copyInFront))
  ) {
    yield* putWorkspaceBack;
    yield* say("The workspace is back.");

    return;
  }

  const copied = Option.isSome(yield* readCopied);

  // Closing everything puts a copied workspace back, never closing its windows
  if (!requested && copied) yield* endWorkspaceCopy;

  const on = yield* mediaWindows;

  if (Option.isNone(on)) {
    yield* say(
      copied && !requested
        ? "The workspace is back and the media screen is off."
        : "The media screen is already off.",
    );

    return;
  }

  if (requested) {
    const { address } = yield* mediaWindow(requested, "close");

    yield* dispatch(`hl.dsp.window.close({ window = "address:${address}" })`);

    // Some apps, such as mpv, take a few seconds to go
    for (let attempt = 0; attempt < 50; attempt++) {
      if (!(yield* clients).some((client) => client.address === address)) break;

      yield* Effect.sleep(Duration.millis(100));
    }

    yield* fillNewest(address);
    yield* say(`Closed ${address}.`);

    return;
  }

  // The pointer can't be put back onto a screen that's gone
  const taken = yield* readTakeover;

  if (Option.isSome(taken) && taken.value.desk === MEDIA)
    yield* agentScreenGive;

  for (const window of on.value)
    yield* dispatch(
      `hl.dsp.window.close({ window = "address:${window.address}" })`,
    );

  let left = on.value;

  for (let attempt = 0; attempt < 50 && left.length > 0; attempt++) {
    yield* Effect.sleep(Duration.millis(100));
    left = Option.getOrElse(yield* mediaWindows, () => []);
  }

  // Omarchy would move what's left onto a real monitor with the output
  if (left.length > 0)
    return yield* fail(
      `These didn't close, so the media screen stays on: ${left
        .map((window) => `${window.title} (${window.address})`)
        .join(", ")}`,
    );

  yield* stopMirror;
  yield* removeOutputs([MEDIA]);
  // It comes back at hypr/monitors.lua's own shape
  yield* (yield* FileSystem.FileSystem)
    .remove(modeFile(), { force: true })
    .pipe(Effect.ignore);
  yield* writeOpened({});
  yield* say("The media screen is off.");
});

/**
 * Show or hide the media screen, a copied workspace included. Turns it on,
 * empty, when it's off with no copy, and off when nothing is on it.
 */
export const overlayToggle = Effect.gen(function* () {
  const on = yield* mediaWindows;

  if (Option.isNone(yield* readCopied)) {
    if (Option.isNone(on)) return yield* overlayOn;

    if (on.value.length === 0) return yield* overlayClose(undefined);
  }

  const view = (yield* currentView) === "hidden" ? "corner" : "hidden";

  yield* applyView(view);
  yield* say(VIEW_MESSAGES[view]);
}).pipe(Effect.withSpan("Overlay.toggle"));

/**
 * Copy the focused workspace, or only one window of it, to the media screen.
 * The key again puts it back.
 */
export const overlayCopyWorkspace = Effect.fn("Overlay.copyWorkspace")(
  function* (address: string | undefined) {
    // A second press waits here, then finds what the first one started
    yield* acquireFileLock(
      join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay-workspace.lock"),
      { wait: "15 seconds" },
    );

    const copied = yield* readCopied;

    if (Option.isSome(copied) && copied.value.window === address) {
      yield* putWorkspaceBack;
      yield* say("The workspace is back.");

      return;
    }

    const what = yield* startWorkspaceCopy(address);

    yield* writeFront("workspace");
    yield* reveal;

    const message = address
      ? `That window can't be opened again, so it shows from ${what} on the media screen once you leave it.`
      : `${what[0]?.toUpperCase()}${what.slice(1)} shows on the media screen once you leave it.`;

    yield* say(message);
    yield* notify("Media screen", message);
  },
  Effect.scoped,
);

/**
 * Put a copied workspace back, leaving whatever else is on the media screen
 * filling it.
 */
export const putWorkspaceBack = Effect.gen(function* () {
  yield* endWorkspaceCopy;

  const on = Option.getOrElse(yield* mediaWindows, () => []);
  const front = on.find((window) => window.fullscreen > 0) ?? on.at(-1);

  if (front) yield* fillScreen(front.address, "fullscreen");

  // A tiled mirror may be of the hidden screen that's just gone. With no media
  // screen left there's nothing to mirror
  if ((yield* currentView) === "tile")
    yield* showView(
      Option.isNone(yield* findOutput(MEDIA)) ? "corner" : "tile",
    );
}).pipe(Effect.withSpan("Overlay.putWorkspaceBack"));

/**
 * Show the media screen in its corner, tiled, full screen, or not at all.
 * Without a view, step corner, tile, full screen.
 */
export const overlayView = Effect.fn("Overlay.view")(function* (
  requested: OverlayView | undefined,
) {
  if (
    Option.isNone(yield* findOutput(MEDIA)) &&
    Option.isNone(yield* readCopied)
  ) {
    // The keybind has no terminal, so say it where it can be seen
    yield* notify(
      "Media screen",
      "The media screen is off. Super + Alt + O turns it on.",
    );

    return yield* fail(
      "The media screen is off. Turn it on with dot overlay on.",
    );
  }

  const current = yield* currentView;

  let view =
    requested ??
    STEPPED[(STEPPED.indexOf(current) + 1) % STEPPED.length] ??
    "corner";

  // With nothing else on the media screen, there's nothing to tile while
  // you're on the copied workspace
  if (view === "tile" && (yield* nothingToTile)) {
    if (requested) {
      const message = "Leave the copied workspace before tiling it.";

      yield* notify("Media screen", message);

      return yield* fail(message);
    }

    view = "fullscreen";
  }

  yield* applyView(view);
  yield* say(VIEW_MESSAGES[view]);
});

/** Move the media screen's view to another place on the focused monitor. */
export const overlayPlace = Effect.fn("Overlay.place")(function* (
  place: Place,
) {
  yield* placeView("media", place);
  yield* say(`The media screen sits at ${place} of the focused monitor.`);
});

/** Make the media screen's corner view bigger or smaller. */
export const overlaySize = Effect.fn("Overlay.size")(function* (size: string) {
  const percent = yield* sizeView("media", size);

  yield* say(`The media screen's view is ${percent}% of the monitor's width.`);
});

/** Make the media screen's corner view more or less see-through. */
export const overlayOpacity = Effect.fn("Overlay.opacity")(function* (
  opacity: string,
) {
  const percent = yield* opacityView("media", opacity);

  yield* say(
    `The media screen's corner view is ${percent}% opaque. Tile and full screen are always solid.`,
  );
});

/** Move the media screen's corner view further from or nearer the edges. */
export const overlayPadding = Effect.fn("Overlay.padding")(function* (
  padding: string,
) {
  const pixels = yield* paddingView("media", padding);

  yield* say(
    `The media screen's corner view sits ${pixels}px from the monitor's edges.`,
  );
});

/**
 * Give the media screen a shape while what's in front shows: fit to its
 * picture, measured inside the black bars around it, back to the usual 16:9,
 * or W:H. The link, file or camera page keeps it for next time.
 */
export const overlayAspect = Effect.fn("Overlay.aspect")(function* (
  value: string,
) {
  const front = yield* frontWindow("shape");
  const requested = value.trim().toLowerCase();

  let aspect: string;

  if (requested === "fit") aspect = yield* fitAspect;
  else if (requested === "default") aspect = DEFAULT_ASPECT;
  else {
    const parsed = parseAspect(requested);

    if (Option.isNone(parsed))
      return yield* fail(
        `Give the shape as fit, default or width:height, such as 4:3, not ${value}.`,
      );

    aspect = parsed.value;
  }

  const ratio = aspectValue(aspect);

  if (!(ratio >= 0.25 && ratio <= 4))
    return yield* fail(
      `${aspect} is too narrow or too wide; keep it between 1:4 and 4:1.`,
    );

  const opened = yield* readOpened;
  const record = opened[front.address] ?? { by: "you", title: front.title };
  const { aspect: _previous, ...rest } = record;

  yield* writeOpened({
    ...opened,
    [front.address]: requested === "default" ? rest : { ...rest, aspect },
  });

  if (record.target) {
    const { [record.target]: _forgotten, ...aspects } = yield* readAspects;

    yield* writeAspects(
      requested === "default"
        ? aspects
        : { ...aspects, [record.target]: aspect },
    );
  }

  yield* applyAspect(aspect);
  yield* say(
    `The media screen is ${aspect} while ${front.title} is in front${record.target ? ", and opens that way next time" : ""}.`,
  );
});

/** Change the media screen's view's border, or take it away. */
export const overlayBorder = Effect.fn("Overlay.border")(function* (
  border: string,
) {
  const pixels = yield* borderView("media", border);

  yield* say(`The media screen's view has ${describeBorder(pixels)}.`);
});

/** Show or hide the "Media screen" label along the bottom of its view. */
export const overlayLabel = Effect.fn("Overlay.label")(function* (
  state: LabelState,
) {
  const shown = yield* labelView("media", state);

  yield* say(
    shown
      ? "The media screen's view shows its label along the bottom."
      : "The media screen's view shows no label.",
  );
});

/** Where a window moved off the media screen goes: a workspace's selector. */
const workspaceSelector = (workspace: Monitor["activeWorkspace"]) =>
  workspace.id !== undefined && workspace.name === String(workspace.id)
    ? String(workspace.id)
    : `name:${workspace.name}`;

/**
 * Move a window off the media screen onto the workspace showing on the
 * monitor the takeover came from, else the focused monitor, as a normal
 * window with focus, and fill the media screen with the newest one left.
 */
const moveOff = Effect.fn("Overlay.moveOff")(function* (window: Client) {
  const all = yield* monitors;
  const taken = yield* readTakeover;
  const real = all.filter((monitor) => !isHiddenOutput(monitor.name));

  const host =
    real.find(
      (monitor) => Option.isSome(taken) && monitor.name === taken.value.host,
    ) ??
    real.find((monitor) => monitor.focused) ??
    real[0];

  if (!host) return yield* fail("No real monitor to move it to.");

  yield* dispatch(
    `hl.dsp.window.fullscreen_state({ internal = 0, client = 0, window = "address:${window.address}" })`,
  ).pipe(Effect.ignore);
  yield* dispatch(
    `hl.dsp.window.move({ workspace = "${workspaceSelector(host.activeWorkspace)}", follow = false, window = "address:${window.address}" })`,
  );

  yield* fillNewest(window.address);

  if (Option.isSome(taken)) yield* agentScreenGive;

  yield* dispatch(`hl.dsp.focus({ window = "address:${window.address}" })`);
  yield* say(`Moved ${window.title} to ${host.name}.`);
});

/**
 * Send a window on the media screen, the one in front without an address,
 * to your desktop as a normal window, as the view's button does.
 */
export const overlaySend = Effect.fn("Overlay.send")(function* (
  address: string | undefined,
) {
  yield* moveOff(yield* mediaWindow(address, "send"));
});

/**
 * Move the focused window onto the media screen, full screen there, or back
 * off it onto the monitor the takeover came from.
 */
export const overlayMove = Effect.gen(function* () {
  const address = yield* activeWindow;

  if (Option.isNone(address)) return yield* fail("No window has focus.");

  const window = (yield* clients).find(
    (client) => client.address === address.value,
  );

  if (!window) return yield* fail(`${address.value} has gone.`);

  if (window.workspace.name === "overlay") return yield* moveOff(window);

  yield* addOutput(MEDIA);
  yield* dispatch(
    `hl.dsp.window.move({ workspace = "${WORKSPACE}", follow = false, window = "address:${window.address}" })`,
  );
  // One sent off and moved back is still recorded as what it was
  const sent = (yield* readOpened)[window.address];
  yield* recordOpened(window, "you", sent?.target, sent?.aspect);
  yield* fillScreen(window.address, "fullscreen");
  yield* reveal;
  yield* say(`Moved ${window.title} onto the media screen.`);
}).pipe(Effect.withSpan("Overlay.move"));

/** How long a new window gets to appear, in tenths of a second. */
const LANDING_ATTEMPTS = 100;

/** Sites mpv plays through yt-dlp, rather than opening a browser window. */
const PLAYER_HOSTS = ["youtube.com", "youtu.be"];

/** Video, audio and image files mpv plays or shows. */
const MEDIA_EXTENSIONS = new Set([
  "mp4",
  "mkv",
  "webm",
  "mov",
  "avi",
  "m4v",
  "ts",
  "flv",
  "wmv",
  "mp3",
  "flac",
  "ogg",
  "opus",
  "m4a",
  "wav",
  "aac",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "avif",
]);

/** Where Kestrel serves its camera pages. */
const kestrelUrl = () =>
  (process.env.KESTREL_URL ?? "http://arch-station.local:7380").replace(
    /\/+$/,
    "",
  );

/** A Lua string literal; JSON's escapes mean the same in Lua. */
const luaString = (value: string) => JSON.stringify(value);

/** One word for sh, quoted. */
const shellWord = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** How a window gets onto the media screen. */
type Launch =
  | { readonly kind: "command"; readonly command: readonly string[] }
  | { readonly kind: "webapp"; readonly url: string };

/** Who's opening a window, what it shows, and how it fills the screen. */
interface Landing {
  readonly by: string;
  readonly target: string;
  readonly maximised: boolean;
  readonly reveal?: boolean;
}

/** Who an open counts as: an agent's session, or you. */
const opener = (by: string | undefined) =>
  by ?? process.env.OPENCODE_SESSION_ID ?? "you";

/**
 * The start of a Chromium app window's class: the page's host, without its
 * port, and nothing for a file.
 */
const webappClassPrefix = (url: URL) =>
  `chrome-${url.protocol === "file:" ? "" : url.hostname}__`;

/**
 * Whether a window shows a Kestrel page, which takes its own keys. A known
 * link has to match Kestrel's port too, as other services share its host.
 * Without one, as for a window moved onto the media screen, the class only
 * gives the host.
 */
const isKestrelPage = (window: Client, target: string | undefined) => {
  const kestrel = new URL(kestrelUrl());

  return target !== undefined && URL.canParse(target)
    ? new URL(target).origin === kestrel.origin
    : window.class.startsWith(webappClassPrefix(kestrel));
};

const mpvCommand = (target: string, options: readonly string[]) => [
  "mpv",
  "--force-window=immediate",
  "--keep-open=yes",
  ...options,
  "--",
  target,
];

/**
 * Launch something onto the media screen without it taking focus or
 * showing on your monitor, wait for its window, fill the screen with it,
 * record who opened it, show the media screen if it was hidden, unless told
 * not to, and print the window's address.
 */
export const land = Effect.fn("Overlay.land")(function* (
  launch: Launch,
  landing: Landing,
) {
  const executor = yield* CommandExecutor;

  yield* addOutput(MEDIA);

  const before = new Set((yield* clients).map((client) => client.address));

  const prefix =
    launch.kind === "webapp" ? webappClassPrefix(new URL(launch.url)) : "";

  // A web app's window comes from the browser already running, not the
  // process launched, so it's found by its class, wherever it lands
  const arrived = (client: Client) =>
    !before.has(client.address) &&
    (launch.kind === "webapp"
      ? client.class.startsWith(prefix)
      : client.workspace.name === "overlay");

  const waitForWindow = Effect.gen(function* () {
    for (let attempt = 0; attempt < LANDING_ATTEMPTS; attempt++) {
      const window = (yield* clients).find(arrived);

      if (window) return window;

      yield* Effect.sleep(Duration.millis(100));
    }

    return yield* fail(
      "No new window reached the media screen within 10 seconds.",
    );
  });

  const window =
    launch.kind === "command"
      ? yield* dispatch(
          `hl.dsp.exec_cmd(${luaString(launch.command.map(shellWord).join(" "))}, { workspace = "${WORKSPACE} silent" })`,
        ).pipe(Effect.andThen(waitForWindow))
      : yield* executor
          .run("hyprctl", [
            "eval",
            `dot_overlay_landing = hl.window_rule({ name = "dot-overlay-landing", match = { class = ${luaString(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}.*$`)} }, workspace = "${WORKSPACE} silent", no_initial_focus = true })`,
          ])
          .pipe(
            Effect.andThen(
              dispatch(
                `hl.dsp.exec_cmd(${luaString(`omarchy-launch-webapp ${shellWord(launch.url)}`)})`,
              ),
            ),
            Effect.andThen(waitForWindow),
            Effect.ensuring(
              executor
                .run("hyprctl", [
                  "eval",
                  "if dot_overlay_landing then dot_overlay_landing:set_enabled(false) end",
                ])
                .pipe(Effect.ignore),
            ),
          );

  if (window.workspace.name !== "overlay")
    yield* dispatch(
      `hl.dsp.window.move({ workspace = "${WORKSPACE}", follow = false, window = "address:${window.address}" })`,
    );

  // Recorded first, so filling the screen finds the shape it was last given
  yield* recordOpened(window, landing.by, landing.target);
  yield* fillScreen(
    window.address,
    landing.maximised ? "maximized" : "fullscreen",
  );

  if (landing.reveal !== false) yield* reveal;

  yield* say(window.address);

  return window;
});

/**
 * Whether to play something in mpv or open it as a web app. Twitch channels
 * and videos open in Twitch's player, in your browser and so signed in,
 * silent when `muted`.
 */
export const launchFor = Effect.fn("Overlay.launchFor")(function* (
  target: string,
  playerOptions: readonly string[] = [],
  muted = false,
) {
  const fs = yield* FileSystem.FileSystem;

  let path = resolve(target);

  if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
    const url = yield* Effect.try({
      try: () => new URL(target),
      catch: () => fail(`${target} isn't a link that can be opened.`),
    });

    if (url.protocol !== "file:") {
      const twitch = twitchPlayerUrl(url, muted);

      if (twitch) return { kind: "webapp" as const, url: twitch };

      const player = PLAYER_HOSTS.some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
      );

      return player
        ? {
            kind: "command" as const,
            command: mpvCommand(url.href, playerOptions),
          }
        : { kind: "webapp" as const, url: url.href };
    }

    path = fileURLToPath(url);
  }

  const exists = yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false));

  if (!exists)
    return yield* fail(
      `There's no ${path}. Give a link with its scheme, such as https://, or a file that exists.`,
    );

  return MEDIA_EXTENSIONS.has(extname(path).slice(1).toLowerCase())
    ? { kind: "command" as const, command: mpvCommand(path, playerOptions) }
    : { kind: "webapp" as const, url: pathToFileURL(path).href };
});

/**
 * Open a link or file on the media screen, filling it: videos, streams,
 * music and pictures in mpv, anything else as a web app.
 */
export const overlayOpen = Effect.fn("Overlay.open")(function* (
  target: string,
  options: { readonly maximised: boolean; readonly by: string | undefined },
) {
  yield* land(yield* launchFor(target), {
    by: opener(options.by),
    target,
    maximised: options.maximised,
  });
});

/**
 * Show a Kestrel camera on the media screen, or bring it to the front when
 * it's already there.
 */
export const overlayCamera = Effect.fn("Overlay.camera")(function* (
  camera: string,
  options: { readonly hide: string; readonly by: string | undefined },
) {
  const query = new URLSearchParams({ camera });

  if (options.hide) query.set("hide", options.hide);

  const url = `${kestrelUrl()}/embed?${query.toString()}`;
  const opened = yield* readOpened;

  const shown = Option.getOrElse(yield* mediaWindows, () => []).find(
    (window) => opened[window.address]?.target === url,
  );

  if (shown) {
    yield* fillScreen(shown.address, "fullscreen");
    yield* reveal;
    yield* say(shown.address);

    return;
  }

  yield* land(
    { kind: "webapp", url },
    { by: opener(options.by), target: url, maximised: false },
  );
});

/** Launch any app onto the media screen, filling it. */
export const overlayApp = Effect.fn("Overlay.app")(function* (
  command: readonly string[],
  options: { readonly maximised: boolean; readonly by: string | undefined },
) {
  if (command.length === 0)
    return yield* fail("Give the command to run after --.");

  yield* land(
    { kind: "command", command },
    {
      by: opener(options.by),
      target: command.join(" "),
      maximised: options.maximised,
    },
  );
});

/**
 * Every MPRIS player, by the process that owns it on the session bus, since
 * mpv's player name doesn't carry its pid.
 */
export const playerOwners = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  const players = (yield* executor
    .run("playerctl", ["--list-all"])
    .pipe(Effect.orElseSucceed(() => "")))
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const owners = new Map<number, string>();

  for (const player of players) {
    const owner = yield* executor
      .run("busctl", [
        "--user",
        "call",
        "org.freedesktop.DBus",
        "/org/freedesktop/DBus",
        "org.freedesktop.DBus",
        "GetConnectionUnixProcessID",
        "s",
        `org.mpris.MediaPlayer2.${player}`,
      ])
      .pipe(Effect.orElseSucceed(() => ""));

    const pid = Number(/^u (\d+)$/.exec(owner.trim())?.[1]);

    if (pid) owners.set(pid, player);
  }

  return owners;
}).pipe(Effect.withSpan("Overlay.playerOwners"));

/**
 * The browser player playing a web page, when what it plays is that page's:
 * a browser has one player for all its windows, following the media it
 * last heard from, so it only counts when its artist or title is in the
 * window's title, as a Twitch channel or a YouTube video's is.
 */
export const pagePlayer = Effect.fn("Overlay.pagePlayer")(function* (
  page: Pick<Client, "pid" | "title">,
) {
  const executor = yield* CommandExecutor;
  const player = (yield* playerOwners).get(page.pid);

  if (!player) return Option.none<string>();

  const playing = (yield* executor
    .run("playerctl", [
      "--player",
      player,
      "metadata",
      "--format",
      "{{xesam:artist}}\t{{xesam:title}}",
    ])
    .pipe(Effect.orElseSucceed(() => "")))
    .trim()
    .toLowerCase()
    .split("\t")
    .filter((part) => part.length > 1);

  const title = page.title.toLowerCase();

  return playing.some((part) => title.includes(part))
    ? Option.some(player)
    : Option.none<string>();
});

/**
 * The MPRIS player to control: the front window's, or else the newest other
 * player on the media screen.
 */
const frontPlayer = Effect.gen(function* () {
  const all = yield* clients;
  const on = Option.getOrElse(yield* mediaWindows, () => []);

  if (on.length === 0) return yield* fail("Nothing is on the media screen.");

  const front = on.find((window) => window.fullscreen > 0);

  // A web app shares its browser's player with every other browser window,
  // so it'd play or pause whatever else that browser has going
  const own = (window: Client) =>
    !all.some(
      (client) =>
        client.pid === window.pid && client.workspace.name !== "overlay",
    );

  const candidates = [
    ...(front ? [front] : []),
    ...on.filter((window) => window !== front).toReversed(),
  ].filter(own);

  const owners = yield* playerOwners;

  for (const window of candidates) {
    const player = owners.get(window.pid);

    if (player) return player;
  }

  return yield* fail(
    "Nothing on the media screen is playing anything to control.",
  );
}).pipe(Effect.withSpan("Overlay.frontPlayer"));

const CursorSchema = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });

const decodeCursor = Schema.decodeEffect(Schema.fromJsonString(CursorSchema));

/**
 * Press a key in a window on the media screen. A browser ignores keys while
 * it doesn't have focus, so the window has focus for a moment, then your
 * focus and pointer go back where they were.
 */
const pressKey = Effect.fn("Overlay.pressKey")(function* (
  window: Client,
  key: string,
  mods = "",
) {
  const executor = yield* CommandExecutor;
  const focused = yield* activeWindow;

  const cursor = yield* executor
    .run("hyprctl", ["-j", "cursorpos"])
    .pipe(Effect.flatMap(decodeCursor));

  // Hyprland looks the key up on the keyboard used last, and a virtual one,
  // such as wtype's, can have just the keys it typed. wtype brings its own.
  const send = dispatch(
    `hl.dsp.send_shortcut({ mods = "${mods}", key = "${key}", window = "address:${window.address}" })`,
  ).pipe(
    Effect.catchTag("CommandError", (error) =>
      error.stdout?.includes("key not found")
        ? executor.run("wtype", [
            ...(mods ? ["-M", mods.toLowerCase()] : []),
            "-k",
            key,
            ...(mods ? ["-m", mods.toLowerCase()] : []),
          ])
        : Effect.fail(error),
    ),
  );

  yield* dispatch(`hl.dsp.focus({ window = "address:${window.address}" })`);

  // Let the window take focus before the key, and the key land before
  // focus goes back
  yield* Effect.sleep(Duration.millis(150)).pipe(
    Effect.andThen(send),
    Effect.andThen(Effect.sleep(Duration.millis(150))),
    Effect.ensuring(
      Effect.gen(function* () {
        if (Option.isSome(focused))
          yield* dispatch(
            `hl.dsp.focus({ window = "address:${focused.value}" })`,
          );

        yield* dispatch(
          `hl.dsp.cursor.move({ x = ${cursor.x}, y = ${cursor.y} })`,
        );
      }).pipe(Effect.ignore),
    ),
  );
});

/**
 * The window in front when it's a web page rather than a player, and whether
 * it's a Kestrel one: browser windows share one player, which could be
 * playing another tab, so these get the page's own keys instead.
 */
const frontPage = Effect.gen(function* () {
  const front = yield* frontWindow("control");
  const record = (yield* readOpened)[front.address];

  return record?.player === true
    ? Option.none()
    : Option.some({
        window: front,
        kestrel: isKestrelPage(front, record?.target),
        // Set on a copied page alone
        muted: record?.muted,
      });
}).pipe(Effect.withSpan("Overlay.frontPage"));

/**
 * Play or pause what's in front on the media screen: a player through
 * playerctl, a web page through its browser's player when that's playing
 * the page, else with Space, as YouTube takes it. A Kestrel page always gets
 * Space, and Twitch's player always gets K.
 */
export const overlayPlayPause = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const page = yield* frontPage;

  // Twitch's player only takes Space once you've clicked into it
  const twitch =
    Option.isSome(page) &&
    page.value.window.class.startsWith(TWITCH_PLAYER_CLASS);

  // A copy's title matches the original's, and a Twitch channel's matches
  // your own tab of it, so the browser's player could pause that instead
  const pagePlaying =
    Option.isSome(page) &&
    !twitch &&
    !page.value.kestrel &&
    page.value.muted === undefined
      ? yield* pagePlayer(page.value.window)
      : Option.none<string>();

  if (Option.isSome(page) && Option.isNone(pagePlaying)) {
    const key = twitch ? "k" : "space";

    yield* pressKey(page.value.window, key);
    yield* say(
      `Pressed ${key === "k" ? "K" : "Space"} in ${page.value.window.title}.`,
    );

    return;
  }

  const player = Option.isSome(pagePlaying)
    ? pagePlaying.value
    : yield* frontPlayer;

  yield* executor.run("playerctl", ["--player", player, "play-pause"]);

  const status = (yield* executor.run("playerctl", [
    "--player",
    player,
    "status",
  ])).trim();

  yield* say(`${status}.`);
}).pipe(Effect.withSpan("Overlay.playPause"));

/**
 * Turn what's in front on the media screen up or down a step. A Kestrel page
 * gets Shift+Up or Shift+Down, its volume keys.
 */
export const overlayVolume = Effect.fn("Overlay.volume")(function* (
  direction: "up" | "down",
) {
  const page = yield* frontPage;

  if (Option.isSome(page) && page.value.kestrel) {
    yield* pressKey(page.value.window, direction, "SHIFT");
    yield* say(
      `Pressed Shift+${direction === "up" ? "Up" : "Down"} in ${page.value.window.title}.`,
    );

    return;
  }

  // A browser's sound streams don't say which window they play, so changing
  // one could change another tab of yours
  if (Option.isSome(page) && isBrowser(page.value.window.class))
    return yield* fail("Volume isn't available for this window.");

  const executor = yield* CommandExecutor;
  const player = yield* frontPlayer;

  yield* executor.run("playerctl", [
    "--player",
    player,
    "volume",
    direction === "up" ? "0.05+" : "0.05-",
  ]);

  const volume = Number(
    yield* executor.run("playerctl", ["--player", player, "volume"]),
  );

  yield* say(`Volume ${Math.round(volume * 100)}%.`);
});

const MutedSchema = Schema.Record(Schema.String, Schema.Finite);

const decodeMuted = Schema.decodeEffect(Schema.fromJsonString(MutedSchema));

/** The volume each muted player had, by player name, until it's unmuted. */
const mutedFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay-muted.json");

const readVolumes = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(mutedFile()).pipe(
    Effect.flatMap(decodeMuted),
    Effect.orElseSucceed((): Record<string, number> => ({})),
  );
});

/** Drop the volume kept for a player's name, which an earlier player had. */
export const forgetVolume = Effect.fn("Overlay.forgetVolume")(function* (
  player: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const { [player]: _, ...rest } = yield* readVolumes;

  yield* fs.writeFileString(mutedFile(), JSON.stringify(rest));
});

/**
 * Mute a player, or unmute it, and say how loud it is now. The players have
 * no mute of their own, so muting one sets the volume to 0 and keeps the old
 * one to go back to.
 */
export const setPlayerMuted = Effect.fn("Overlay.setPlayerMuted")(function* (
  player: string,
  mute: boolean,
) {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const { [player]: previous, ...rest } = yield* readVolumes;

  const volume = Number(
    yield* executor.run("playerctl", ["--player", player, "volume"]),
  );

  // Muted some other way, with nothing kept: back to full
  const restored = mute ? 0 : previous && previous > 0 ? previous : 1;

  yield* executor.run("playerctl", [
    "--player",
    player,
    "volume",
    String(restored),
  ]);
  yield* fs.writeFileString(
    mutedFile(),
    JSON.stringify(mute ? { ...rest, [player]: volume } : rest),
  );

  return restored;
});

/**
 * Mute what's in front on the media screen, or unmute it. A copied page has
 * its tab muted. Any other web page gets M, as Twitch and YouTube take it,
 * and a Kestrel page U, its sound key (M is its Move mode).
 */
export const overlayMute = Effect.gen(function* () {
  const page = yield* frontPage;

  if (Option.isSome(page) && page.value.muted !== undefined) {
    const opened = yield* readOpened;
    const { address } = page.value.window;
    const record = opened[address];
    const muted = !page.value.muted;

    if (record)
      yield* writeOpened({
        ...opened,
        [address]: {
          ...record,
          muted,
          ...(!muted && { playerMuted: false }),
        },
      });

    // Unmuting the tab leaves a player that started muted silent
    if (!muted && record?.playerMuted) yield* pressKey(page.value.window, "m");

    yield* say(muted ? "Muted." : "Unmuted.");

    return;
  }

  if (Option.isSome(page)) {
    const key = page.value.kestrel ? "u" : "m";

    yield* pressKey(page.value.window, key);
    yield* say(`Pressed ${key.toUpperCase()} in ${page.value.window.title}.`);

    return;
  }

  const executor = yield* CommandExecutor;
  const player = yield* frontPlayer;

  const volume = Number(
    yield* executor.run("playerctl", ["--player", player, "volume"]),
  );

  const restored = yield* setPlayerMuted(player, volume > 0);

  yield* say(
    restored === 0
      ? "Muted."
      : `Unmuted, volume ${Math.round(restored * 100)}%.`,
  );
}).pipe(Effect.withSpan("Overlay.mute"));

/** Bring the next or previous window on the media screen to the front. */
const stepWindow = Effect.fn("Overlay.stepWindow")(function* (
  direction: 1 | -1,
) {
  const on = Option.getOrElse(yield* mediaWindows, () => []);
  const copied = Option.isSome(yield* readCopied);
  // A copied workspace is one more thing to step to, after the windows
  const count = on.length + (copied ? 1 : 0);

  if (count < 2) {
    yield* say(
      count === 0
        ? "Nothing is on the media screen."
        : "Only one thing is on the media screen.",
    );

    return;
  }

  // The one filling it, else the newest, as frontWindow has it
  const filling = on.findIndex((window) => window.fullscreen > 0);

  const front = (yield* copyInFront)
    ? on.length
    : filling === -1
      ? on.length - 1
      : filling;

  const target = on[(front + direction + count) % count];

  if (target) yield* fillScreen(target.address, "fullscreen");
  else yield* writeFront("workspace");

  if ((yield* currentView) === "tile") yield* showView("tile");

  yield* say(`${target?.title ?? "The copied workspace"} is in front.`);
});

/** Bring the next window on the media screen to the front. */
export const overlayNext = stepWindow(1);

/** Bring the previous window on the media screen to the front. */
export const overlayPrevious = stepWindow(-1);

/**
 * Reload what's in front on the media screen, such as a camera page whose
 * stream froze, by pressing F5 in it.
 */
export const overlayReload = Effect.fn("Overlay.reload")(function* (
  address: string | undefined,
) {
  const window = yield* mediaWindow(address, "reload");

  yield* pressKey(window, "F5");
  yield* say(`Reloading ${window.title}.`);
});

/** Say whether the media screen is on, how it shows, and what's on it. */
export const overlayStatus = Effect.gen(function* () {
  const copied = yield* readCopied;

  if (Option.isSome(copied))
    yield* say(
      `Workspace ${copied.value.name} is copied: it shows on the media screen while you're elsewhere.`,
    );

  const on = yield* mediaWindows;

  if (Option.isNone(on)) {
    if (Option.isNone(copied)) yield* say("The media screen is off.");

    return;
  }

  const view = yield* currentView;
  const opened = yield* readOpened;

  yield* say(
    `The media screen is on, ${view === "hidden" ? "hidden" : `shown ${view === "corner" ? "in its corner" : view}`}.`,
  );

  if (on.value.length === 0) yield* say("Nothing is on it.");

  for (const window of on.value)
    yield* say(
      `${window.address}: ${window.title}, opened by ${opened[window.address]?.by ?? "you"}.`,
    );
}).pipe(Effect.withSpan("Overlay.status"));

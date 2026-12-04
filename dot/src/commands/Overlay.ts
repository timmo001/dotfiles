import { extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Duration, Effect, FileSystem, Option, Schema } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";
import {
  activeWindow,
  addOutput,
  agentScreenGive,
  type Client,
  clients,
  dispatch,
  fail,
  findOutput,
  isHiddenOutput,
  MEDIA,
  monitors,
  notify,
  opacityView,
  type Place,
  placeView,
  readTakeover,
  removeOutputs,
  say,
  SHELL_TARGET,
  sizeView,
} from "./AgentScreen.js";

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
    // What was opened: the link, file or camera page
    target: Schema.optionalKey(Schema.String),
    // Whether it plays media the controls can pause and turn up or down
    player: Schema.optionalKey(Schema.Boolean),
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

const isOverlayView = (value: string): value is OverlayView =>
  OVERLAY_VIEWS.some((view) => view === value);

const openedFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay.json");

/** Who opened what, leaving out windows that are gone. */
const readOpened = Effect.gen(function* () {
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

const writeOpened = Effect.fn("Overlay.writeOpened")(function* (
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
) {
  const record = {
    by,
    title: window.title,
    player: PLAYER_CLASSES.has(window.class),
  };

  yield* writeOpened({
    ...(yield* readOpened),
    [window.address]: target === undefined ? record : { ...record, target },
  });
});

/** The windows on the media screen, oldest first, when it's on. */
const mediaWindows = Effect.gen(function* () {
  const output = yield* findOutput(MEDIA);

  if (Option.isNone(output)) return Option.none<readonly Client[]>();

  return Option.some(
    (yield* clients).filter((client) => client.monitor === output.value.id),
  );
}).pipe(Effect.withSpan("Overlay.mediaWindows"));

/** The media screen's view, as the shell has it. */
const currentView = Effect.gen(function* () {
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

/** Show the media screen one way, starting or stopping its mirror window. */
const applyView = Effect.fn("Overlay.applyView")(function* (view: OverlayView) {
  const executor = yield* CommandExecutor;

  if (view !== "tile") yield* stopMirror;

  yield* executor.run("omarchy-shell", [SHELL_TARGET, "media", view], {
    env: SHELL_ENV,
  });

  if (view !== "tile") return;

  const running = yield* executor.exitCode("systemctl", [
    "--user",
    "is-active",
    "--quiet",
    MIRROR_UNIT,
  ]);

  if (running !== 0)
    yield* executor.run("uwsm-app", [
      "-t",
      "service",
      "-u",
      MIRROR_UNIT,
      "--",
      "wl-mirror",
      MEDIA,
    ]);
});

/** Show the media screen if it's hidden, leaving any other view alone. */
const reveal = Effect.gen(function* () {
  if ((yield* currentView) === "hidden") yield* applyView("corner");
}).pipe(Effect.withSpan("Overlay.reveal"));

/**
 * Make a window fill the media screen, without the bar or gaps by default.
 * The media screen goes back to its own workspace first, since a numbered
 * one has been seen showing there instead, leaving the view empty. The app
 * isn't told it's full screen, so a browser shows no "press Esc" notice.
 */
const fillScreen = Effect.fn("Overlay.fillScreen")(function* (
  address: string,
  mode: "fullscreen" | "maximized",
) {
  const executor = yield* CommandExecutor;

  yield* executor.run("hyprctl", [
    "eval",
    `hl.get_monitor("${MEDIA}"):set_workspace({ workspace = "${WORKSPACE}" })`,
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
 * it and fill the screen with the newest one left.
 */
export const overlayClose = Effect.fn("Overlay.close")(function* (
  address: string | undefined,
) {
  const on = yield* mediaWindows;

  if (Option.isNone(on)) {
    yield* say("The media screen is already off.");

    return;
  }

  if (address) {
    if (!on.value.some((window) => window.address === address))
      return yield* fail(`${address} isn't on the media screen.`);

    yield* dispatch(`hl.dsp.window.close({ window = "address:${address}" })`);

    for (let attempt = 0; attempt < 20; attempt++) {
      if (!(yield* clients).some((client) => client.address === address)) break;

      yield* Effect.sleep(Duration.millis(100));
    }

    const newest = Option.getOrElse(yield* mediaWindows, () => []).at(-1);

    if (newest) yield* fillScreen(newest.address, "fullscreen");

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

  for (let attempt = 0; attempt < 30 && left.length > 0; attempt++) {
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
  yield* writeOpened({});
  yield* say("The media screen is off.");
});

/**
 * Show or hide the media screen. Turns it on, empty, when it's off, and off
 * when nothing is on it.
 */
export const overlayToggle = Effect.gen(function* () {
  const on = yield* mediaWindows;

  if (Option.isNone(on)) return yield* overlayOn;

  if (on.value.length === 0) return yield* overlayClose(undefined);

  const view = (yield* currentView) === "hidden" ? "corner" : "hidden";

  yield* applyView(view);
  yield* say(VIEW_MESSAGES[view]);
}).pipe(Effect.withSpan("Overlay.toggle"));

/**
 * Show the media screen in its corner, tiled, full screen, or not at all.
 * Without a view, step corner, tile, full screen.
 */
export const overlayView = Effect.fn("Overlay.view")(function* (
  requested: OverlayView | undefined,
) {
  if (Option.isNone(yield* findOutput(MEDIA))) {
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

  const view =
    requested ??
    STEPPED[(STEPPED.indexOf(current) + 1) % STEPPED.length] ??
    "corner";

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

/** Where a window moved off the media screen goes: a workspace's selector. */
const workspaceSelector = (workspace: { id: number; name: string }) =>
  workspace.name === String(workspace.id)
    ? String(workspace.id)
    : `name:${workspace.name}`;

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

  if (window.workspace.name === "overlay") {
    const all = yield* monitors;
    const taken = yield* readTakeover;

    const host =
      all.find(
        (monitor) => Option.isSome(taken) && monitor.name === taken.value.host,
      ) ?? all.find((monitor) => !isHiddenOutput(monitor.name));

    if (!host) return yield* fail("No real monitor to move it to.");

    yield* dispatch(
      `hl.dsp.window.fullscreen_state({ internal = 0, client = 0, window = "address:${window.address}" })`,
    ).pipe(Effect.ignore);
    yield* dispatch(
      `hl.dsp.window.move({ workspace = "${workspaceSelector(host.activeWorkspace)}", follow = false, window = "address:${window.address}" })`,
    );

    const newest = Option.getOrElse(yield* mediaWindows, () => []).at(-1);

    if (newest) yield* fillScreen(newest.address, "fullscreen");

    if (Option.isSome(taken)) yield* agentScreenGive;

    yield* dispatch(`hl.dsp.focus({ window = "address:${window.address}" })`);
    yield* say(`Moved ${window.title} back to ${host.name}.`);

    return;
  }

  yield* addOutput(MEDIA);
  yield* dispatch(
    `hl.dsp.window.move({ workspace = "${WORKSPACE}", follow = false, window = "address:${window.address}" })`,
  );
  yield* fillScreen(window.address, "fullscreen");
  yield* recordOpened(window, "you");
  yield* reveal;
  yield* say(`Moved ${window.title} onto the media screen.`);
}).pipe(Effect.withSpan("Overlay.move"));

/** How long a new window gets to appear, in tenths of a second. */
const LANDING_ATTEMPTS = 100;

/** Sites mpv plays through yt-dlp, rather than opening a browser window. */
const PLAYER_HOSTS = ["youtube.com", "youtu.be", "twitch.tv"];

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

const mpvCommand = (target: string) => [
  "mpv",
  "--force-window=immediate",
  "--keep-open=yes",
  "--",
  target,
];

/**
 * Launch something onto the media screen without it taking focus or
 * showing on your monitor, wait for its window, fill the screen with it,
 * record who opened it, show the media screen if it was hidden, and print
 * the window's address.
 */
const land = Effect.fn("Overlay.land")(function* (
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

  yield* fillScreen(
    window.address,
    landing.maximised ? "maximized" : "fullscreen",
  );
  yield* recordOpened(window, landing.by, landing.target);
  yield* reveal;
  yield* say(window.address);
});

/** Whether to play something in mpv or open it as a web app. */
const launchFor = Effect.fn("Overlay.launchFor")(function* (target: string) {
  const fs = yield* FileSystem.FileSystem;

  let path = resolve(target);

  if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
    const url = yield* Effect.try({
      try: () => new URL(target),
      catch: () => fail(`${target} isn't a link that can be opened.`),
    });

    if (url.protocol !== "file:") {
      const player = PLAYER_HOSTS.some(
        (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
      );

      return player
        ? { kind: "command" as const, command: mpvCommand(url.href) }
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
    ? { kind: "command" as const, command: mpvCommand(path) }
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
 * The MPRIS player to control: the front window's, or else the newest other
 * player on the media screen. Players are matched to windows by the process
 * that owns them on the session bus, since mpv's player name doesn't carry
 * its pid.
 */
const frontPlayer = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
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

  for (const window of candidates) {
    const player = owners.get(window.pid);

    if (player) return player;
  }

  return yield* fail(
    "Nothing on the media screen is playing anything to control.",
  );
}).pipe(Effect.withSpan("Overlay.frontPlayer"));

/** Play or pause what's in front on the media screen. */
export const overlayPlayPause = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const player = yield* frontPlayer;

  yield* executor.run("playerctl", ["--player", player, "play-pause"]);

  const status = (yield* executor.run("playerctl", [
    "--player",
    player,
    "status",
  ])).trim();

  yield* say(`${status}.`);
}).pipe(Effect.withSpan("Overlay.playPause"));

/** Turn what's in front on the media screen up or down a step. */
export const overlayVolume = Effect.fn("Overlay.volume")(function* (
  direction: "up" | "down",
) {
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

/** Bring the next window on the media screen to the front. */
export const overlayNext = Effect.gen(function* () {
  const on = Option.getOrElse(yield* mediaWindows, () => []);

  if (on.length < 2) {
    yield* say(
      on.length === 0
        ? "Nothing is on the media screen."
        : "Only one window is on the media screen.",
    );

    return;
  }

  const front = on.findIndex((window) => window.fullscreen > 0);
  const next = on[(front + 1) % on.length] ?? on[0];

  if (!next) return;

  yield* fillScreen(next.address, "fullscreen");
  yield* say(`${next.title} is in front.`);
}).pipe(Effect.withSpan("Overlay.next"));

/** Say whether the media screen is on, how it shows, and what's on it. */
export const overlayStatus = Effect.gen(function* () {
  const on = yield* mediaWindows;

  if (Option.isNone(on)) {
    yield* say("The media screen is off.");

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

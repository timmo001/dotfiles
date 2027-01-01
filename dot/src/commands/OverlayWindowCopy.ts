/**
 * `dot overlay copy` on a window with something to open again: a browser
 * window's page or a local mpv's file, opened on the media screen as
 * `dot overlay open` would, muted, leaving the original alone. While the
 * original's workspace shows, the media screen hides. Any other window has its
 * workspace copied as OverlayWorkspace.ts does, showing only that window.
 */
import { createConnection } from "node:net";
import { join, resolve } from "node:path";
import { Duration, Effect, Option, Queue, Schema } from "effect";
import { writeFileAtomic } from "../lib/atomicWrite.js";
import { acquireFileLock } from "../lib/fileLock.js";
import {
  type BrowserTab,
  type CopyClient,
  type CopyMonitor,
  isBrowser,
  isShown,
  pageAddress,
  type PlayerAddress,
  playerAddress,
} from "../lib/overlayCopy.js";
import { HOME_DIR } from "../lib/paths.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import {
  ActiveWindowSchema,
  dispatch,
  fail,
  findOutput,
  isHiddenOutput,
  MEDIA,
  notify,
  say,
} from "./AgentScreen.js";
import {
  awayFile,
  currentView,
  fillNewest,
  forgetVolume,
  isOverlayView,
  land,
  launchFor,
  openedFile,
  overlayClose,
  pagePlayer,
  playerOwners,
  readOpened,
  setPlayerMuted,
  showView,
  overlayCopyWorkspace,
  putWorkspaceBack,
  writeOpened,
} from "./Overlay.js";
import { readCopied } from "./OverlayWorkspace.js";
import {
  clients,
  copyViewFile,
  monitors,
  readText,
  remove,
  runtimeFile,
  socketDir,
  startUnit,
  systemctl,
  watchChanges,
} from "./OverlayCopy.js";

const UNIT = "dot-overlay-window-copy";

const stateFile = () => runtimeFile("dot-overlay-window-copy.json");

/** The copy last closed on purpose, so one still opening isn't a failure. */
const closedFile = () => runtimeFile("dot-overlay-window-copy-closed");

const State = Schema.fromJsonString(
  Schema.Struct({
    /** The window copied, or `""` once it has closed. */
    original: Schema.String,
    copy: Schema.String,
    /** A web page, muted by its tab rather than a player's volume. */
    page: Schema.Boolean,
    /** The copy's address when only its tab has it, to find the tab by. */
    url: Schema.optionalKey(Schema.String),
    /** Whether you had the media screen hidden when you asked for the copy. */
    wasHidden: Schema.Boolean,
    /** Whether hiding it muted it, so coming back gives the sound back. */
    sound: Schema.Boolean,
  }),
);

type State = typeof State.Type;

const readState = readText(stateFile()).pipe(
  Effect.map(Schema.decodeOption(State)),
);

const writeState = (state: State) =>
  Effect.sync(() => writeFileAtomic(stateFile(), JSON.stringify(state)));

/** The copy that's on, or nothing once its window has gone. */
const current = Effect.gen(function* () {
  const state = yield* readState;

  if (Option.isNone(state)) return state;

  return (yield* clients).some((client) => client.address === state.value.copy)
    ? state
    : Option.none<State>();
});

const MpvReply = Schema.fromJsonString(
  Schema.Struct({
    request_id: Schema.Finite,
    data: Schema.optionalKey(Schema.Unknown),
  }),
);

/** Some of an mpv's properties, over the socket mpv's dot script gives it. */
const mpvProperties = (pid: number, names: readonly string[]) =>
  Effect.callback<ReadonlyMap<string, unknown>>((resume) => {
    const socket = createConnection(join(socketDir(), `${pid}.sock`));
    const found = new Map<string, unknown>();
    let buffered = "";
    let left = names.length;

    const end = () => {
      socket.destroy();
      resume(Effect.succeed(found));
    };

    socket.setEncoding("utf8");
    socket.setTimeout(500, end);
    socket.on("error", end);
    socket.on("data", (chunk: string) => {
      const lines = (buffered + chunk).split("\n");
      buffered = lines.pop() ?? "";

      for (const line of lines) {
        const reply = Schema.decodeOption(MpvReply)(line);

        // Events arrive on the same socket
        if (Option.isNone(reply)) continue;

        const name = names[reply.value.request_id];

        if (name) found.set(name, reply.value.data);
        left -= 1;
      }

      if (left <= 0) end();
    });
    socket.write(
      names
        .map(
          (name, id) =>
            `${JSON.stringify({ command: ["get_property", name], request_id: id })}\n`,
        )
        .join(""),
    );
  });

const text = Schema.decodeUnknownOption(Schema.String);
const seconds = Schema.decodeUnknownOption(Schema.Finite);

const Tabs = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      title: Schema.String,
      url: Schema.String,
      active: Schema.Boolean,
    }),
  ),
);

/** Every tab, as the Relaunch As App extension records them. */
const readTabs = readText(
  join(
    process.env.XDG_STATE_HOME ?? join(HOME_DIR, ".local/state"),
    "browser-urls.json",
  ),
).pipe(
  Effect.map((text): readonly BrowserTab[] =>
    Option.getOrElse(Schema.decodeOption(Tabs)(text), () => []),
  ),
);

/** How far through its video a YouTube page is, when its player says. */
const pagePosition = Effect.fn("OverlayWindowCopy.pagePosition")(function* (
  window: CopyClient,
) {
  const executor = yield* CommandExecutor;
  const player = yield* pagePlayer(window);

  if (Option.isNone(player)) return undefined;

  const [position, length] = (yield* executor
    .run("playerctl", [
      "--player",
      player.value,
      "metadata",
      "--format",
      "{{position}} {{mpris:length}}",
    ])
    .pipe(Effect.orElseSucceed(() => "")))
    .trim()
    .split(" ")
    .map((value) => Number(value) / 1_000_000);

  // A live stream's length is made up, or none at all
  return position !== undefined &&
    length !== undefined &&
    length > 0 &&
    length < 12 * 60 * 60 &&
    position < length - 5
    ? Math.floor(position)
    : undefined;
});

/**
 * What a window shows that can be opened again, or nothing for a window that
 * only a picture can copy. Fails for a browser window whose address can't be
 * found, as a picture of one is not a copy of it.
 */
const sourceOf = Effect.fn("OverlayWindowCopy.sourceOf")(function* (
  window: CopyClient,
) {
  if (isBrowser(window.class)) {
    const address = pageAddress(window, yield* readTabs);

    if (!address)
      return yield* fail(
        `Couldn't find the address of ${window.title}, so it can't be opened on the media screen.`,
      );

    const position = yield* pagePosition(window);
    const player = playerAddress(address, position);

    return Option.some<PlayerAddress>(player);
  }

  if (window.class !== "mpv") return Option.none<PlayerAddress>();

  const properties = yield* mpvProperties(window.pid, [
    "path",
    "working-directory",
    "time-pos",
    "duration",
  ]);

  const path = text(properties.get("path"));
  const from = text(properties.get("working-directory"));
  const at = Option.getOrElse(seconds(properties.get("time-pos")), () => 0);
  const length = seconds(properties.get("duration"));
  // At its end there's nothing left to play from there
  const ending = Option.isSome(length) && at >= length.value - 5;

  if (Option.isNone(path) || Option.isNone(from))
    return Option.none<PlayerAddress>();

  return Option.some<PlayerAddress>({
    target: path.value.includes("://")
      ? path.value
      : resolve(from.value, path.value),
    ...(at > 5 && !ending && { start: Math.floor(at) }),
  });
});

const onMedia = Effect.gen(function* () {
  const media = yield* findOutput(MEDIA);

  return Option.isNone(media)
    ? []
    : (yield* clients).filter((client) => client.monitor === media.value.id);
});

const readAway = readText(awayFile()).pipe(
  Effect.map((view) =>
    isOverlayView(view) ? Option.some(view) : Option.none(),
  ),
);

/** Put the media screen back as it was before the copy hid it. */
const comeBack = Effect.gen(function* () {
  const view = yield* readAway;

  if (Option.isNone(view)) return;

  yield* remove(awayFile());

  if ((yield* currentView) === "hidden") yield* showView(view.value);
});

/** Close a copy's window on purpose. */
const closeCopy = (address: string) =>
  Effect.sync(() => writeFileAtomic(closedFile(), address)).pipe(
    Effect.andThen(
      dispatch(`hl.dsp.window.close({ window = "address:${address}" })`),
    ),
    Effect.ignore,
  );

/** Forget the copy, closing its window too when asked. */
const end = Effect.fn("OverlayWindowCopy.end")(function* (
  state: State,
  close: boolean,
) {
  if (close) {
    yield* closeCopy(state.copy);

    // Some apps, such as mpv, take a few seconds to go
    for (let attempt = 0; attempt < 50; attempt++) {
      if (!(yield* clients).some((client) => client.address === state.copy))
        break;

      yield* Effect.sleep(Duration.millis(100));
    }
  }

  // The shell only turns the media screen off once it has seen a window on it
  // for a second, so with nothing left, turn it off here
  if ((yield* onMedia).some((client) => client.address !== state.copy)) {
    yield* fillNewest(state.copy).pipe(Effect.ignore);

    // What you'd hidden before stays hidden
    if (!state.wasHidden) yield* comeBack;
  } else yield* overlayClose(undefined).pipe(Effect.ignore);

  yield* remove(awayFile());
  yield* remove(copyViewFile());
  yield* remove(stateFile());
});

const stopWindowCopy = Effect.gen(function* () {
  const state = yield* readState;

  if (Option.isNone(state)) return false;

  yield* systemctl("stop", UNIT).pipe(Effect.ignore);
  yield* end(state.value, true);

  return true;
});

/**
 * Open a window's page or file on the media screen, muted, and keep it in
 * step with the original. The media screen is hidden first, as you're on the
 * original's workspace, so the copy never flashes up over it.
 */
const open = Effect.fn("OverlayWindowCopy.open")(function* (
  window: CopyClient,
  source: PlayerAddress,
  previous: Option.Option<State>,
) {
  const message = `Opening ${window.title} on the media screen. It shows when you leave this workspace.`;

  yield* say(message);
  yield* notify("Media screen", message);
  // The old copy stays until the new one lands, so the media screen is never
  // left empty and turned off in between
  yield* systemctl("stop", UNIT).pipe(Effect.ignore);

  const planned = yield* launchFor(
    source.target,
    [
      "--volume=0",
      // The original's own saved position stays as it is
      "--no-resume-playback",
      "--save-position-on-quit=no",
      ...(source.start === undefined ? [] : [`--start=${source.start}`]),
    ],
    true,
  );

  // Twitch's player calls every tab "Twitch", so the copy's is given an
  // address no other tab has, to be muted by
  let url: string | undefined;

  if (
    planned.kind === "webapp" &&
    planned.url.startsWith("https://player.twitch.tv/")
  ) {
    const marked = new URL(planned.url);
    marked.searchParams.set("dot-copy", crypto.randomUUID());
    url = marked.href;
  }

  const launch = url === undefined ? planned : { kind: "webapp" as const, url };

  const view = yield* currentView;
  const marked = Option.isSome(yield* readAway);
  const media = Option.isSome(yield* findOutput(MEDIA));
  const wasHidden = media && view === "hidden" && !marked;

  // A tile stays where you put it, and shows the copy as it lands
  if (view !== "tile") {
    if (!marked)
      writeFileAtomic(awayFile(), view === "hidden" ? "corner" : view);

    if (view !== "hidden") yield* showView("hidden");
  }

  const landed = yield* land(launch, {
    by: "you",
    target: source.target,
    maximised: false,
    reveal: false,
  }).pipe(Effect.tapError(() => comeBack.pipe(Effect.ignore)));

  yield* remove(closedFile());

  if (Option.isSome(previous)) yield* closeCopy(previous.value.copy);

  const page = launch.kind === "webapp";
  let player = "";

  // mpv's player can take a moment to appear on the bus
  for (let attempt = 0; !page && !player && attempt < 30; attempt++) {
    player = (yield* playerOwners).get(landed.pid) ?? "";

    if (!player) yield* Effect.sleep(Duration.millis(100));
  }

  // Unmuting goes to full, not to what an earlier player of this name had
  if (player) yield* forgetVolume(player);

  const opened = yield* readOpened;
  const record = opened[landed.address];

  if (record)
    yield* writeOpened({
      ...opened,
      [landed.address]: {
        ...record,
        // The shell would take the original's player for the copy's by title
        mpris: player,
        ...(page && { muted: true }),
        ...(url !== undefined && { playerMuted: true }),
      },
    });

  yield* writeState({
    original: window.address,
    copy: landed.address,
    page,
    ...(url !== undefined && { url }),
    wasHidden,
    sound: false,
  });

  yield* systemctl("reset-failed", UNIT).pipe(Effect.ignore);
  yield* startUnit(UNIT, "Media screen window copy", "follow");

  return { address: landed.address, pid: landed.pid, page };
});

/** A stream takes some seconds, and mpv just quits when it can't play one. */
const waitForPlayback = Effect.fn("OverlayWindowCopy.waitForPlayback")(
  function* (
    copy: { readonly address: string; readonly pid: number },
    title: string,
  ) {
    for (let attempt = 0; attempt < 300; attempt++) {
      if (!(yield* clients).some((client) => client.address === copy.address)) {
        // A second press, or a newer copy, closed it
        if ((yield* readText(closedFile())) === copy.address) return;

        return yield* fail(`${title} closed before it started playing.`);
      }

      const time = yield* mpvProperties(copy.pid, ["time-pos"]);

      if (Option.isSome(seconds(time.get("time-pos")))) return;

      yield* Effect.sleep(Duration.millis(100));
    }
  },
);

/** `dot overlay copy`: copy the focused window, or end its copy. */
export const overlayWindowCopy = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  const copied = yield* Effect.scoped(
    Effect.gen(function* () {
      // A second press waits here, then finds what the first one started
      yield* acquireFileLock(runtimeFile("dot-overlay-window-copy.lock"), {
        wait: "15 seconds",
      });

      const active = yield* executor
        .run("hyprctl", ["-j", "activewindow"])
        .pipe(
          Effect.flatMap(
            Schema.decodeEffect(Schema.fromJsonString(ActiveWindowSchema)),
          ),
        );

      const window = (yield* clients).find(
        (client) => client.address === active.address,
      );

      const state = yield* current;

      if (
        window &&
        Option.isSome(state) &&
        (window.address === state.value.original ||
          window.address === state.value.copy)
      ) {
        yield* stopWindowCopy;
        yield* say("Closed the copy on the media screen.");

        return undefined;
      }

      const away = (yield* monitors).some(
        (monitor) =>
          monitor.id === window?.monitor && isHiddenOutput(monitor.name),
      );

      if (!window) return yield* fail("No window has focus to copy");

      if (away) return yield* fail("That window is already off your desk");

      const source = yield* sourceOf(window);

      if (Option.isNone(source)) {
        // Its workspace goes to the hidden screen, showing only it
        yield* stopWindowCopy;
        yield* overlayCopyWorkspace(window.address);

        return undefined;
      }

      // One copy at a time
      if (Option.isSome(yield* readCopied)) yield* putWorkspaceBack;

      return {
        ...(yield* open(window, source.value, state)),
        title: window.title,
      };
    }),
  );

  if (copied && !copied.page) yield* waitForPlayback(copied, copied.title);
}).pipe(
  // The keybind has no terminal, so say it where it can be seen
  Effect.tapError((error) => notify("Media screen", error.message)),
  Effect.withSpan("OverlayWindowCopy.copy"),
);

/** `dot overlay copy stop`: end whichever copy is on. */
export const overlayCopyStop = Effect.gen(function* () {
  yield* stopWindowCopy;
  yield* putWorkspaceBack;
}).pipe(Effect.withSpan("OverlayWindowCopy.stop"));

/**
 * `dot overlay copy workspace`: one copy at a time, so a window's ends first,
 * as ending it may turn the media screen off.
 */
export const overlayWorkspaceCopy = Effect.gen(function* () {
  yield* acquireFileLock(runtimeFile("dot-overlay-window-copy.lock"), {
    wait: "15 seconds",
  });

  const focused = (yield* monitors).find((monitor) => monitor.focused);
  const windows = yield* clients;

  // With nothing to copy it fails, so the window's copy stays
  if (
    windows.some(
      (client) => client.workspace.name === focused?.activeWorkspace.name,
    )
  )
    yield* stopWindowCopy;

  yield* overlayCopyWorkspace(undefined);
}).pipe(Effect.scoped, Effect.withSpan("OverlayWindowCopy.workspace"));

/**
 * Whether the original shows while the copy is in front, which is when the
 * media screen hides.
 */
const wantsAway = (
  state: State,
  windows: readonly CopyClient[],
  screens: readonly CopyMonitor[],
) => {
  const media = screens.find((monitor) => monitor.name === MEDIA);
  const on = windows.filter((client) => client.monitor === media?.id);
  const front = on.find((client) => client.fullscreen > 0) ?? on.at(-1);
  const original = windows.find((client) => client.address === state.original);

  return (
    original !== undefined &&
    front?.address === state.copy &&
    isShown(original, screens)
  );
};

/** Mute the copy while it's hidden, or give back the sound that took. */
const hush = Effect.fn("OverlayWindowCopy.hush")(function* (
  state: State,
  away: boolean,
) {
  const executor = yield* CommandExecutor;
  const opened = yield* readOpened;
  const record = opened[state.copy];

  if (!record || (!away && !state.sound)) return state;

  if (state.page) {
    const audible = record.muted === false;

    if (!away || audible)
      yield* writeOpened({
        ...opened,
        [state.copy]: { ...record, muted: away },
      });

    return { ...state, sound: away && audible };
  }

  if (!record.mpris) return state;

  const audible =
    Number(
      yield* executor
        .run("playerctl", ["--player", record.mpris, "volume"])
        .pipe(Effect.orElseSucceed(() => "0")),
    ) > 0;

  // Only where there's something to change
  if (away === audible)
    yield* setPlayerMuted(record.mpris, away).pipe(Effect.ignore);

  return { ...state, sound: away && audible };
});

/**
 * Ask the dot links extension to mute the copy's tab, or to let it go. It
 * finds the tab by the copy's own address, or else by title and size among
 * unfocused windows, so then nothing is asked while the copy has focus, or the
 * original could not be told from it.
 */
const mutePage = Effect.fn("OverlayWindowCopy.mutePage")(function* (
  state: State,
  windows: readonly CopyClient[],
) {
  const copy = windows.find((client) => client.address === state.copy);

  if (!copy) return;

  if ((yield* readOpened)[copy.address]?.muted !== true)
    return yield* remove(copyViewFile());

  const {
    address,
    title,
    size: [width, height],
  } = copy;

  const alike = windows.some(
    (client) =>
      client.address === state.original &&
      client.title === title &&
      client.size[0] === width &&
      client.size[1] === height,
  );

  if (state.url === undefined && (copy.focusHistoryID === 0 || alike)) return;

  writeFileAtomic(
    copyViewFile(),
    JSON.stringify({
      pid: process.pid,
      pages: [
        {
          address,
          title,
          width,
          height,
          ...(state.url !== undefined && { url: state.url }),
        },
      ],
    }),
  );
});

/**
 * `dot overlay copy follow`: keep the media screen's corner and full screen
 * views hidden while the original shows, until the copy goes. A tile stays.
 * Run by the dot-overlay-window-copy unit.
 */
export const overlayWindowCopyFollow = Effect.gen(function* () {
  const changed = yield* Queue.unbounded<string>();
  let watched: ReadonlySet<string> = new Set();
  // Asked for from the original's workspace, so it starts hidden
  let wasAway = true;
  let why = "start";

  yield* watchChanges(changed, () => watched, {
    files: [stateFile(), openedFile()],
    // The copy's tab is only muted while the copy hasn't got focus
    events: /^activewindowv2>>/,
  });

  while (why !== "end") {
    const read = yield* readState;

    if (Option.isNone(read)) break;

    let state = read.value;
    watched = new Set([state.copy]);

    const [windows, screens] = yield* Effect.all([clients, monitors], {
      concurrency: 2,
    });

    const media = screens.find((monitor) => monitor.name === MEDIA);
    const copy = windows.find((client) => client.address === state.copy);

    // Closed, or sent off the media screen
    if (!copy || copy.monitor !== media?.id) {
      yield* end(state, false);
      break;
    }

    if (
      state.original &&
      !windows.some((client) => client.address === state.original)
    ) {
      state = { ...state, original: "" };
      yield* writeState(state);
    }

    const away = wantsAway(state, windows, screens);

    if (away !== wasAway) {
      if (away) {
        const view = yield* currentView;

        // Only the corner and full screen views step aside
        if (view !== "hidden" && view !== "tile") {
          writeFileAtomic(awayFile(), view);
          yield* showView("hidden");
        }
      } else yield* comeBack;

      state = yield* hush(state, away);
      yield* writeState(state);
      wasAway = away;
    }

    if (state.page) yield* mutePage(state, windows);

    why = yield* Queue.take(changed);
    // Hyprland sends several events for one change
    yield* Effect.sleep("40 millis");

    if ((yield* Queue.clear(changed)).includes("end")) why = "end";
  }
}).pipe(Effect.scoped, Effect.withSpan("OverlayWindowCopy.follow"));

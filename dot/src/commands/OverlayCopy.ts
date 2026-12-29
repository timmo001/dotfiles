/**
 * `dot overlay copy`: a live, muted copy of one window or one workspace on the
 * media screen's spot while you're elsewhere. `run` keeps it going as the
 * dot-overlay-copy user unit, with Quickshell drawing it outside the Omarchy
 * shell, so a crash while capturing takes nothing else with it. `release` puts
 * the sound back, and the unit runs it however it ends.
 */

import { createConnection } from "node:net";
import { basename, dirname, join } from "node:path";
import {
  Cause,
  Effect,
  FileSystem,
  Option,
  Queue,
  Schema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { writeFileAtomic } from "../lib/atomicWrite.js";
import {
  type CopyClient,
  copiedClients,
  copiedPages,
  type CopyLayout,
  type CopyPage,
  type Rect,
  type CopyStream,
  type CopyTarget,
  planCopy,
  streamsToMute,
} from "../lib/overlayCopy.js";
import { HOME_DIR } from "../lib/paths.js";
import { acquireFileLock } from "../lib/fileLock.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { fail, isHiddenOutput, notify, say } from "./AgentScreen.js";

const UNIT = "dot-overlay-copy";

const runtimeFile = (name: string) =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", name);

/** What to copy; written by the command, read by the unit. */
const targetFile = () => runtimeFile("dot-overlay-copy.json");

/** The copy as it is now; read by Quickshell and the native messaging host. */
export const copyViewFile = () => runtimeFile("dot-overlay-copy-view.json");

/** The streams silenced, so they can be given their sound back. */
const mutedFile = () => runtimeFile("dot-overlay-copy-muted.json");

const Pair = Schema.Tuple([Schema.Finite, Schema.Finite]);
const Workspace = Schema.Struct({ id: Schema.Finite });

const Clients = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      address: Schema.String,
      class: Schema.String,
      pid: Schema.Finite,
      title: Schema.String,
      mapped: Schema.Boolean,
      hidden: Schema.Boolean,
      floating: Schema.Boolean,
      pinned: Schema.Boolean,
      fullscreen: Schema.Finite,
      focusHistoryID: Schema.Finite,
      monitor: Schema.Finite,
      workspace: Workspace,
      at: Pair,
      size: Pair,
    }),
  ),
);

const Monitors = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.Finite,
      name: Schema.String,
      x: Schema.Finite,
      y: Schema.Finite,
      width: Schema.Finite,
      height: Schema.Finite,
      scale: Schema.Finite,
      transform: Schema.Finite,
      focused: Schema.Boolean,
      reserved: Schema.Array(Schema.Finite),
      activeWorkspace: Workspace,
      // Without an id while none is open
      specialWorkspace: Schema.Struct({
        id: Schema.optionalKey(Schema.Finite),
      }),
    }),
  ),
);

const Layers = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      levels: Schema.Record(
        Schema.String,
        Schema.Array(
          Schema.Struct({
            x: Schema.Finite,
            y: Schema.Finite,
            w: Schema.Finite,
            h: Schema.Finite,
            namespace: Schema.String,
          }),
        ),
      ),
    }),
  ),
);

const Target = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("window"),
      address: Schema.String,
    }),
    Schema.Struct({ kind: Schema.Literal("workspace"), id: Schema.Finite }),
  ]),
);

const Muted = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ id: Schema.Finite, serial: Schema.Finite })),
);

const Props = Schema.Struct({
  "object.serial": Schema.optionalKey(Schema.Finite),
  "media.class": Schema.optionalKey(Schema.String),
  "client.id": Schema.optionalKey(Schema.Finite),
  "application.process.id": Schema.optionalKey(
    Schema.Union([Schema.Finite, Schema.FiniteFromString]),
  ),
});

const PipeWire = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.Finite,
      info: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            props: Schema.optionalKey(Schema.Unknown),
            params: Schema.optionalKey(
              Schema.Struct({
                Props: Schema.optionalKey(Schema.Array(Schema.Unknown)),
              }),
            ),
          }),
        ),
      ),
    }),
  ),
);

const StreamParams = Schema.Struct({
  mute: Schema.optionalKey(Schema.Boolean),
  channelVolumes: Schema.optionalKey(Schema.Array(Schema.Finite)),
});

const hyprctl = Effect.fn("OverlayCopy.hyprctl")(function* (query: string) {
  const executor = yield* CommandExecutor;

  return yield* executor.run("hyprctl", ["-j", query]);
});

const clients = hyprctl("clients").pipe(
  Effect.flatMap(Schema.decodeEffect(Clients)),
);

const monitors = hyprctl("monitors").pipe(
  Effect.flatMap(Schema.decodeEffect(Monitors)),
);

const View = Schema.fromJsonString(
  Schema.Struct({
    pid: Schema.Finite,
    shown: Schema.Boolean,
    screen: Schema.String,
    box: Schema.Struct({
      x: Schema.Finite,
      y: Schema.Finite,
      w: Schema.Finite,
      h: Schema.Finite,
    }),
    pages: Schema.Array(
      Schema.Struct({
        title: Schema.String,
        width: Schema.Finite,
        height: Schema.Finite,
      }),
    ),
    forced: Schema.Array(Schema.Finite),
  }),
);

/** A file's text, or `""` while there is none. */
const readText = Effect.fn("OverlayCopy.readText")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""));
});

const readTarget = readText(targetFile()).pipe(
  Effect.map(Schema.decodeOption(Target)),
);

const readView = Effect.suspend(() => readText(copyViewFile())).pipe(
  Effect.map(Schema.decodeOption(View)),
);

const remove = Effect.fn("OverlayCopy.remove")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.remove(path, { force: true }).pipe(Effect.ignore);
});

const stateDir = () =>
  join(process.env.XDG_STATE_HOME ?? join(HOME_DIR, ".local", "state"), "dot");

const configDir = () =>
  process.env.XDG_CONFIG_HOME ?? join(HOME_DIR, ".config");

const Saved = Schema.fromJsonString(
  Schema.Struct({
    media: Schema.optionalKey(Schema.String),
    sizes: Schema.optionalKey(
      Schema.Struct({ media: Schema.optionalKey(Schema.Finite) }),
    ),
    opacities: Schema.optionalKey(
      Schema.Struct({ media: Schema.optionalKey(Schema.Finite) }),
    ),
    paddings: Schema.optionalKey(
      Schema.Struct({ media: Schema.optionalKey(Schema.Finite) }),
    ),
    borders: Schema.optionalKey(
      Schema.Struct({
        media: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      }),
    ),
  }),
);

const Entry = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  overlayOutput: Schema.optionalKey(Schema.String),
});

const Bar = Schema.fromJsonString(
  Schema.Struct({
    bar: Schema.Struct({
      layout: Schema.Record(
        Schema.String,
        Schema.Array(Schema.Union([Entry, Schema.String])),
      ),
    }),
  }),
);

/** The media screen's place and look, as its shell plugin saved them. */
const readLayout = Effect.gen(function* () {
  const saved = Option.getOrElse(
    Schema.decodeOption(Saved)(
      yield* readText(join(stateDir(), "overlays.json")),
    ),
    (): typeof Saved.Type => ({}),
  );

  const shell = Schema.decodeOption(Bar)(
    yield* readText(join(configDir(), "omarchy", "shell.json")),
  );

  const pinned = Option.isNone(shell)
    ? ""
    : (Object.values(shell.value.bar.layout)
        .flat()
        .flatMap((entry) =>
          Schema.is(Entry)(entry) && entry.id === "timmo.agent-screen"
            ? [entry.overlayOutput?.trim() ?? ""]
            : [],
        )[0] ?? "");

  const theme = yield* readText(
    join(configDir(), "omarchy", "current", "theme", "colors.toml"),
  );

  return {
    layout: {
      place: saved.media ?? "bottom-left",
      size: saved.sizes?.media ?? 24,
      opacity: (saved.opacities?.media ?? 80) / 100,
      padding: saved.paddings?.media ?? 24,
      pinned,
    } satisfies CopyLayout,
    border: saved.borders?.media ?? 2,
    colour: /^foreground\s*=\s*"(#[0-9a-fA-F]{6})"/m.exec(theme)?.[1],
  };
}).pipe(Effect.withSpan("OverlayCopy.readLayout"));

/** The media screen's own views, by monitor, to stay clear of. */
const mediaViews = Effect.fn("OverlayCopy.mediaViews")(function* (
  all: readonly {
    readonly name: string;
    readonly x: number;
    readonly y: number;
  }[],
) {
  const layers = yield* hyprctl("layers").pipe(
    Effect.flatMap(Schema.decodeEffect(Layers)),
  );

  return new Map<string, readonly Rect[]>(
    all.map((monitor) => [
      monitor.name,
      Object.values(layers[monitor.name]?.levels ?? {})
        .flat()
        .filter((layer) => layer.namespace.startsWith("timmo-agent-screen"))
        .map((layer) => ({
          x: layer.x - monitor.x,
          y: layer.y - monitor.y,
          w: layer.w,
          h: layer.h,
        })),
    ]),
  );
});

/** A process and its parents, nearest first. */
const lineage = Effect.fn("OverlayCopy.lineage")(function* (pid: number) {
  const pids: number[] = [];

  for (let next = pid; next > 1 && !pids.includes(next);) {
    pids.push(next);
    const stat = yield* readText(`/proc/${next}/stat`);

    next = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1] ?? 0);
  }

  return pids;
});

const playing = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  const objects = yield* executor
    .run("pw-dump", ["-N"])
    .pipe(Effect.flatMap(Schema.decodeEffect(PipeWire)));

  const props = new Map(
    objects.flatMap((object) =>
      Option.match(
        Schema.decodeUnknownOption(Props)(object.info?.props ?? {}),
        {
          onNone: () => [],
          onSome: (value) => [[object.id, value] as const],
        },
      ),
    ),
  );

  const found = yield* Effect.forEach(
    objects,
    Effect.fnUntraced(function* (object) {
      const own = props.get(object.id);
      const serial = own?.["object.serial"];

      if (own?.["media.class"] !== "Stream/Output/Audio" || !serial) return [];

      const pid =
        own["application.process.id"] ??
        props.get(own["client.id"] ?? -1)?.["application.process.id"];

      const params = Option.getOrElse(
        Schema.decodeUnknownOption(StreamParams)(
          object.info?.params?.Props?.[0],
        ),
        (): typeof StreamParams.Type => ({}),
      );

      return [
        {
          id: object.id,
          serial,
          pids: pid === undefined ? [] : yield* lineage(pid),
          muted: params.mute === true,
          volumes: params.channelVolumes ?? [],
        },
      ];
    }),
  );

  return found.flat() satisfies readonly CopyStream[];
}).pipe(Effect.withSpan("OverlayCopy.playing"));

const setParams = Effect.fn("OverlayCopy.setParams")(function* (
  id: number,
  params:
    | { readonly softMute: boolean }
    | { readonly mute: boolean; readonly channelVolumes?: readonly number[] },
) {
  const executor = yield* CommandExecutor;

  yield* executor.run("pw-cli", [
    "set-param",
    String(id),
    "Props",
    JSON.stringify(params),
  ]);
});

const readMuted = readText(mutedFile()).pipe(
  Effect.map((text) =>
    Option.getOrElse(
      Schema.decodeOption(Muted)(text),
      (): typeof Muted.Type => [],
    ),
  ),
);

/**
 * Silence exactly these streams, and give the rest we silenced their sound
 * back. `softMute` rather than `mute`: WirePlumber remembers `mute` for the
 * program's next stream, which a closed window or a crash would leave silent.
 * Setting the volume again afterwards leaves soft volume, which starts at
 * full.
 */
const setMuted = Effect.fn("OverlayCopy.setMuted")(function* (
  wanted: (streams: readonly CopyStream[]) => readonly CopyStream[],
) {
  const before = yield* readMuted;
  const streams = yield* playing;
  const ours = new Set(before.map((entry) => entry.serial));
  const chosen = wanted(streams);
  const keep = new Set(chosen.map((stream) => stream.serial));
  const listed = chosen.map(({ id, serial }) => ({ id, serial }));

  // Written before muting, so a death in between still gets released
  writeFileAtomic(
    mutedFile(),
    JSON.stringify([
      ...listed,
      ...before.filter((entry) => !keep.has(entry.serial)),
    ]),
  );

  for (const stream of chosen)
    if (!ours.has(stream.serial))
      yield* setParams(stream.id, { softMute: true }).pipe(Effect.ignore);

  for (const stream of streams)
    if (ours.has(stream.serial) && !keep.has(stream.serial)) {
      yield* setParams(stream.id, { softMute: false }).pipe(Effect.ignore);
      yield* setParams(stream.id, {
        mute: stream.muted,
        // A stream on its way out can report none
        ...(stream.volumes.length > 0 && { channelVolumes: stream.volumes }),
      }).pipe(Effect.ignore);
    }

  writeFileAtomic(mutedFile(), JSON.stringify(listed));
});

/** Where mpv/scripts/dot-media-copy.lua puts each mpv's socket, by its pid. */
const socketDir = () => runtimeFile("dot-mpv");

/** Removes the sockets killed mpvs left behind. */
const dropDeadSockets = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  for (const name of yield* fs.readDirectory(socketDir())) {
    const pid = /^(\d+)\.sock$/.exec(name)?.[1];

    if (pid && !(yield* fs.exists(`/proc/${pid}`)))
      yield* fs.remove(join(socketDir(), name), { force: true });
  }
}).pipe(Effect.ignore);

/**
 * Whether an mpv with its dot socket draws while hidden. Anything without one
 * is left as it is.
 */
const forceRender = Effect.fn("OverlayCopy.forceRender")(function* (
  pid: number,
  on: boolean,
) {
  yield* Effect.callback<void>((resume) => {
    const socket = createConnection(join(socketDir(), `${pid}.sock`));

    const end = () => {
      socket.destroy();
      resume(Effect.void);
    };

    socket.on("error", end);
    socket.on("data", end);
    socket.setTimeout(500, end);
    socket.write(
      `${JSON.stringify({ command: ["set_property", "force-render", on] })}\n`,
    );
  });
});

const forced = readView.pipe(
  Effect.map(Option.match({ onNone: () => [], onSome: (view) => view.forced })),
);

/** `dot overlay copy release`: the sound back and nothing on show. */
export const overlayCopyRelease = Effect.gen(function* () {
  for (const pid of yield* forced) yield* forceRender(pid, false);

  yield* remove(copyViewFile());

  if ((yield* readMuted).length > 0) yield* setMuted(() => []);
}).pipe(Effect.withSpan("OverlayCopy.release"));

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/**
 * The browser windows to mute, sent each time they change until `input`
 * closes, for the dot links extension. None once the copy's process has gone,
 * however it ended.
 */
export const followCopiedPages = Effect.fn("OverlayCopy.followPages")(
  function* (
    input: NodeJS.ReadableStream,
    send: (pages: readonly CopyPage[]) => void,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const changed = yield* Queue.unbounded<void>();
    const name = basename(copyViewFile());

    yield* fs.watch(dirname(copyViewFile())).pipe(
      Stream.filter((event) => basename(event.path) === name),
      Stream.runForEach(() => Queue.offer(changed, undefined)),
      Effect.forkScoped,
    );

    const follow = Effect.gen(function* () {
      let sent = "";

      while (true) {
        const view = yield* readView;

        const pages =
          Option.isSome(view) && alive(view.value.pid) ? view.value.pages : [];

        const next = JSON.stringify(pages);

        if (next !== sent) send(pages);
        sent = next;

        // A process that dies can't say so, so look while anything is muted
        yield* pages.length > 0
          ? Queue.take(changed).pipe(Effect.timeoutOption("2 seconds"))
          : Queue.take(changed);
      }
    });

    const closed = Effect.callback<void>((resume) => {
      const end = () => resume(Effect.void);

      input.on("end", end);
      input.on("close", end);
      input.on("error", end);
      input.resume();

      return Effect.sync(() => input.pause());
    });

    yield* Effect.raceFirst(closed, follow);
  },
  Effect.scoped,
);

const EVENTS =
  /^(workspacev2|focusedmonv2|activespecial|moveworkspacev2|openwindow|closewindow|movewindowv2|changefloatingmode|fullscreen|pin|openlayer|closelayer|monitoraddedv2|monitorremovedv2|configreloaded|togglegroup|moveintogroup|moveoutofgroup)>>/;

/** Anything that may change what the copy shows or what it mutes. */
const watchChanges = Effect.fn("OverlayCopy.watchChanges")(function* (
  changed: Queue.Queue<string>,
  watched: () => ReadonlySet<string>,
) {
  const signature = process.env.HYPRLAND_INSTANCE_SIGNATURE;

  if (!signature) return yield* fail("Not in a Hyprland session");

  const offer = (why: string) => Queue.offerUnsafe(changed, why);

  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const socket = createConnection(
        runtimeFile(join("hypr", signature, ".socket2.sock")),
      );

      let buffered = "";

      socket.setEncoding("utf8");
      socket.on("data", (chunk: string) => {
        const lines = (buffered + chunk).split("\n");
        buffered = lines.pop() ?? "";

        for (const line of lines) {
          // Only a copied window's title matters, and terminals change theirs often
          if (
            EVENTS.test(line) ||
            (line.startsWith("windowtitlev2>>") &&
              watched().has(`0x${line.slice(15).split(",")[0]}`))
          )
            offer("hyprland");
        }
      });
      // Hyprland has gone, and the copy with it
      socket.on("close", () => offer("end"));
      socket.on("error", () => offer("end"));

      return socket;
    }),
    (socket) =>
      Effect.sync(() => {
        socket.removeAllListeners("close");
        socket.destroy();
      }),
  );

  const fs = yield* FileSystem.FileSystem;

  for (const file of [targetFile(), join(stateDir(), "overlays.json")])
    yield* fs.watch(dirname(file)).pipe(
      Stream.filter((event) => basename(event.path) === basename(file)),
      Stream.runForEach(() => Queue.offer(changed, "file")),
      Effect.ignore,
      Effect.forkScoped,
    );
});

/** Draws the copy, started again if Hyprland ends it for capturing a window that closed. */
const draw = Effect.fn("OverlayCopy.draw")(function* (
  changed: Queue.Queue<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  let ends: number[] = [];

  while (true) {
    const code = yield* spawner
      .exitCode(
        ChildProcess.make(
          "qs",
          ["-p", join(configDir(), "quickshell", "timmo.media-copy")],
          { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
        ),
      )
      .pipe(Effect.orElseSucceed(() => -1));

    const now = Date.now();
    ends = [...ends.filter((end) => now - end < 10_000), now];
    yield* say(`Quickshell ended (${code}), starting it again`);

    if (ends.length > 5) break;
  }

  Queue.offerUnsafe(changed, "end");
});

/**
 * `dot overlay copy run`: keep the copy and its muting matching what Hyprland
 * shows until there is nothing to copy. Run by the dot-overlay-copy unit.
 */
export const overlayCopyRun = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const changed = yield* Queue.unbounded<string>();
  let watched: ReadonlySet<string> = new Set();
  let written = "";

  yield* dropDeadSockets;
  yield* watchChanges(changed, () => watched);
  yield* Effect.addFinalizer(() => overlayCopyRelease.pipe(Effect.ignore));
  yield* Effect.forkScoped(draw(changed));

  // A program can start playing while its copy shows, with no window event
  yield* Effect.forkScoped(
    Effect.scoped(
      Effect.gen(function* () {
        const listener = yield* spawner.spawn(
          ChildProcess.make("pactl", ["subscribe"], {
            stdin: "ignore",
            stderr: "ignore",
          }),
        );

        yield* listener.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.filter((line) => line.includes("'new' on sink-input")),
          Stream.runForEach(() => Queue.offer(changed, "sound")),
        );
      }),
    ).pipe(Effect.ignore),
  );

  let why = "start";

  while (why !== "end") {
    const target = yield* readTarget;

    if (Option.isNone(target)) break;

    const [windows, screens] = yield* Effect.all([clients, monitors], {
      concurrency: 2,
    });

    const { layout, border, colour } = yield* readLayout;
    const views = yield* mediaViews(screens);
    const plan = planCopy(target.value, windows, screens, layout, views);

    if (!plan) {
      // Nothing left to copy, so nothing to come back to
      yield* remove(targetFile());
      break;
    }

    const copied = copiedClients(target.value, windows);
    watched = new Set(copied.map((client) => client.address));
    const drawing = plan.shown ? copied.map((client) => client.pid) : [];

    for (const pid of (yield* forced).filter((pid) => !drawing.includes(pid)))
      yield* forceRender(pid, false);

    const view = JSON.stringify({
      pid: process.pid,
      ...plan,
      opacity: layout.opacity,
      border,
      colour,
      pages: plan.shown ? copiedPages(copied) : [],
      forced: drawing,
    });

    if (view !== written) writeFileAtomic(copyViewFile(), view);
    written = view;

    for (const pid of drawing) yield* forceRender(pid, true);

    yield* setMuted((streams) =>
      plan.shown ? streamsToMute(copied, windows, streams) : [],
    ).pipe(
      Effect.catchCause((cause) =>
        say(`Couldn't mute: ${Cause.pretty(cause)}`),
      ),
    );

    why = yield* Queue.take(changed);
    // Hyprland sends several events for one change
    yield* Effect.sleep("40 millis");

    if ((yield* Queue.clear(changed)).includes("end")) why = "end";
  }
}).pipe(Effect.scoped, Effect.withSpan("OverlayCopy.run"));

const systemctl = Effect.fn("OverlayCopy.systemctl")(function* (
  ...args: string[]
) {
  const executor = yield* CommandExecutor;

  return yield* executor.run("systemctl", ["--user", ...args]);
});

const running = systemctl("is-active", "--quiet", UNIT).pipe(
  Effect.as(true),
  Effect.orElseSucceed(() => false),
);

/** `dot overlay copy stop`: end the copy and give the sound back. */
export const overlayCopyStop = Effect.gen(function* () {
  yield* remove(targetFile());
  yield* systemctl("stop", UNIT).pipe(Effect.ignore);
  yield* overlayCopyRelease.pipe(Effect.ignore);
}).pipe(Effect.withSpan("OverlayCopy.stop"));

const start = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const dot = process.execPath;

  yield* systemctl("reset-failed", UNIT).pipe(Effect.ignore);
  yield* executor.run("systemd-run", [
    "--user",
    "--quiet",
    "--collect",
    `--unit=${UNIT}`,
    "--description=Media screen copy",
    "--property=PartOf=graphical-session.target",
    "--property=Restart=on-failure",
    "--property=RestartSec=200ms",
    `--property=ExecStopPost="${dot}" overlay copy release`,
    ...["HYPRLAND_INSTANCE_SIGNATURE", "WAYLAND_DISPLAY", "PATH"].map(
      (name) => `--setenv=${name}`,
    ),
    "--",
    dot,
    "overlay",
    "copy",
    "run",
  ]);
}).pipe(Effect.withSpan("OverlayCopy.start"));

/** Whether the pointer is on the copy while it shows. */
const pointedAt = Effect.gen(function* () {
  const view = yield* readView;

  if (Option.isNone(view) || !view.value.shown) return false;

  const cursor = yield* hyprctl("cursorpos").pipe(
    Effect.flatMap(
      Schema.decodeEffect(
        Schema.fromJsonString(
          Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
        ),
      ),
    ),
  );

  const monitor = (yield* monitors).find(
    ({ name }) => name === view.value.screen,
  );

  const { box } = view.value;

  if (!monitor) return false;

  const x = cursor.x - monitor.x - box.x;
  const y = cursor.y - monitor.y - box.y;

  return x >= 0 && y >= 0 && x < box.w && y < box.h;
}).pipe(Effect.withSpan("OverlayCopy.pointedAt"));

const toggle = Effect.fn("OverlayCopy.toggle")(function* (
  next: CopyTarget,
  what: string,
) {
  // A second press waits here, then finds what the first one started
  yield* acquireFileLock(runtimeFile("dot-overlay-copy.lock"), {
    wait: "5 seconds",
  });

  const current = yield* readTarget;
  const active = yield* running;

  if (
    active &&
    Option.isSome(current) &&
    (JSON.stringify(current.value) === JSON.stringify(next) ||
      (current.value.kind === next.kind && (yield* pointedAt)))
  ) {
    yield* overlayCopyStop;
    yield* say("Stopped the copy.");

    return;
  }

  writeFileAtomic(targetFile(), JSON.stringify(next));

  if (!active) yield* start;

  const message = `Copying ${what}; it shows when you leave.`;

  yield* say(message);
  yield* notify("Media screen", message);
}, Effect.scoped);

/** `dot overlay copy`: copy the focused window, or end its copy. */
export const overlayCopyWindow = Effect.gen(function* () {
  const active = yield* hyprctl("activewindow").pipe(
    Effect.flatMap(
      Schema.decodeEffect(
        Schema.fromJsonString(
          Schema.Struct({ address: Schema.optionalKey(Schema.String) }),
        ),
      ),
    ),
  );

  const window = (yield* clients).find(
    (client) => client.address === active.address,
  );

  const hidden = (yield* monitors).some(
    (monitor) => monitor.id === window?.monitor && isHiddenOutput(monitor.name),
  );

  // Pressing it over an empty workspace, on the copy, still ends it
  if (!window && (yield* running) && (yield* pointedAt))
    return yield* overlayCopyStop;

  if (!window) return yield* fail("No window has focus to copy");

  if (hidden) return yield* fail("That window is already off your desk");

  yield* toggle({ kind: "window", address: window.address }, window.title);
}).pipe(Effect.withSpan("OverlayCopy.window"));

/** `dot overlay copy workspace`: copy the focused workspace, or end its copy. */
export const overlayCopyWorkspace = Effect.gen(function* () {
  const all: readonly CopyClient[] = yield* clients;
  const focused = (yield* monitors).find((monitor) => monitor.focused);

  if (!focused || isHiddenOutput(focused.name))
    return yield* fail("No workspace of yours has focus");

  const id = focused.activeWorkspace.id;
  const current = yield* readTarget;

  const ours =
    Option.isSome(current) &&
    current.value.kind === "workspace" &&
    current.value.id === id;

  if (!ours && copiedClients({ kind: "workspace", id }, all).length === 0) {
    if ((yield* running) && (yield* pointedAt)) return yield* overlayCopyStop;

    return yield* fail("This workspace has no windows to copy");
  }

  yield* toggle({ kind: "workspace", id }, `workspace ${id}`);
}).pipe(Effect.withSpan("OverlayCopy.workspace"));

/** The copy's line in `dot overlay status`. */
export const overlayCopyStatus = Effect.gen(function* () {
  const target = yield* readTarget;

  if (Option.isNone(target) || !(yield* running)) return;

  const view = yield* readView;

  const what =
    target.value.kind === "window"
      ? `window ${target.value.address}`
      : `workspace ${target.value.id}`;

  yield* say(
    `A copy of ${what} is on, ${
      Option.isSome(view) && view.value.shown
        ? "shown"
        : "hidden while you're on it"
    }.`,
  );
}).pipe(Effect.withSpan("OverlayCopy.status"));

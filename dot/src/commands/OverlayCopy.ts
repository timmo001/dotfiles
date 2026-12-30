/**
 * What `dot overlay copy` needs around a window it opens again: the windows and
 * monitors as Hyprland has them, its user unit, the changes it follows, and the
 * browser tab it asks the dot links extension to mute.
 */

import { createConnection } from "node:net";
import { basename, dirname, join } from "node:path";
import { Effect, FileSystem, Option, Queue, Schema, Stream } from "effect";
import type { CopyPage } from "../lib/overlayCopy.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { ClientSchema, fail, MonitorSchema } from "./AgentScreen.js";

export const runtimeFile = (name: string) =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", name);

/** The tab to mute, as it is now; read by the native messaging host. */
export const copyViewFile = () => runtimeFile("dot-overlay-copy-view.json");

const Clients = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      ...ClientSchema.fields,
      pinned: Schema.Boolean,
      focusHistoryID: Schema.Finite,
      size: Schema.Tuple([Schema.Finite, Schema.Finite]),
    }),
  ),
);

const Monitors = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      ...MonitorSchema.fields,
      // Empty while none is open
      specialWorkspace: MonitorSchema.fields.activeWorkspace,
    }),
  ),
);

const hyprctl = Effect.fn("OverlayCopy.hyprctl")(function* (query: string) {
  const executor = yield* CommandExecutor;

  return yield* executor.run("hyprctl", ["-j", query]);
});

export const clients = hyprctl("clients").pipe(
  Effect.flatMap(Schema.decodeEffect(Clients)),
);

export const monitors = hyprctl("monitors").pipe(
  Effect.flatMap(Schema.decodeEffect(Monitors)),
);

const Page = Schema.Struct({
  address: Schema.String,
  title: Schema.String,
  width: Schema.Finite,
  height: Schema.Finite,
  url: Schema.optionalKey(Schema.String),
});

const View = Schema.fromJsonString(
  Schema.Struct({
    pid: Schema.Finite,
    pages: Schema.Array(Page),
  }),
);

/** A file's text, or `""` while there is none. */
export const readText = Effect.fn("OverlayCopy.readText")(function* (
  path: string,
) {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(path).pipe(Effect.orElseSucceed(() => ""));
});

const readView = Effect.suspend(() => readText(copyViewFile())).pipe(
  Effect.map(Schema.decodeOption(View)),
);

export const remove = Effect.fn("OverlayCopy.remove")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;

  yield* fs.remove(path, { force: true }).pipe(Effect.ignore);
});

/** Where mpv/scripts/dot-media-copy.lua puts each mpv's socket, by its pid. */
export const socketDir = () => runtimeFile("dot-mpv");

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/**
 * The browser windows to mute, sent each time they change until `input` closes,
 * for the dot links extension. None while the copy's process isn't running.
 */
export const followCopiedPages = Effect.fn("OverlayCopy.followPages")(
  function* (
    input: NodeJS.ReadableStream,
    send: (message: { readonly pages: readonly CopyPage[] }) => void,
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
        const live = Option.isSome(view) && alive(view.value.pid);
        const message = { pages: live ? view.value.pages : [] };
        const next = JSON.stringify(message);

        if (next !== sent) send(message);
        sent = next;

        yield* Queue.take(changed);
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
  /^(workspacev2|focusedmonv2|activespecial|moveworkspacev2|openwindow|closewindow|movewindowv2|changefloatingmode|fullscreen|pin|monitoraddedv2|monitorremovedv2|configreloaded|togglegroup|moveintogroup|moveoutofgroup)>>/;

/** Anything that may change what the copy does. */
export const watchChanges = Effect.fn("OverlayCopy.watchChanges")(function* (
  changed: Queue.Queue<string>,
  watched: () => ReadonlySet<string>,
  also: { readonly files: readonly string[]; readonly events: RegExp },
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
            also.events.test(line) ||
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

  for (const file of also.files)
    yield* fs.watch(dirname(file)).pipe(
      Stream.filter((event) => basename(event.path) === basename(file)),
      Stream.runForEach(() => Queue.offer(changed, "file")),
      Effect.ignore,
      Effect.forkScoped,
    );
});

export const systemctl = Effect.fn("OverlayCopy.systemctl")(function* (
  ...args: string[]
) {
  const executor = yield* CommandExecutor;

  return yield* executor.run("systemctl", ["--user", ...args]);
});

/** Start a copy's unit, running `dot overlay copy <command>`. */
export const startUnit = Effect.fn("OverlayCopy.startUnit")(function* (
  unit: string,
  description: string,
  command: string,
) {
  const executor = yield* CommandExecutor;
  const dot = process.execPath;

  yield* systemctl("reset-failed", unit).pipe(Effect.ignore);
  yield* executor.run("systemd-run", [
    "--user",
    "--quiet",
    "--collect",
    `--unit=${unit}`,
    `--description=${description}`,
    "--property=PartOf=graphical-session.target",
    "--property=Restart=on-failure",
    "--property=RestartSec=200ms",
    ...["HYPRLAND_INSTANCE_SIGNATURE", "WAYLAND_DISPLAY", "PATH"].map(
      (name) => `--setenv=${name}`,
    ),
    "--",
    dot,
    "overlay",
    "copy",
    command,
  ]);
});

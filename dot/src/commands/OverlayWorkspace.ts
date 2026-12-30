/**
 * A workspace copied to the media screen (dot overlay copy workspace). The
 * moving is all done inside Hyprland, by hypr/lib/media-workspace.lua: this
 * adds the hidden screen it sits on and asks for it to start or stop.
 */
import { join } from "node:path";
import { Effect, FileSystem, Option, Schema } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";
import {
  addOutput,
  agentScreenGive,
  clients,
  COPY,
  fail,
  findOutput,
  monitors,
  isHiddenOutput,
  readTakeover,
  removeOutputs,
} from "./AgentScreen.js";

const CopiedSchema = Schema.Struct({
  session: Schema.String,
  id: Schema.Finite,
  name: Schema.String,
  // Only this window of it shows
  window: Schema.optionalKey(Schema.String),
});

const decodeCopied = Schema.decodeEffect(
  Schema.fromJsonString(Schema.NullOr(CopiedSchema)),
);

const copiedFile = () =>
  join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "dot-overlay-workspace.json");

/** What's copied, as Hyprland has it, when something is. */
export const readCopied = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(copiedFile()).pipe(
    Effect.flatMap(decodeCopied),
    Effect.map((copied) =>
      Option.fromNullishOr(copied).pipe(
        Option.filter(
          (copy) =>
            copy.session === (process.env.HYPRLAND_INSTANCE_SIGNATURE ?? ""),
        ),
      ),
    ),
    Effect.orElseSucceed(() => Option.none<typeof CopiedSchema.Type>()),
  );
}).pipe(Effect.withSpan("OverlayWorkspace.read"));

/** Call into hypr/lib/media-workspace.lua. */
export const askHyprland = Effect.fn("OverlayWorkspace.ask")(function* (
  call: string,
) {
  const executor = yield* CommandExecutor;

  const reply = (yield* executor.run("hyprctl", [
    "eval",
    `media_workspace.${call}`,
  ])).trim();

  if (reply !== "ok")
    return yield* fail(
      `Hyprland refused the workspace copy (reload its config): ${reply}`,
    );
});

/**
 * Copy the workspace on the focused monitor, or a window's, and say what it's
 * called.
 */
export const startWorkspaceCopy = Effect.fn("OverlayWorkspace.start")(
  function* (address: string | undefined) {
    const windows = yield* clients;
    const all = yield* monitors;
    const window = windows.find((client) => client.address === address);

    const monitor = window
      ? all.find((candidate) => candidate.id === window.monitor)
      : all.find((candidate) => candidate.focused);

    if (!monitor || isHiddenOutput(monitor.name))
      return yield* fail("No workspace of yours has focus");

    const workspace = window?.workspace ?? monitor.activeWorkspace;

    if (!windows.some((client) => client.workspace.name === workspace.name))
      return yield* fail("This workspace has no windows to copy");

    yield* addOutput(COPY);
    yield* askHyprland(
      `start(${address === undefined ? "" : JSON.stringify(address)})`,
    );

    return `workspace ${workspace.name}`;
  },
);

/** Put the workspace back and take its hidden screen away. */
export const endWorkspaceCopy = Effect.gen(function* () {
  const taken = yield* readTakeover;

  if (Option.isSome(taken) && taken.value.desk === COPY) yield* agentScreenGive;

  yield* askHyprland("stop()");

  if (Option.isSome(yield* findOutput(COPY))) yield* removeOutputs([COPY]);
}).pipe(Effect.withSpan("OverlayWorkspace.end"));

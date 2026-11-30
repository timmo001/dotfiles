/**
 * @file Opens a narrow, read-only Herdr pane beside the parent session for each new subagent.
 *
 * The pane runs `dot session watch`, which shows the subagent's work live and closes once
 * it is done. Quick `explore` lookups get no pane. Nothing happens outside Herdr, or when
 * the parent session isn't in a Herdr pane.
 *
 * Every copy of this plugin the OpenCode service runs can see the same `session.created`,
 * and the event can arrive again, so a subagent is claimed once before its pane opens.
 */

import { NodeServices } from "@effect/platform-node";
import { HerdrSdk, herdrSdkLayerFromOptions } from "@timmo001/effect-herdr";
import { Plugin } from "@opencode/plugin/effect";
import { Duration, Effect, FileSystem, Option, Stream } from "effect";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

/** Subagents too quick to be worth a pane. */
const SKIP_AGENTS = new Set(["explore"]);

/** Share of the width the parent keeps when the first viewer opens beside it. */
const PARENT_RATIO = 0.7;

/** Pane labels start with this, so later viewers stack under earlier ones. */
const LABEL = "subagent · ";

const socketPath =
  process.env.HERDR_SOCKET_PATH ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "herdr", "herdr.sock");

const herdrLayer = herdrSdkLayerFromOptions({ socketPath, requestTimeout: Duration.seconds(10) });

/** Whether Herdr is running here; it can start after OpenCode does, so check each time. */
const herdrRunning = Effect.flatMap(Effect.service(FileSystem.FileSystem), (fs) => fs.exists(socketPath)).pipe(
  Effect.orElseSucceed(() => false),
  Effect.provide(NodeServices.layer),
);

/** Where subagents are claimed; a tmpfs, so claims go with the login session. */
const claimRoot = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), "opencode-subagent-viewer");

/**
 * Whether this copy of the plugin won `sessionID`. Making a directory is atomic, so when
 * several copies race on the same event only one gets `true`, and a repeat gets `false`.
 */
const claim = (sessionID: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    yield* fs.makeDirectory(claimRoot, { recursive: true });
    yield* fs.makeDirectory(join(claimRoot, sessionID));

    return true;
  }).pipe(
    Effect.orElseSucceed(() => false),
    Effect.provide(NodeServices.layer),
  );

/** Open a viewer pane for `sessionID` beside its parent's Herdr pane, if there is one. */
const openViewer = (input: { readonly sessionID: string; readonly parentID: string; readonly title: string }) =>
  Effect.gen(function* () {
    const herdr = yield* HerdrSdk;
    const agents = yield* herdr.agents.list();

    const parent = agents.find((agent) =>
      Option.exists(agent.agentSession, (session) => session.value === input.parentID),
    );

    if (!parent) return;

    // Stack later viewers under the newest one in the tab instead of squeezing the parent again.
    const panes = yield* herdr.panes.list({ workspaceId: parent.workspaceId });

    const viewer = panes.findLast(
      (pane) => pane.tabId === parent.tabId && Option.exists(pane.label, (label) => label.startsWith(LABEL)),
    );

    const pane = yield* viewer
      ? herdr.panes.split(viewer.id, { direction: "down", focus: false })
      : herdr.panes.split(parent.paneId, { direction: "right", ratio: PARENT_RATIO, focus: false });

    yield* herdr.panes.rename(pane.id, `${LABEL}${input.title}`);

    // A leading space keeps the command out of shell history; the pane closes once the viewer exits.
    yield* herdr.panes.sendInput(pane.id, {
      text: ` clear; dot session watch ${input.sessionID} || sleep 20; herdr pane close ${pane.id}`,
      keys: ["Enter"],
    });
  }).pipe(Effect.provide(herdrLayer));

export default Plugin.define({
  id: "subagent-viewer",
  effect: (context) =>
    Effect.gen(function* () {
      yield* context.event.subscribe().pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event.type !== "session.created") return;

            const { sessionID, parentID, agent, title } = event.data;

            if (!parentID || (agent !== undefined && SKIP_AGENTS.has(agent))) return;

            if (!(yield* herdrRunning)) return;

            if (!(yield* claim(sessionID))) return;

            yield* openViewer({ sessionID, parentID, title: title ?? agent ?? "subagent" }).pipe(
              Effect.catchCause((cause) => Effect.logWarning("subagent-viewer could not open a pane", { cause })),
            );
          }),
        ),
        Effect.orDie,
        Effect.forkScoped,
      );
    }),
});

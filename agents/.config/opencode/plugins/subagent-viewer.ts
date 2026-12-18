/**
 * @file Opens a narrow, read-only Herdr pane beside the parent session for each new subagent.
 *
 * The pane runs `dot session watch`, which shows the subagent's work live and closes once
 * it is done. Quick `explore` lookups get no pane. Nothing happens outside Herdr, or when
 * the parent session isn't shown in a Herdr app pane.
 *
 * Every copy of this plugin the OpenCode service runs can see the same `session.created`,
 * and the event can arrive again, so a subagent is claimed once before its pane opens.
 */

import { NodeServices } from "@effect/platform-node";
import { Plugin } from "@opencode/plugin/effect";
import { Effect, FileSystem, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Subagents too quick to be worth a pane. */
const SKIP_AGENTS = new Set(["explore"]);

/** Pane labels start with this, so later viewers stack under earlier ones. */
const LABEL = "subagent · ";

/** Where subagents are claimed; a tmpfs, so claims go with the login session. */
const claimRoot = join(process.env.XDG_RUNTIME_DIR ?? tmpdir(), "opencode-subagent-viewer");

const HerdrAppList = Schema.fromJsonString(
  Schema.Struct({
    spaces: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        machine: Schema.optional(Schema.NullOr(Schema.String)),
        tabs: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            terminals: Schema.Array(
              Schema.Struct({
                terminal: Schema.String,
                pane: Schema.String,
                name: Schema.optional(Schema.NullOr(Schema.String)),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);

const HcDetail = Schema.fromJsonString(
  Schema.Struct({
    records: Schema.optional(
      Schema.Record(
        Schema.String,
        Schema.Struct({ app: Schema.optional(Schema.NullOr(Schema.String)) }),
      ),
    ),
  }),
);

const SplitResult = Schema.fromJsonString(
  Schema.Struct({
    pane: Schema.optional(Schema.String),
  }),
);

const runCli = (command: string, args: readonly string[]) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    return yield* spawner.string(ChildProcess.make(command, args));
  }).pipe(Effect.provide(NodeServices.layer));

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

/** Open a viewer pane for `sessionID` beside its parent's Herdr app pane, if there is one. */
const openViewer = (input: { readonly sessionID: string; readonly parentID: string; readonly title: string }) =>
  Effect.gen(function* () {
    if (Bun.which("herdr-app") === null || Bun.which("hc") === null) return;

    const listed = yield* runCli("herdr-app", ["ls"]).pipe(
      Effect.flatMap(Schema.decodeEffect(HerdrAppList)),
    );

    const localTabs = listed.spaces
      .filter((space) => !space.machine)
      .flatMap((space) => space.tabs);

    let parentTab: (typeof localTabs)[number] | undefined;
    let parentPane: string | undefined;

    for (const tab of localTabs) {
      for (const term of tab.terminals) {
        const detail = yield* runCli("hc", ["get", term.terminal, "--json"]).pipe(
          Effect.flatMap(Schema.decodeEffect(HcDetail)),
          Effect.orElseSucceed(() => undefined),
        );

        if (detail?.records?.[input.parentID]?.app === "opencode") {
          parentTab = tab;
          parentPane = term.pane;
          break;
        }
      }

      if (parentPane) break;
    }

    if (!parentTab || !parentPane) return;

    // Stack later viewers under the newest one in the tab instead of squeezing the parent again.
    const existingViewer = parentTab.terminals.findLast((term) => term.name?.startsWith(LABEL));

    const splitStdout = yield* runCli("herdr-app", [
      "do",
      "pane.split",
      JSON.stringify({
        direction: existingViewer ? "down" : "right",
        pane: existingViewer ? existingViewer.pane : parentPane,
        argv: ["sh", "-c", `dot session watch '${input.sessionID}' || sleep 20`],
      }),
    ]);

    const split = yield* Schema.decodeEffect(SplitResult)(splitStdout).pipe(
      Effect.orElseSucceed(() => ({ pane: undefined })),
    );

    if (split.pane) {
      yield* runCli("herdr-app", [
        "do",
        "pane.rename",
        JSON.stringify({ pane: split.pane, name: `${LABEL}${input.title}` }),
      ]).pipe(Effect.ignore);
    }
  });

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

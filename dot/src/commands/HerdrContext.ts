import { NodeStream } from "@effect/platform-node";
import {
  Duration,
  Effect,
  Option,
  Queue,
  Ref,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { basename } from "node:path";
import { hcGet, herdrAppList } from "../lib/hc.js";
import { formatCause } from "../lib/schema.js";
import { CommandExecutor } from "../services/CommandExecutor.js";

/** JSON contract shared by attached-workspace consumers. */
export const HerdrContext = Schema.Struct({
  attached: Schema.Boolean,
  session: Schema.Struct({
    name: Schema.NullOr(Schema.String),
    socketPath: Schema.String,
  }),
  workspace: Schema.NullOr(
    Schema.Struct({ id: Schema.String, label: Schema.String }),
  ),
  tab: Schema.NullOr(
    Schema.Struct({ id: Schema.String, label: Schema.String }),
  ),
  pane: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      agent: Schema.NullOr(Schema.String),
      status: Schema.String,
    }),
  ),
  cwd: Schema.NullOr(Schema.String),
  repository: Schema.NullOr(
    Schema.Struct({
      name: Schema.String,
      path: Schema.String,
      branch: Schema.NullOr(Schema.String),
    }),
  ),
});

/** Decoded attached-session context, with null fields when `herdr-app` isn't open. */
export type HerdrContext = typeof HerdrContext.Type;

const emptyContext: HerdrContext = {
  attached: false,
  session: { name: "herdr-app", socketPath: "" },
  workspace: null,
  tab: null,
  pane: null,
  cwd: null,
  repository: null,
};

/** Collect focused space, tab, terminal and git repository from `herdr-app` and `hc`. */
export const readHerdrContext = Effect.fn("readHerdrContext")(function* () {
  const executor = yield* CommandExecutor;

  const listed = yield* herdrAppList("2 seconds").pipe(Effect.option);

  if (Option.isNone(listed)) return emptyContext;

  const space =
    listed.value.spaces.find((entry) => entry.active) ?? listed.value.spaces[0];

  if (!space) return emptyContext;

  const tab = space.tabs.find((entry) => entry.active) ?? space.tabs[0];
  const term = tab?.terminals[0];

  const detail = term
    ? yield* hcGet(term.terminal, "2 seconds").pipe(
        Effect.orElseSucceed(() => undefined),
      )
    : undefined;

  const cwd = detail?.foreground?.cwd ?? detail?.cwd ?? space.folder ?? null;

  let repository: HerdrContext["repository"] = null;

  if (cwd && !space.machine) {
    const path = yield* executor
      .run("git", ["rev-parse", "--show-toplevel"], {
        cwd,
        env: { LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" },
      })
      .pipe(
        Effect.catchTag("CommandError", (error) =>
          /not a git repository/.test(error.stderr)
            ? Effect.succeed(null)
            : Effect.fail(error),
        ),
        Effect.orElseSucceed(() => null),
      );

    if (path) {
      const branch = yield* executor
        .run("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], {
          cwd,
          env: { LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0" },
        })
        .pipe(
          Effect.catchTag("CommandError", (error) =>
            error.exitCode === 1 ? Effect.succeed(null) : Effect.fail(error),
          ),
          Effect.orElseSucceed(() => null),
        );

      repository = {
        name: basename(path.trim()),
        path: path.trim(),
        branch: branch?.trim() || null,
      };
    }
  }

  return {
    attached: true,
    session: { name: space.machine ?? "local", socketPath: "herdr-app" },
    workspace: { id: space.id, label: space.name },
    tab: tab ? { id: tab.id, label: tab.name } : null,
    pane: term
      ? {
          id: term.terminal,
          agent: detail?.status?.app ?? term.app ?? null,
          status:
            detail?.status?.state ?? term.status ?? detail?.state ?? "idle",
        }
      : null,
    cwd,
    repository,
  } satisfies HerdrContext;
});

/** Render context for people, or one JSON object for panel consumers. */
export function formatHerdrContext(
  context: HerdrContext,
  json: boolean,
): string {
  if (json) return JSON.stringify(context);

  if (!context.attached) return "No open Herdr app window";

  return [
    `Herdr: attached (${context.session.name ?? "local"})`,
    `Space: ${context.workspace ? `${context.workspace.label} (${context.workspace.id})` : "unavailable"}`,
    `Tab: ${context.tab ? `${context.tab.label} (${context.tab.id})` : "unavailable"}`,
    `Terminal: ${context.pane ? `${context.pane.id} · ${context.pane.agent ?? "shell"} · ${context.pane.status}` : "unavailable"}`,
    `Directory: ${context.cwd ?? "unavailable"}`,
    ...(context.repository
      ? [
          `Repository: ${context.repository.path}`,
          `Branch: ${context.repository.branch ?? "detached HEAD"}`,
        ]
      : []),
  ].join("\n");
}

/** Publish attached context on `hc events` changes and periodic reconciliation. */
export const watchHerdrContext = Effect.fn("watchHerdrContext")(function* (
  emit: (context: HerdrContext | null) => Effect.Effect<void>,
  refreshes: Stream.Stream<void> = Stream.never,
) {
  const executor = yield* CommandExecutor;
  const lastJson = yield* Ref.make<string | undefined>(undefined);
  const generation = yield* Ref.make(0);
  const forced = yield* Ref.make(false);
  const pending = yield* Queue.sliding<number>(1);

  const publish = Effect.fn("watchHerdrContext.publish")(function* (
    context: HerdrContext | null,
    force = false,
  ) {
    const json = JSON.stringify(context);

    if (!force && json === (yield* Ref.get(lastJson))) return;
    yield* emit(context);
    yield* Ref.set(lastJson, json);
  });

  const request = Effect.fn("watchHerdrContext.request")(function* (
    force = false,
  ) {
    if (force) yield* Ref.set(forced, true);

    const next = yield* Ref.updateAndGet(generation, (value) => value + 1);
    yield* Queue.offer(pending, next);
  });

  const events = executor.stream("hc", ["events"]).pipe(
    Stream.runForEach(() => request()),
    Effect.retry(
      Schedule.exponential("1 second").pipe(
        Schedule.modifyDelay(({ duration }) =>
          Effect.succeed(Duration.min(duration, Duration.seconds(30))),
        ),
      ),
    ),
  );

  const collect = Stream.fromQueue(pending).pipe(
    Stream.debounce("150 millis"),
    Stream.runForEach((requestGeneration) =>
      Effect.gen(function* () {
        const context = yield* readHerdrContext().pipe(
          Effect.timeout("3 seconds"),
          Effect.catch((error) =>
            Effect.sync(() => {
              console.error(`dot herdr context: ${formatCause(error)}`);

              return null;
            }),
          ),
        );

        if (requestGeneration !== (yield* Ref.get(generation))) return;
        yield* publish(context, yield* Ref.getAndSet(forced, false));
      }),
    ),
  );

  yield* Effect.all(
    [
      events,
      refreshes.pipe(Stream.runForEach(() => request(true))),
      request().pipe(Effect.repeat(Schedule.spaced("5 seconds"))),
      collect,
    ],
    { concurrency: "unbounded", discard: true },
  );
});

/** Run the readable or JSON context command against `herdr-app` and `hc`. */
export const herdrContext = Effect.fn("herdrContext")(
  function* (options: {
    readonly json: boolean;
    readonly session?: string;
    readonly watch?: boolean;
  }) {
    if (options.watch) {
      yield* watchHerdrContext(
        (context) =>
          Effect.sync(() => {
            console.log(JSON.stringify(context));
          }),
        NodeStream.fromReadable({
          evaluate: () => process.stdin,
          closeOnDone: false,
        }).pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.filter((line) => line.trim() === "refresh"),
          Stream.map(() => undefined),
          Stream.catch((error) => {
            console.error(`dot herdr context input: ${formatCause(error)}`);

            return Stream.empty;
          }),
        ),
      );

      return;
    }

    const context = yield* readHerdrContext().pipe(Effect.timeout("3 seconds"));

    console.log(formatHerdrContext(context, options.json));
  },
  Effect.catch((error) =>
    Effect.sync(() => {
      console.error(`dot herdr context: ${formatCause(error)}`);
      process.exitCode = 1;
    }),
  ),
);

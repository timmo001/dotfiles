import { Effect, Option, Schema } from "effect";
import { ENV, envString } from "../lib/env.js";
import {
  hcGet,
  hcList,
  herdrAppList,
  openCodeSessionFromRecords,
  type HcTerminalDetail,
  type HerdrAppSpace,
} from "../lib/hc.js";
import {
  getOpenCode,
  SESSION_ID_PATTERN,
  sessionStatus,
  SessionStatusError,
} from "./SessionStatus.js";

/** Open Herdr spaces and local live terminal details, read once. */
export interface HerdrSnapshot {
  readonly workspaces: readonly HerdrAppSpace[];
  readonly agents: readonly HcTerminalDetail[];
}

const emptySnapshot = { workspaces: [], agents: [] } satisfies HerdrSnapshot;

/** Read open Herdr spaces and local live terminals, or nothing when unreachable. */
export const herdrSnapshot = Effect.gen(function* () {
  const emptySpaces: readonly HerdrAppSpace[] = [];

  const [app, listed] = yield* Effect.all(
    [
      herdrAppList("2 seconds").pipe(
        Effect.orElseSucceed(() => ({ spaces: emptySpaces })),
      ),
      hcList("2 seconds").pipe(Effect.orElseSucceed(() => ({ terminals: [] }))),
    ],
    { concurrency: 2 },
  );

  const localAddresses = listed.terminals
    .filter((terminal) => !terminal.address.includes("/"))
    .map((terminal) => terminal.address);

  const details = yield* Effect.forEach(
    localAddresses,
    (address) =>
      hcGet(address, "2 seconds").pipe(Effect.orElseSucceed(() => undefined)),
    { concurrency: 8 },
  );

  return {
    workspaces: app.spaces.filter((space) => !space.machine),
    agents: details.filter((detail) => detail !== undefined),
  } satisfies HerdrSnapshot;
}).pipe(
  Effect.catchCause(() => Effect.succeed<HerdrSnapshot>(emptySnapshot)),
  Effect.withSpan("currentSession.herdrSnapshot"),
);

/** The OpenCode session ID `herdr-core` reports for a terminal. */
export const openCodeSession = (terminal: HcTerminalDetail) =>
  openCodeSessionFromRecords(terminal.records);

/**
 * The calling agent's session: `$OPENCODE_SESSION_ID`, which OpenCode sets
 * for its shell and Code Mode tools, else the OpenCode session `hc` reports
 * for `$HC_TERMINAL_ID`. `undefined` when neither names one.
 */
export const currentSessionId = Effect.fn("currentSession.id")(function* (
  snapshot?: HerdrSnapshot,
) {
  const fromEnv = envString(ENV.OPENCODE_SESSION_ID);

  if (fromEnv && SESSION_ID_PATTERN.test(fromEnv)) return fromEnv;

  const ownTerminal = envString(ENV.HC_TERMINAL_ID);

  if (!ownTerminal) return undefined;

  if (snapshot) {
    const own = snapshot.agents.find((agent) => agent.address === ownTerminal);

    return own ? openCodeSession(own) : undefined;
  }

  const detail = yield* hcGet(ownTerminal, "3 seconds").pipe(
    Effect.orElseSucceed(() => undefined),
  );

  return detail ? openCodeSession(detail) : undefined;
});

const NO_SESSION =
  "No current OpenCode session: $OPENCODE_SESSION_ID isn't set and hc doesn't report one for this terminal; pass the session ID";

/** The given session ID, or the current one, failing when there is neither. */
export const sessionIdOrCurrent = Effect.fn("currentSession.idOrCurrent")(
  function* (sessionId: Option.Option<string>) {
    if (Option.isSome(sessionId)) return sessionId.value;

    const current = yield* currentSessionId();

    if (!current)
      return yield* new SessionStatusError({
        message: NO_SESSION,
        exitCode: 2,
      });

    return current;
  },
);

const Session = Schema.Struct({
  data: Schema.Struct({
    id: Schema.String,
    title: Schema.optionalKey(Schema.String),
    location: Schema.Struct({ directory: Schema.String }),
  }),
});

/** Print the current OpenCode session's ID, or its ID, title and directory as JSON. */
export const sessionCurrent = Effect.fn("sessionCurrent")(
  function* (options: { readonly json: boolean }) {
    const sessionId = yield* sessionIdOrCurrent(Option.none());

    if (!options.json) {
      console.log(sessionId);

      return;
    }

    const { data } = yield* getOpenCode(`/api/session/${sessionId}`, Session);

    console.log(
      JSON.stringify({
        sessionId: data.id,
        title: data.title ?? null,
        directory: data.location.directory,
      }),
    );
  },
  Effect.catchTag("SessionStatusError", (error) =>
    Effect.sync(() => {
      console.error(error.message);
      process.exitCode = error.exitCode;
    }),
  ),
);

/** {@link sessionStatus} for the given session, or the current one without an ID. */
export const sessionStatusOrCurrent = (options: {
  readonly sessionId: Option.Option<string>;
  readonly warnAt: number;
  readonly json: boolean;
}) =>
  sessionIdOrCurrent(options.sessionId).pipe(
    Effect.flatMap((sessionId) => sessionStatus({ ...options, sessionId })),
    Effect.catchTag("SessionStatusError", (error) =>
      Effect.sync(() => {
        console.error(error.message);
        process.exitCode = error.exitCode;
      }),
    ),
  );

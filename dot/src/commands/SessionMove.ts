/**
 * @file `dot session send`, `queue` and `cancel`: thin commands over Upkeep's
 * Move, through the `upkeep moves` CLI. A move takes a session and everything
 * under it on its machine to another one and lands by itself; to a machine
 * that's off, it waits on the Upkeep server until that machine is back.
 */
import { Clock, Effect, Schema, Stream } from "effect";
import { Prompt } from "effect/cli";
import { hostname } from "node:os";
import { formatRelativeTimeAgo } from "../git/services/relativeTime.js";
import { isAgent } from "../lib/agent.js";
import { ENV, envString } from "../lib/env.js";
import { resolvedOmarchyHost } from "../lib/omarchyHost.js";
import { CommandError, CommandExecutor } from "../services/CommandExecutor.js";
import { Config } from "../services/Config.js";
import { OutputLog } from "../services/OutputLog.js";
import {
  currentSessionId,
  herdrSnapshot,
  openCodeSession,
  type HerdrSnapshot,
} from "./CurrentSession.js";
import { SESSION_ID_PATTERN } from "./SessionStatus.js";

/** A session command that couldn't go ahead, and why. */
export class SessionMoveError extends Schema.TaggedError<SessionMoveError>()(
  "SessionMoveError",
  { message: Schema.String },
) {}

/** One move as `upkeep moves` prints it with `--json`. */
const Move = Schema.Struct({
  id: Schema.String,
  session: Schema.String,
  title: Schema.String,
  from: Schema.String,
  to: Schema.String,
  state: Schema.String,
  sessions: Schema.Array(Schema.String),
  message: Schema.NullOr(Schema.String),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
});

interface Move extends Schema.Schema.Type<typeof Move> {}

/** The moves going on, and the machines a session can move to. */
const Moves = Schema.Struct({
  moves: Schema.Array(Move),
  targets: Schema.Array(Schema.String),
});

const fail = (message: string) => new SessionMoveError({ message });

const interactive = () =>
  !isAgent() && process.stdin.isTTY === true && process.stdout.isTTY === true;

/** The line `upkeep` logs a failure on, to stdout, followed by its stack. */
const ERROR_LINE = / ERROR \(#\d+\): /;

/**
 * The line that says why `upkeep` failed: its logged error without the log
 * prefix or the error's tag, such as "It's already on Station".
 */
const upkeepReason = (output: string) => {
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");

  // A usage error lists what's wrong under ERRORS, after the help
  const usage = lines.indexOf("ERRORS");

  const line =
    lines.find((each) => ERROR_LINE.test(each)) ??
    (usage === -1 ? undefined : lines[usage + 1]) ??
    lines[0] ??
    "upkeep failed";

  return line.replace(/^.*? ERROR \(#\d+\): /, "").replace(/^[A-Z]\w+: /, "");
};

const failedWith = (error: CommandError) =>
  fail(upkeepReason(`${error.stdout ?? ""}\n${error.stderr}`));

const requireUpkeep = Effect.suspend(() =>
  Bun.which("upkeep") === null
    ? Effect.fail(fail("upkeep isn't installed, so there's no Move to run"))
    : Effect.void,
);

/** Run `upkeep moves` with `--json` and decode what it prints. */
const upkeepJson = Effect.fn("sessionMove.upkeepJson")(function* <
  S extends Schema.Top,
>(args: readonly string[], schema: S) {
  yield* requireUpkeep;

  const executor = yield* CommandExecutor;

  const stdout = yield* executor
    .run("upkeep", ["moves", ...args, "--json"])
    .pipe(Effect.mapError(failedWith));

  return yield* Schema.decodeEffect(Schema.fromJsonString(schema))(stdout).pipe(
    Effect.mapError(() =>
      fail(`upkeep moves ${args[0] ?? ""} printed something unexpected`),
    ),
  );
});

/** This machine's name as Upkeep is likely to know it, for leaving it out of the picker. */
const thisHost = Effect.gen(function* () {
  const config = yield* Config;

  return ((yield* resolvedOmarchyHost(config)) ?? hostname()).toLowerCase();
});

/**
 * Without an ID, an agent sends its own session ({@link currentSessionId}); a
 * person picks an OpenCode pane, current workspace first.
 */
const pickSession = Effect.fn("sessionMove.pickSession")(function* (
  snapshot: HerdrSnapshot,
) {
  const ownTerminal = envString(ENV.HC_TERMINAL_ID);

  if (isAgent()) {
    const sessionId = yield* currentSessionId(snapshot);

    if (!sessionId)
      return yield* fail(
        "No current OpenCode session: $OPENCODE_SESSION_ID isn't set and hc doesn't report one for this terminal; pass the session ID",
      );

    return sessionId;
  }

  const ownSpaceId = ownTerminal
    ? snapshot.agents.find((agent) => agent.address === ownTerminal)?.labels?.[
        "herdr.space"
      ]
    : undefined;

  const candidates = snapshot.agents
    .filter((agent) => openCodeSession(agent) && agent.address !== ownTerminal)
    .sort(
      (a, b) =>
        Number(b.labels?.["herdr.space"] === ownSpaceId) -
        Number(a.labels?.["herdr.space"] === ownSpaceId),
    );

  if (candidates.length === 0 || !interactive())
    return yield* fail(
      "No OpenCode session to choose from; pass a session ID instead",
    );

  return yield* Prompt.run(
    Prompt.Select({
      message: "Send which session",
      choices: candidates.map((agent) => {
        const spaceId = agent.labels?.["herdr.space"];

        const spaceName =
          snapshot.workspaces.find((workspace) => workspace.id === spaceId)
            ?.name ??
          agent.labels?.where ??
          agent.address;

        return {
          title: [
            spaceName,
            agent.status?.title ?? agent.title ?? agent.address,
            agent.status?.state ?? agent.state,
          ].join(" · "),
          value: openCodeSession(agent) ?? "",
        };
      }),
    }),
  ).pipe(Effect.catchTag("QuitError", () => Effect.fail(fail("Cancelled"))));
});

/** Without `--to`, a person picks a machine other than this one. */
const pickTarget = Effect.gen(function* () {
  const { targets } = yield* upkeepJson(["list"], Moves);
  const here = yield* thisHost;
  const others = targets.filter((target) => target !== here);

  if (!interactive())
    return yield* fail(
      `Pass --to with the machine to move it to: ${targets.join(", ")}`,
    );

  return yield* Prompt.run(
    Prompt.Select({
      message: "Move it to which machine",
      choices: others.map((target) => ({ title: target, value: target })),
    }),
  ).pipe(Effect.catchTag("QuitError", () => Effect.fail(fail("Cancelled"))));
}).pipe(Effect.withSpan("sessionMove.pickTarget"));

const moveLine = (move: Move, now: number) =>
  [
    move.title,
    `  ${move.id}`,
    `  ${move.from} to ${move.to}: ${move.state}, ${formatRelativeTimeAgo(new Date(move.updatedAt).toISOString(), now)}`,
    ...(move.message === null ? [] : [`  ${move.message}`]),
    "",
  ].join("\n");

const handled = <A, R>(
  effect: Effect.Effect<A, { readonly message: string }, R>,
) =>
  effect.pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
      }),
    ),
    Effect.asVoid,
  );

/**
 * Move a session and everything under it to another machine through
 * Upkeep's Move: it stops a running turn, carries the checkouts' changes and
 * archives the original once the copy has its handoff.
 */
export const sessionSend = (options: {
  readonly sessionId?: string;
  readonly to?: string;
  readonly json: boolean;
}) =>
  handled(
    Effect.gen(function* () {
      yield* requireUpkeep;

      const sessionId =
        options.sessionId ?? (yield* pickSession(yield* herdrSnapshot));

      if (!SESSION_ID_PATTERN.test(sessionId))
        return yield* fail(`Invalid OpenCode session ID ${sessionId}`);

      const to = options.to ?? (yield* pickTarget);
      const args = ["start", sessionId, "--to", to];

      if (options.json || !interactive()) {
        const move = yield* upkeepJson(args, Move);

        if (options.json) {
          process.stdout.write(`${JSON.stringify(move)}\n`);

          return;
        }

        const log = yield* OutputLog;

        yield* log.info(
          `${move.message ?? `Moving to ${move.to}`}: ${move.title} (${move.id}), from ${move.from}`,
        );

        return;
      }

      // A person sees each step as it happens, until it lands or waits; a
      // refusal shows as its reason, without upkeep's stack
      const executor = yield* CommandExecutor;
      let reason: string | null = null;

      yield* executor.stream("upkeep", ["moves", ...args, "--wait"]).pipe(
        Stream.runForEach((line) =>
          Effect.sync(() => {
            if (reason !== null) return;

            if (ERROR_LINE.test(line)) reason = upkeepReason(line);
            else process.stdout.write(`${line}\n`);
          }),
        ),
        Effect.mapError((error) =>
          reason === null ? failedWith(error) : fail(reason),
        ),
      );
    }),
  );

/** List the moves going on: moving, waiting for a machine, or landed. */
export const sessionQueue = (options: { readonly json: boolean }) =>
  handled(
    Effect.gen(function* () {
      const { moves, targets } = yield* upkeepJson(["list"], Moves);

      if (options.json || isAgent()) {
        process.stdout.write(`${JSON.stringify({ moves, targets })}\n`);

        return;
      }

      const now = yield* Clock.currentTimeMillis;

      if (moves.length === 0) process.stdout.write("No moves going on\n");

      for (const move of moves) process.stdout.write(moveLine(move, now));
    }),
  );

/** Cancel moves that wait for their machine, leaving the originals where they are. */
export const sessionCancel = (options: {
  readonly moveIds: readonly string[];
  readonly json: boolean;
}) =>
  handled(
    Effect.gen(function* () {
      const ids =
        options.moveIds.length > 0
          ? options.moveIds
          : yield* Effect.gen(function* () {
              const waiting = (yield* upkeepJson(["list"], Moves)).moves.filter(
                (move) => move.state === "waiting",
              );

              if (waiting.length === 0)
                return yield* fail("No move is waiting for its machine");

              if (!interactive())
                return yield* fail("Pass a move ID from dot session queue");

              const now = yield* Clock.currentTimeMillis;

              return [
                yield* Prompt.run(
                  Prompt.Select({
                    message: "Cancel which move",
                    choices: waiting.map((move) => ({
                      title: `${move.title} · ${move.from} to ${move.to} · ${formatRelativeTimeAgo(new Date(move.createdAt).toISOString(), now)}`,
                      value: move.id,
                    })),
                  }),
                ).pipe(
                  Effect.catchTag("QuitError", () =>
                    Effect.fail(fail("Cancelled")),
                  ),
                ),
              ];
            });

      const cancelled: Move[] = [];

      for (const id of ids)
        cancelled.push(yield* upkeepJson(["cancel", id], Move));

      if (options.json) {
        process.stdout.write(`${JSON.stringify({ cancelled })}\n`);

        return;
      }

      const log = yield* OutputLog;

      for (const move of cancelled)
        yield* log.info(`${move.title}: ${move.message ?? "Cancelled"}`);
    }),
  );

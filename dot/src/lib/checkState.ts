/**
 * @file Report a failing check once: a `dot up` stage records what's failing
 * in a state file, so it's notable only the run it starts failing (or gets
 * worse), stays quiet while it goes on, and clears once it passes again.
 */

import { Clock, Effect, FileSystem, Schema } from "effect";
import { writeFileAtomic } from "./atomicWrite.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { done, notable, skip, type RecapEntry } from "./updateSummary.js";

const Recorded = Schema.Struct({
  message: Schema.String,
  /** When it started failing, in epoch milliseconds. */
  since: Schema.Finite,
  level: Schema.optionalKey(Schema.Finite),
});

const CheckState = Schema.Struct({
  failing: Schema.Record(Schema.String, Recorded),
});

/** Every check a stage last found failing, by key. */
export type CheckState = typeof CheckState.Type;

const decodeState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(CheckState),
);

/** A check that's failing now. */
export interface FailingCheck {
  /** Stable across runs, so the same failure is only reported once. */
  readonly key: string;
  /** What's wrong, in one line. */
  readonly message: string;
  /** Report it again when this rises, such as from a warning to critical. */
  readonly level?: number;
}

/** What one run found, for {@link recordChecks}. */
export interface CheckRun {
  /** The checks failing now. */
  readonly failing: readonly FailingCheck[];
  /** Checks this run couldn't evaluate, which keep their recorded state. */
  readonly unchecked?: (key: string) => boolean;
}

/** The recorded state, empty before the first run or when it can't be read. */
export const readCheckState = Effect.fn("CheckState.read")(function* (
  file: string,
) {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.readFileString(file).pipe(
    Effect.flatMap(decodeState),
    Effect.orElseSucceed((): CheckState => ({ failing: {} })),
  );
});

/**
 * Save which checks are failing and say what changed: newly failing checks are
 * notable and logged to the journal at error priority under `tag`, so Triage
 * keeps them, checks still failing are skips and checks that passed again are
 * done.
 */
export const recordChecks = Effect.fn("CheckState.record")(function* (
  file: string,
  tag: string,
  run: CheckRun,
) {
  const executor = yield* CommandExecutor;
  const now = yield* Clock.currentTimeMillis;
  const previous = (yield* readCheckState(file)).failing;
  const next: Record<string, typeof Recorded.Type> = {};
  const actions: RecapEntry[] = [];

  for (const { key, message, level } of run.failing) {
    const before = previous[key];
    const line = message.replace(/\s+/g, " ").trim();

    next[key] = {
      message: line,
      since: before?.since ?? now,
      ...(level !== undefined && { level }),
    };

    if (before && (level ?? 0) <= (before.level ?? 0)) {
      actions.push(
        skip(
          `Still failing since ${new Date(before.since).toISOString()}: ${line}`,
        ),
      );
      continue;
    }

    actions.push(notable(line));
    yield* executor.exitCode("logger", [
      "-t",
      tag,
      "-p",
      "user.err",
      "--",
      line,
    ]);
  }

  for (const [key, recorded] of Object.entries(previous)) {
    if (next[key]) continue;

    if (run.unchecked?.(key)) next[key] = recorded;
    else actions.push(done(`Cleared: ${recorded.message}`));
  }

  yield* Effect.try(() =>
    writeFileAtomic(file, JSON.stringify({ failing: next }), {
      createDirectory: true,
    }),
  );

  if (actions.length === 0) actions.push(skip("Every check passes"));

  return actions;
});

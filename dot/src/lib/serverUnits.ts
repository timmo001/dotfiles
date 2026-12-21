import { Effect, Schema } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { OutputLog } from "../services/OutputLog.js";
import { cliStyler } from "./ansi.js";
import { plural } from "./runSummary.js";
import { notable, skip, warn } from "./updateSummary.js";
import type { RecapEntry } from "./updateSummary.js";

/**
 * User units, from systemd or stowed by dot, that the server enables and
 * keeps running. The desktop branch enables its own through `userUnits.ts`,
 * which this branch leaves out.
 */
const SERVER_UNITS: readonly string[] = [
  // Empties /tmp/opencode of scratch older than 2 days, per the stowed
  // user-tmpfiles.d rule.
  "systemd-tmpfiles-clean.timer",
  // Pushes changes in app-written files such as Plannotator's config.json a
  // few minutes after they change.
  "dot-app-written-push.path",
];

/** Failure to enable a server unit. */
class ServerUnitError extends Schema.TaggedError<ServerUnitError>()(
  "ServerUnitError",
  { message: Schema.String },
) {}

/**
 * Enable and start the user units the server runs, unless they already are.
 *
 * @returns Recap entries for the stow summary. Failures become a warning so a
 *   systemd problem never stops the rest of stow.
 */
export const enableServerUnits = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const log = yield* OutputLog;
  let enabled = 0;

  const systemctl = (args: readonly string[]) =>
    executor.exitCode("systemctl", ["--user", ...args]);

  for (const unit of SERVER_UNITS) {
    if (
      (yield* systemctl(["is-enabled", "--quiet", unit])) === 0 &&
      (yield* systemctl(["is-active", "--quiet", unit])) === 0
    )
      continue;

    yield* executor.run("systemctl", ["--user", "enable", "--now", unit]).pipe(
      Effect.mapError(
        (cause) =>
          new ServerUnitError({
            message:
              cause.stderr || `${cause.command} exited ${cause.exitCode}`,
          }),
      ),
    );

    if (enabled === 0) yield* log.section("User Units");

    yield* log.success(`Enabled ${cliStyler().accent(unit)}`);
    enabled++;
  }

  if (enabled === 0) return [skip("User units already enabled")];

  return [notable(`Enabled ${plural(enabled, "user unit")}`)];
}).pipe(
  Effect.catch((error) =>
    Effect.gen(function* () {
      const log = yield* OutputLog;

      yield* log.warn(`User units not enabled: ${error.message}`);

      return [warn("User units not enabled")] satisfies RecapEntry[];
    }),
  ),
  Effect.withSpan("ServerUnits.enable"),
);

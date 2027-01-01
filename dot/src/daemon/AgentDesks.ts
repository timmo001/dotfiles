/**
 * @file Gives back agent desks that show nothing, so a session that ended or
 * never released leaves no desk, and no lone New Tab page, behind.
 */

import { Effect, Layer } from "effect";
import { agentScreenSweep } from "../commands/AgentScreen.js";

/** Background daemon layer that sweeps the agent desks. */
export const AgentDesks = Layer.effectDiscard(
  Effect.gen(function* () {
    if (Bun.which("hyprctl") === null) return;

    yield* Effect.gen(function* () {
      let idle: ReadonlySet<string> = new Set();

      while (true) {
        // A hung hyprctl would otherwise stop the sweeps for good
        idle = yield* agentScreenSweep(idle).pipe(
          Effect.timeout("1 minute"),
          Effect.orElseSucceed(() => new Set<string>()),
        );

        yield* Effect.sleep("15 seconds");
      }
    }).pipe(Effect.forkScoped);
  }),
);

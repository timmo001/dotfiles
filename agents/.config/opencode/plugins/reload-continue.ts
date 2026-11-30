/**
 * @file Tells a session cut off by a location reload to carry on, instead of waiting for the user.
 *
 * A reload (`opencode reload`, a plugin update) fails any tool call that lands in it with
 * "Interaction cancelled because the location shut down". The turn itself carries on, but the
 * Claude Agent provider passes the cut-off call to Claude Code as an interrupt it records as the
 * user rejecting the call, so the model stops and waits. Just before such a session goes idle,
 * this adds one note saying the user didn't stop it, which keeps the same execution going.
 * Upstream: https://github.com/anomalyco/opencode/issues/66131. Remove once that's fixed.
 */

import { Plugin } from "@opencode/plugin/effect";
import { Cause, Effect } from "effect";

const ID = "reload-continue";

/** The error a tool call gets when a reload cuts it off; a real decline or cancel reads differently. */
const SHUTDOWN = "Interaction cancelled because the location shut down";

const NUDGE =
  "A location reload cut off your last tool call; the user did not stop you. " +
  "Check whether that call took effect, then continue without repeating finished work.";

export default Plugin.define({
  id: ID,
  effect: (context) =>
    Effect.gen(function* () {
      yield* context.session.hook("experimental.idle", (event) =>
        Effect.gen(function* () {
          const messages = yield* context.session.context({ sessionID: event.sessionID });

          // Walk back to the user's last message: find a cut-off call with nothing working since.
          let cut: string | undefined;
          let worked = false;

          for (const message of [...messages].reverse()) {
            if (message.type === "user") break;

            if (message.type === "synthetic") {
              const source = message.metadata?.["source"];
              const notice = message.metadata?.["notice"];

              // The boot sweep or this plugin already told it to continue after the cut.
              if (notice === "restart" || source === ID) return;

              continue;
            }

            if (message.type !== "assistant") continue;

            const tools = message.content.flatMap((part) => (part.type === "tool" ? [part] : []));

            const hit = tools.find(
              (part) => part.state.status === "error" && part.state.error.message === SHUTDOWN,
            );

            if (hit) {
              cut = hit.id;
              break;
            }

            // A call that succeeded after the cut means the session already carried on.
            if (tools.some((part) => part.state.status === "completed")) worked = true;
          }

          if (cut === undefined || worked) return;

          yield* context.session.synthetic({
            sessionID: event.sessionID,
            text: NUDGE,
            description: "Continuing after a location reload",
            metadata: { source: ID, callID: cut },
          });
        }).pipe(
          // A failing hook fails the whole execution, so never let this one throw.
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.logWarning("reload-continue failed", { sessionID: event.sessionID, cause }),
          ),
        ),
      );
    }),
});

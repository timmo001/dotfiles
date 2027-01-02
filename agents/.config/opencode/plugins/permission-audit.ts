/**
 * @file Keeps a local 90-day audit log of permission prompts, answers, refusals and hints.
 *
 * It also records refusals by the rules and what the agent called after a refusal or hint. The guards record their
 * own refusals through `lib/permission-audit`.
 */

import { Plugin } from "@opencode/plugin/effect";
import type { Session } from "@opencode/schema/session";
import { Effect, Stream } from "effect";
import { createPrompts, recordDenial } from "./lib/permission-audit/prompts";
import { type Fields, record, sawCall, shared } from "./lib/permission-audit/record";
import { defaultDirectory, prune } from "./lib/permission-audit/store";

export default Plugin.define({
  id: "permission-audit",
  effect: (context) =>
    Effect.gen(function* () {
      const write = (sessionID: Session.ID, fields: Fields) => record(context, sessionID, fields);
      const prompts = createPrompts(write, context.location.directory);

      // Every location loads this plugin, so only the first in the process prunes.
      if (!shared.pruned) {
        shared.pruned = true;
        yield* Effect.forkScoped(Effect.promise(() => prune(defaultDirectory())));
      }

      yield* context.tool.hook("execute.before", (event) => sawCall(context, event));

      // A deny rule's refusal never reaches `permission.hook`, so it is read from the failed call.
      yield* context.tool.hook("execute.after", (event) =>
        event.status === "error" ? recordDenial(context, event, event.error) : Effect.void,
      );

      // Only these, so the token deltas don't wake every location's instance.
      const events = context.event.subscribe({
        types: ["permission.asked", "permission.replied", "session.deleted", "session.execution.interrupted"],
      });

      yield* events.pipe(
        Stream.runForEach((event) => prompts.handle(event).pipe(Effect.catchCause(() => Effect.void))),
        Effect.catchCause(() => Effect.void),
        Effect.forkScoped,
      );

      // A location that shuts down takes its open prompts with it.
      yield* Effect.addFinalizer(() =>
        prompts.close.pipe(
          Effect.andThen(Effect.sleep("50 millis")),
          Effect.andThen(Effect.promise(() => shared.store.flush())),
          Effect.timeout("500 millis"),
          Effect.catchCause(() => Effect.void),
        ),
      );
    }),
});

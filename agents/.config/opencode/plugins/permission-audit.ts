/**
 * @file Keeps a local 90-day audit log of permission prompts, answers, refusals and hints.
 *
 * It also records refusals by the rules and what the agent called after a refusal or hint. The guards record their
 * own refusals through `lib/permission-audit`.
 */

import { Plugin } from "@opencode/plugin/effect";
import type { Session } from "@opencode/schema/session";
import { Effect, Stream } from "effect";
import { blockedDenial, createPrompts } from "./lib/permission-audit/prompts";
import { claimRefusal, type Fields, record, refused, sawCall, shared } from "./lib/permission-audit/record";
import { defaultDirectory, prune } from "./lib/permission-audit/store";

export default Plugin.define({
  id: "permission-audit",
  effect: (context) =>
    Effect.gen(function* () {
      const write = (sessionID: Session.ID, fields: Fields) => record(context, sessionID, fields);
      const prompts = createPrompts(write, context.location.directory);

      yield* Effect.forkScoped(Effect.promise(() => prune(defaultDirectory())));

      yield* context.tool.hook("execute.before", (event) => sawCall(context, event));

      // A deny rule's refusal never reaches `permission.hook`, so it is read from the failed call.
      yield* context.tool.hook("execute.after", (event) =>
        Effect.suspend(() => {
          if (event.status !== "error") return Effect.void;

          const denial = blockedDenial(event.error);

          if (denial === undefined || !claimRefusal(event.sessionID, event.id, denial.action, denial.resources))
            return Effect.void;

          return refused(context, event.sessionID, {
            agent: event.agent,
            call: event.id,
            action: denial.action,
            resources: denial.resources,
            // A reason is a hook's own; without one the rules refused it.
            refusedBy: denial.reason === undefined ? "rule" : "unknown",
            message: denial.reason ?? event.error.message,
          });
        }).pipe(Effect.catchCause(() => Effect.void)),
      );

      yield* context.event.subscribe().pipe(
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

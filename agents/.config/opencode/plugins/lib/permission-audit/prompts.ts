/**
 * @file Turns OpenCode's permission and session events into `asked`, `answered` and `ended` lines.
 */

import { Session } from "@opencode/schema/session";
import type { Tool } from "@opencode/schema/tool";
import { Effect, Match, Option, Schema } from "effect";
import {
  claim,
  claimRefusal,
  type Context,
  type Fields,
  type OpenPrompt,
  refused,
  remember,
  shared,
} from "./record";

export const Blocked = Schema.TaggedStruct("Permission.BlockedError", {
  permission: Schema.String,
  resources: Schema.Array(Schema.String),
  reason: Schema.optional(Schema.String),
});

const decodeBlocked = Schema.decodeUnknownOption(Blocked);
const decodeWrapper = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.optional(Schema.Unknown) }));

/** The permission denial under a failed call's error, however deeply the tool wrapped it. */
export const blockedDenial = (error: Tool.Error) => {
  let cause: Tool.Error["error"] = error;

  for (let depth = 0; depth < 4; depth++) {
    const blocked = decodeBlocked(cause);

    if (Option.isSome(blocked)) {
      const { permission, resources, reason } = blocked.value;

      return { action: permission, resources, reason };
    }

    const wrapper = decodeWrapper(cause);

    if (Option.isNone(wrapper)) break;

    cause = wrapper.value.error;
  }

  return undefined;
};

/**
 * Records a failed call's denial by the rules, once however many places see it. Any other failure is left out.
 */
export const recordDenial = (
  context: Context,
  call: { readonly sessionID: Session.ID; readonly agent?: string; readonly id: Tool.CallID },
  error: Tool.Error,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    const denial = blockedDenial(error);

    if (denial === undefined || !claimRefusal(call.sessionID, call.id, denial.action, denial.resources))
      return Effect.void;

    return refused(context, call.sessionID, {
      agent: call.agent,
      call: call.id,
      action: denial.action,
      resources: denial.resources,
      // A reason is a hook's own; without one the rules refused it.
      refusedBy: denial.reason === undefined ? "rule" : "unknown",
      message: denial.reason ?? error.message,
    });
  }).pipe(Effect.catchCause(() => Effect.void));

const Asked = Schema.Struct({
  sessionID: Session.ID,
  id: Schema.String,
  action: Schema.String,
  resources: Schema.Array(Schema.String),
  save: Schema.optional(Schema.Array(Schema.String)),
  source: Schema.optional(Schema.Struct({ id: Schema.String })),
  message: Schema.optional(Schema.String),
});

const Replied = Schema.Struct({
  sessionID: Session.ID,
  requestID: Schema.String,
  reply: Schema.Literals(["once", "always", "reject"]),
});

const SessionEvent = Schema.Struct({ sessionID: Schema.String, reason: Schema.optional(Schema.String) });

const decodeAsked = Schema.decodeUnknownOption(Asked);
const decodeReplied = Schema.decodeUnknownOption(Replied);
const decodeSession = Schema.decodeUnknownOption(SessionEvent);

export interface ServerEvent {
  readonly type: string;
  readonly data?: unknown;
  readonly location?: { readonly directory: string };
}

/** Far more prompts than are ever open at once, so only ones whose answer never came are dropped. */
const OPEN_LIMIT = 500;

/**
 * Follows the prompts that are open.
 *
 * @param write Writes one line for a session.
 * @param directory The plugin's location, whose prompts end when it closes.
 */
export const createPrompts = (
  write: (sessionID: Session.ID, fields: Fields) => Effect.Effect<void>,
  directory: string,
) => {
  const end = (matches: (prompt: OpenPrompt) => boolean, endedBy: NonNullable<Fields["endedBy"]>) =>
    Effect.suspend(() =>
      Effect.forEach(
        [...shared.prompts].filter(([, prompt]) => matches(prompt)),
        ([request, prompt]) => {
          shared.prompts.delete(request);

          return claim("ended", request)
            ? write(prompt.sessionID, { event: "ended", ...prompt.fields, endedBy })
            : Effect.void;
        },
        { discard: true },
      ),
    );

  const handle = (event: ServerEvent): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (event.type === "permission.asked") {
        const data = decodeAsked(event.data);

        if (Option.isNone(data)) return Effect.void;

        const { sessionID, id, action, resources, save, source, message } = data.value;

        // Each location's instance may hear the same event. Only one keeps and writes it, so a slower one can't
        // reopen a prompt already answered.
        if (!claim("asked", id)) return Effect.void;

        const fields = { request: id, call: source?.id, action, resources, save };

        remember(shared.prompts, id, { sessionID, directory: event.location?.directory, fields }, OPEN_LIMIT);

        return write(sessionID, { event: "asked", ...fields, message });
      }

      if (event.type === "permission.replied") {
        const data = decodeReplied(event.data);

        if (Option.isNone(data)) return Effect.void;

        const { requestID, reply } = data.value;
        const prompt = shared.prompts.get(requestID);

        shared.prompts.delete(requestID);

        // The event doesn't say who answered or through what.
        return claim("answered", requestID)
          ? write(data.value.sessionID, {
              event: "answered",
              request: requestID,
              ...prompt?.fields,
              answer: reply,
              answeredBy: "unknown",
              via: "unknown",
            })
          : Effect.void;
      }

      if (event.type === "session.deleted" || event.type === "session.execution.interrupted") {
        const data = decodeSession(event.data);

        if (Option.isNone(data)) return Effect.void;

        const { sessionID, reason } = data.value;

        const interrupted = Match.value(reason).pipe(
          Match.when("user", () => "stopped" as const),
          Match.when("shutdown", () => "restarted" as const),
          Match.orElse(() => "unknown" as const),
        );

        return end(
          (prompt) => prompt.sessionID === sessionID,
          event.type === "session.deleted" ? "session-ended" : interrupted,
        );
      }

      return Effect.void;
    });

  // Suspended, so it sees the prompts open when it runs, not when it was made.
  return { handle, close: end((prompt) => prompt.directory === directory, "unknown") };
};

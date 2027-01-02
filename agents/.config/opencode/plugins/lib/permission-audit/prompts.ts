/**
 * @file Turns OpenCode's permission and session events into `asked`, `answered` and `ended` lines.
 */

import { Session } from "@opencode/schema/session";
import type { Tool } from "@opencode/schema/tool";
import { Effect, Option, Schema } from "effect";
import { claim, type Fields } from "./record";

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

const Asked = Schema.Struct({
  sessionID: Session.ID,
  id: Schema.String,
  action: Schema.String,
  resources: Schema.Array(Schema.String),
  save: Schema.optional(Schema.Array(Schema.String)),
  source: Schema.optional(Schema.Struct({ id: Schema.String })),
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

interface Prompt {
  readonly sessionID: Session.ID;
  readonly directory?: string;
  readonly fields: Omit<Fields, "event">;
}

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
  const open = new Map<string, Prompt>();

  const end = (matches: (prompt: Prompt) => boolean, endedBy: NonNullable<Fields["endedBy"]>) =>
    Effect.suspend(() =>
      Effect.forEach(
        [...open].filter(([, prompt]) => matches(prompt)),
        ([request, prompt]) => {
          open.delete(request);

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

        const { sessionID, id, action, resources, save, source } = data.value;
        const fields = { request: id, call: source?.id, action, resources, save };

        open.set(id, { sessionID, directory: event.location?.directory, fields });

        // Each location's instance may hear the same event; only one writes it.
        return claim("asked", id) ? write(sessionID, { event: "asked", ...fields }) : Effect.void;
      }

      if (event.type === "permission.replied") {
        const data = decodeReplied(event.data);

        if (Option.isNone(data)) return Effect.void;

        const { requestID, reply } = data.value;
        const prompt = open.get(requestID);

        open.delete(requestID);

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

        return end(
          (prompt) => prompt.sessionID === sessionID,
          event.type === "session.deleted" ? "session-ended" : reason === "user" ? "stopped" : "unknown",
        );
      }

      return Effect.void;
    });

  // Suspended, so it sees the prompts open when it runs, not when it was made.
  return { handle, close: end((prompt) => prompt.directory === directory, "unknown") };
};

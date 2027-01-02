#!/usr/bin/env bun
/**
 * @file Claude Code's side of the permission audit log: a command hook that reads one payload on stdin and writes to the
 * same day files as OpenCode. It prints nothing and always exits 0, so it never changes a permission decision. Register
 * it with `async: true`, so Claude Code never waits for it.
 *
 * - `PermissionRequest`: a prompt, logged as `asked`.
 * - `PermissionDenied`: an auto mode refusal.
 * - `PostToolBatch`: the only event that shows a deny rule or a rejection at a prompt, as the text of the tool result. A
 *   rejection with no note stops the turn before this event, so Claude Code reports nothing for it.
 * - `PreToolUse`: the call after a refusal, logged as `next`. It is only needed while the `follow` directory has a file
 *   in it.
 */

import { Option, Schema } from "effect";
import { type AuditEntry, callResource, cleanBody, formatEntry } from "./entry";
import { machine, readRepository } from "./origin";
import { createFollows, createStore, defaultDirectory } from "./store";

/** IDs go into file names, so only a plain one is taken. */
const Id = Schema.String.check(Schema.isPattern(/^[\w-]+$/));

const common = {
  session_id: Id,
  cwd: Schema.optional(Schema.NonEmptyString),
  agent_id: Schema.optional(Id),
  agent_type: Schema.optional(Schema.String),
};

const call = {
  tool_name: Schema.NonEmptyString,
  tool_input: Schema.optional(Schema.Unknown),
};

const Payload = Schema.Union([
  Schema.Struct({ ...common, ...call, hook_event_name: Schema.Literal("PermissionRequest") }),
  Schema.Struct({
    ...common,
    ...call,
    hook_event_name: Schema.Literal("PermissionDenied"),
    tool_use_id: Id,
    reason: Schema.optional(Schema.String),
  }),
  Schema.Struct({ ...common, ...call, hook_event_name: Schema.Literal("PreToolUse"), tool_use_id: Id }),
  Schema.Struct({
    ...common,
    hook_event_name: Schema.Literal("PostToolBatch"),
    tool_calls: Schema.Array(Schema.Struct({ ...call, tool_use_id: Id, tool_response: Schema.optional(Schema.Unknown) })),
  }),
]);

const decodePayload = Schema.decodeUnknownOption(Schema.fromJsonString(Payload));

const isText = Schema.is(Schema.String);

type Payload = typeof Payload.Type;

type Fields = Pick<
  AuditEntry,
  "event" | "call" | "action" | "resources" | "refusedBy" | "message" | "after" | "next"
>;

/** These put a question to the user through the permission dialog, but grant nothing. */
const QUESTIONS = new Set(["AskUserQuestion", "ExitPlanMode"]);

const REJECTED =
  /^(?:The user doesn't want to proceed with this tool use|Permission for this tool use was denied)\. The tool use was rejected/;

/**
 * Reads a refusal from the result Claude Code gave the model. Any other result is a tool's own output, which is never
 * logged. Auto mode's wording is left out, as `PermissionDenied` covers it.
 */
const denial = (tool: string, response: string): Pick<Fields, "refusedBy" | "message"> | undefined => {
  if (response.startsWith(`Permission to use ${tool} `) && response.includes("has been denied")) {
    return { refusedBy: "rule", message: cleanBody(response) };
  }

  if (/^Claude requested permissions to [\s\S]+, but you haven't granted it yet\.$/.test(response)) {
    return { refusedBy: "unattended" };
  }

  // The second wording is for a call stopped while running, which may have run in part, so it is not a refusal.
  if (!REJECTED.test(response) || response.includes("Correction to the text above")) return undefined;

  const note = /the user said:\n([\s\S]*?)(?:\n\nNote: The user's next message|$)/i.exec(response)?.[1];

  return {
    refusedBy: note !== undefined || response.includes("The user") ? "user" : "unknown",
    message: note === undefined ? undefined : cleanBody(note),
  };
};

const record = async (payload: Payload) => {
  const at = new Date().toISOString();
  const directory = defaultDirectory();
  const store = createStore(directory);
  const follows = createFollows(directory);
  // A subagent shares its parent's session, so its refusals are kept apart.
  const owner = `${payload.session_id}~${payload.agent_id ?? "main"}`;
  let repo: Promise<string | undefined> | undefined;

  const write = async (fields: Fields) => {
    const { cwd } = payload;

    repo ??= cwd === undefined ? Promise.resolve(undefined) : readRepository(cwd);

    await store.append(
      formatEntry({
        ...fields,
        at,
        machine: machine(),
        harness: "claude",
        session: payload.session_id,
        agent: payload.agent_type,
        directory: cwd,
        repository: await repo,
      }),
      at,
    );
  };

  const fieldsFor = (tool: string, input: Schema.Schema.Type<typeof Schema.Unknown>) => {
    const resource = callResource(input);

    return { action: tool, resources: resource === undefined ? [] : [resource] };
  };

  const refused = async (id: string, fields: Omit<Fields, "event">) => {
    await follows.add(owner, id);

    await write({ event: "refused", call: id, ...fields });
  };

  if (payload.hook_event_name === "PostToolBatch") {
    for (const { tool_name, tool_input, tool_use_id, tool_response } of payload.tool_calls) {
      if (QUESTIONS.has(tool_name) || !isText(tool_response)) continue;

      const found = denial(tool_name, tool_response);

      if (found !== undefined) await refused(tool_use_id, { ...fieldsFor(tool_name, tool_input), ...found });
    }

    return;
  }

  const { tool_name, tool_input } = payload;

  if (payload.hook_event_name === "PermissionRequest") {
    if (!QUESTIONS.has(tool_name)) await write({ event: "asked", ...fieldsFor(tool_name, tool_input) });

    return;
  }

  if (payload.hook_event_name === "PermissionDenied") {
    await refused(payload.tool_use_id, {
      ...fieldsFor(tool_name, tool_input),
      refusedBy: "auto-mode",
      message: payload.reason === undefined ? undefined : cleanBody(payload.reason),
    });

    return;
  }

  for (const refusedCall of await follows.take(owner, payload.tool_use_id)) {
    await write({
      event: "next",
      after: "refused",
      call: refusedCall,
      next: { action: tool_name, resource: callResource(tool_input) },
    });
  }
};

try {
  const payload = decodePayload(await Bun.stdin.text());

  if (Option.isSome(payload)) await record(payload.value);
} catch {
  // A log that can't be written never reaches Claude Code.
}

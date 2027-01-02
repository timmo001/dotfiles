/**
 * @file Records permission activity for the audit log. The guards and the audit plugin share it. Every write runs
 * apart from the call it describes, so it can't slow, block or change a permission decision.
 */

import { hostname } from "node:os";
import type { Plugin } from "@opencode/plugin/effect";
import type { Session } from "@opencode/schema/session";
import type { Tool } from "@opencode/schema/tool";
import { Effect } from "effect";
import { runText } from "../process";
import { type AuditEntry, callResource, formatEntry } from "./entry";
import { createStore, defaultDirectory } from "./store";

type SessionGet = ReturnType<Plugin.Context["session"]["get"]>;

/** The part of the plugin context the recorder reads. */
export interface Context {
  readonly session: {
    readonly get: (input: {
      readonly sessionID: Session.ID;
    }) => Effect.Effect<
      Pick<Effect.Success<SessionGet>, "parentID" | "agent" | "location">,
      Effect.Error<SessionGet>
    >;
  };
}

export type Fields = Omit<AuditEntry, "at" | "machine" | "harness" | "session" | "parent" | "directory" | "repository">;

interface Follow {
  readonly after: "refused" | "hinted";
  readonly call?: string;
}

export interface OpenPrompt {
  readonly sessionID: Session.ID;
  readonly directory?: string;
  readonly fields: Omit<Fields, "event">;
}

interface Shared {
  store: ReturnType<typeof createStore>;
  /** Prompts waiting for an answer, by request, so any instance can join an answer to what was asked. */
  readonly prompts: Map<string, OpenPrompt>;
  /** Whether this process has pruned old day files. */
  pruned: boolean;
  /** Refusals and hints waiting for their session's next call. */
  readonly follows: Map<string, Follow[]>;
  /** What has been recorded already, so a second hook or plugin instance leaves it. */
  readonly claimed: Set<string>;
  readonly repositories: Map<string, Promise<string | undefined>>;
}

// The plugins load apart from each other, so what they share lives on the process. A reload keeps the object, so the
// version goes up whenever its shape changes.
const key = Symbol.for("dotfiles.permission-audit.2");
const scope: typeof globalThis & { [key]?: Shared } = globalThis;

export const shared: Shared = (scope[key] ??= {
  store: createStore(defaultDirectory()),
  prompts: new Map(),
  pruned: false,
  follows: new Map(),
  claimed: new Set(),
  repositories: new Map(),
});

/** True the first time these parts are seen together. */
export const claim = (...parts: readonly (string | undefined)[]): boolean => {
  const id = JSON.stringify(parts);

  if (shared.claimed.has(id)) return false;

  if (shared.claimed.size >= 1000) shared.claimed.delete(shared.claimed.values().next().value ?? "");

  shared.claimed.add(id);

  return true;
};

/**
 * True the first time a refusal is seen. A shell call is refused once, and the guard and the failed call may list its
 * resources differently. Code Mode calls share one ID, so theirs are told apart by resource.
 */
export const claimRefusal = (
  sessionID: string,
  call: string | undefined,
  action: string,
  resources: readonly string[],
): boolean =>
  action === "shell" && call !== undefined
    ? claim("refused", sessionID, call)
    : claim("refused", sessionID, call, ...resources);

/** Sets a value, dropping the oldest once the map holds `limit`. */
export const remember = <V>(map: Map<string, V>, id: string, value: V, limit = 200) => {
  if (!map.has(id) && map.size >= limit) map.delete(map.keys().next().value ?? "");
  map.set(id, value);

  return value;
};

// The same name Upkeep knows this machine by.
const machine = () => process.env.UPKEEP_MACHINE || hostname() || process.env.OMARCHY_HOST || undefined;

const readRepository = (directory: string): Promise<string | undefined> =>
  Effect.runPromise(
    runText("git", ["-C", directory, "remote", "get-url", "origin"]).pipe(
      Effect.timeout("2 seconds"),
      // Only a hosted remote has an owner and name; a local path is left out.
      Effect.map(
        (url) => /^(?:[a-z+]+:\/\/|[\w.-]+@[\w.-]+:)\S*?[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1],
      ),
      Effect.catchCause(() => Effect.succeed(undefined)),
    ),
  );

const repository = (directory: string) =>
  shared.repositories.get(directory) ?? remember(shared.repositories, directory, readRepository(directory));

const write = (context: Context, sessionID: Session.ID, at: string, fields: Fields) =>
  Effect.gen(function* () {
    const session = yield* context.session.get({ sessionID }).pipe(
      Effect.timeout("2 seconds"),
      Effect.catchCause(() => Effect.succeed(undefined)),
    );

    const directory = session?.location.directory;

    const repo = directory === undefined ? undefined : yield* Effect.promise(() => repository(directory));

    yield* Effect.promise(() =>
      shared.store.append(
        formatEntry({
          ...fields,
          at,
          machine: machine(),
          harness: "opencode",
          session: sessionID,
          parent: session?.parentID,
          agent: fields.agent ?? session?.agent,
          directory,
          repository: repo,
        }),
        at,
      ),
    );
  });

/** Writes one line in the background. */
export const record = (context: Context, sessionID: Session.ID, fields: Fields): Effect.Effect<void> =>
  Effect.suspend(() =>
    write(context, sessionID, new Date().toISOString(), fields).pipe(
      Effect.catchCause(() => Effect.void),
      Effect.forkDetach,
      Effect.asVoid,
    ),
  ).pipe(Effect.catchCause(() => Effect.void));

export interface Call {
  readonly tool: string;
  readonly sessionID: Session.ID;
  readonly agent?: string;
  readonly id: Tool.CallID;
  readonly input: unknown;
}

/** Records this call as the next one after any refusal or hint its session is waiting on. */
export const sawCall = (context: Context, call: Call): Effect.Effect<void> =>
  Effect.suspend(() => {
    const follows = shared.follows.get(call.sessionID);

    if (follows === undefined) return Effect.void;

    shared.follows.delete(call.sessionID);

    const next = { action: call.tool, resource: callResource(call.input) };

    return Effect.forEach(
      follows,
      (follow) => record(context, call.sessionID, { event: "next", ...follow, agent: call.agent, next }),
      { discard: true },
    );
  }).pipe(Effect.catchCause(() => Effect.void));

const decided = (context: Context, sessionID: Session.ID, event: Follow["after"], fields: Omit<Fields, "event">) =>
  Effect.suspend(() => {
    remember(shared.follows, sessionID, [
      ...(shared.follows.get(sessionID) ?? []),
      { after: event, call: fields.call },
    ]);

    return record(context, sessionID, { event, ...fields });
  }).pipe(Effect.catchCause(() => Effect.void));

export const refused = (context: Context, sessionID: Session.ID, fields: Omit<Fields, "event">) =>
  decided(context, sessionID, "refused", fields);

export const hinted = (context: Context, sessionID: Session.ID, fields: Omit<Fields, "event">) =>
  decided(context, sessionID, "hinted", fields);

/** The fields a refusal or hint about a tool call carries. */
export const callFields = (call: Call): Omit<Fields, "event"> => {
  const resource = callResource(call.input);

  return {
    agent: call.agent,
    call: call.id,
    action: call.tool,
    resources: resource === undefined ? [] : [resource],
  };
};

/** Wraps a guard's `execute.before` hook, so a call it refuses is recorded. The refusal itself is unchanged. */
export const audited =
  <E extends Call, A, R>(context: Context, guard: string, hook: (event: E) => Effect.Effect<A, Tool.Error, R>) =>
  (event: E): Effect.Effect<A, Tool.Error, R> =>
    Effect.suspend(() => {
      // Read before the hook, which may rewrite the input.
      const { tool, sessionID, agent, id, input } = event;

      return hook(event).pipe(
        Effect.tapError((error) => {
          const call: Call = { tool, sessionID, agent, id, input };

          // The refused call may itself be what followed an earlier refusal.
          return sawCall(context, call).pipe(
            Effect.andThen(
              refused(context, sessionID, { ...callFields(call), refusedBy: guard, message: error.message }),
            ),
          );
        }),
      );
    });

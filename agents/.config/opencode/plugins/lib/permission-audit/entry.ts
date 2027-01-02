/**
 * @file The shape of one audit line, and how its text is masked and cut before it is written.
 */

import { flow, Option, Schema } from "effect";
import { redactSecrets } from "./redact";

export interface NextCall {
  readonly action: string;
  readonly resource?: string;
}

export interface AuditEntry {
  readonly at: string;
  readonly machine?: string;
  readonly harness: "opencode" | "claude";
  readonly session?: string;
  readonly parent?: string;
  readonly agent?: string;
  readonly directory?: string;
  readonly repository?: string;
  /** `next` is the follow-up line naming what the session called after a refusal or hint. */
  readonly event: "asked" | "answered" | "ended" | "refused" | "hinted" | "next";
  readonly request?: string;
  readonly call?: string;
  readonly action?: string;
  readonly resources?: readonly string[];
  readonly save?: readonly string[];
  readonly answer?: "once" | "always" | "reject";
  readonly answeredBy?: "user" | "coordinator" | "rule" | "unknown";
  readonly answeredIn?: string;
  readonly via?: "upkeep" | "opencode" | "unknown";
  readonly endedBy?: "session-ended" | "stopped" | "restarted" | "reloaded" | "unknown";
  readonly refusedBy?: string;
  readonly rule?: string;
  readonly message?: string;
  readonly after?: "refused" | "hinted";
  readonly next?: NextCall;
}

export const BODY_LIMIT = 200;

/** A ceiling for any one string, so a huge command can't bloat the log. */
const TEXT_LIMIT = 2000;

const cut = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)}…` : text);

const HEREDOC = /(<<-?[ \t]*\\?(["']?)([A-Za-z_][\w-]*)\2[^\n]*\n)([\s\S]*?)(\n[ \t]*\3(?![\w-])|$)/g;

const QUOTED = /"(?:[^"\\]|\\[\s\S])*"|'[^']*'/g;

const cutBodies = (text: string) =>
  text
    .replace(
      HEREDOC,
      (_match: string, opening: string, _quote: string, _word: string, body: string, closing: string) =>
        `${opening}${cut(body, BODY_LIMIT)}${closing}`,
    )
    .replace(QUOTED, (quoted) =>
      quoted.length > BODY_LIMIT + 2 ? `${quoted[0]}${cut(quoted.slice(1, -1), BODY_LIMIT)}${quoted[0]}` : quoted,
    );

/** Masks secrets first, then cuts heredocs and long quoted bodies, so a cut can't leave part of a secret unmasked. */
export const clean = (text: string): string => cut(cutBodies(redactSecrets(text)), TEXT_LIMIT);

/** For text that is a body as a whole, such as a Code Mode program. */
export const cleanBody = (text: string): string => cut(redactSecrets(text), BODY_LIMIT);

/** The inputs that name what a call acts on. Anything else, file contents above all, is never logged. */
const RESOURCE_KEYS = [
  "command",
  "path",
  "filePath",
  "file_path",
  "notebook_path",
  "pattern",
  "url",
  "query",
] as const;

const Input = Schema.optional(Schema.Unknown);

const CallInput = Schema.Struct({
  command: Input,
  path: Input,
  filePath: Input,
  file_path: Input,
  notebook_path: Input,
  pattern: Input,
  url: Input,
  query: Input,
  code: Input,
});

const isText = Schema.is(Schema.NonEmptyString);

/** What a tool call acts on, masked and cut. Undefined when its input doesn't plainly say. */
export const callResource = flow(
  Schema.decodeUnknownOption(CallInput),
  Option.map((args) => {
    const value = RESOURCE_KEYS.map((key) => args[key]).find(isText);

    if (value !== undefined) return clean(value);

    return isText(args.code) ? cleanBody(args.code) : undefined;
  }),
  Option.getOrUndefined,
);

const KEYS = [
  "at",
  "machine",
  "harness",
  "session",
  "parent",
  "agent",
  "directory",
  "repository",
  "event",
  "request",
  "call",
  "action",
  "resources",
  "save",
  "answer",
  "answeredBy",
  "answeredIn",
  "via",
  "endedBy",
  "refusedBy",
  "rule",
  "message",
  "after",
  "next",
] as const satisfies readonly (keyof AuditEntry)[];

/** One JSON line: known fields only, empty ones left out, free text masked and cut. */
export const formatEntry = (entry: AuditEntry): string => {
  const masked: Partial<AuditEntry> = {
    ...entry,
    // An action can name what it acts on, such as a plugin tool's target.
    action: entry.action && clean(entry.action),
    resources: entry.resources?.map(clean),
    save: entry.save?.map(clean),
    rule: entry.rule && clean(entry.rule),
    message: entry.message && clean(entry.message),
    // `next.resource` comes from `callResource`, already masked and cut.
  };

  return `${JSON.stringify(
    Object.fromEntries(
      KEYS.flatMap((key) => {
        const value = masked[key];

        return value === undefined || value === "" || (Array.isArray(value) && value.length === 0)
          ? []
          : [[key, value]];
      }),
    ),
  )}\n`;
};

/**
 * @file Read-only live view of an OpenCode session, for a Herdr side pane.
 *
 * Prints the session's work as it happens, in the style of OpenCode's own
 * log view: the prompt, thinking, one line per tool call and each reply as
 * rendered markdown. It never sends anything to the session. Once the session
 * goes idle it says how to reopen it, then exits on any key or after a
 * timeout so the pane closes by itself.
 */
import {
  OpenCode,
  type SessionInfo,
  type SessionMessageAssistant,
  type SessionMessageInfo,
} from "@opencode/client";
import { Service } from "@opencode/client/service";
import { Duration, Effect, Option, Schema } from "effect";
import { homedir } from "node:os";

/** Failure to reach OpenCode or read the watched session. */
export class SessionWatchError extends Schema.TaggedError<SessionWatchError>()(
  "SessionWatchError",
  { message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
) {}

type Client = ReturnType<typeof OpenCode.make>;

type AssistantPart = SessionMessageAssistant["content"][number];

type ToolPart = Extract<AssistantPart, { readonly type: "tool" }>;

const ESC = "\x1b[";

const style = {
  reset: `${ESC}0m`,
  bold: `${ESC}1m`,
  dim: `${ESC}2m`,
  italic: `${ESC}3m`,
  red: `${ESC}31m`,
  green: `${ESC}32m`,
  yellow: `${ESC}33m`,
  cyan: `${ESC}36m`,
};

const paint = (codes: string, text: string) => `${codes}${text}${style.reset}`;

const HOME = homedir();

/** Shorten a path under the home directory to `~`. */
const tidyPath = (value: string) =>
  value.startsWith(`${HOME}/`) ? `~${value.slice(HOME.length)}` : value;

/** Keep the first `max` lines of `text`, noting how many were left out. */
const clip = (text: string, max: number) => {
  const lines = text.trimEnd().split("\n");

  return lines.length <= max
    ? lines.join("\n")
    : `${lines.slice(0, max).join("\n")}\n${paint(style.dim, `… ${lines.length - max} more lines`)}`;
};

const oneLine = (text: string, max = 100) => {
  const line = text.replace(/\s+/g, " ").trim();

  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

// The input fields that best say what a tool call does, most telling first.
const ToolInput = Schema.Struct({
  description: Schema.optional(Schema.String),
  command: Schema.optional(Schema.String),
  path: Schema.optional(Schema.String),
  pattern: Schema.optional(Schema.String),
  query: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
  prompt: Schema.optional(Schema.String),
});

const decodeToolInput = Schema.decodeUnknownOption(ToolInput);

/** The most telling input field of a tool call, as one short line. */
const toolSummary = (state: ToolPart["state"]) => {
  const input = Option.getOrElse(
    decodeToolInput(state.input),
    (): typeof ToolInput.Type => ({}),
  );

  const value = [
    input.description,
    input.command,
    input.path === undefined ? undefined : tidyPath(input.path),
    input.pattern,
    input.query,
    input.url,
    input.code,
    input.prompt,
  ].find((field) => field !== undefined && field.trim() !== "");

  return value === undefined ? "" : oneLine(value);
};

// Side panes can be narrow, so follow the pane's width rather than a minimum.
const columns = () => Math.max(20, (process.stdout.columns ?? 80) - 1);

const renderMarkdown = (text: string) =>
  Bun.markdown.ansi(text, { columns: columns(), hyperlinks: true }).trimEnd();

/** Render one assistant part, or `undefined` while it is still streaming. */
const renderPart = (
  part: AssistantPart,
  final: boolean,
): string | undefined => {
  switch (part.type) {
    case "reasoning": {
      if (!final && part.time?.completed === undefined) return undefined;

      if (part.text.trim() === "") return "";

      return paint(
        `${style.dim}${style.italic}`,
        `Thinking: ${clip(part.text.trim(), 6)}`,
      );
    }

    case "text": {
      if (!final) return undefined;

      if (part.text.trim() === "") return "";

      return renderMarkdown(part.text);
    }

    case "tool": {
      const summary = toolSummary(part.state);

      if (part.state.status === "completed")
        return `${paint(style.green, "✓")} ${paint(style.bold, part.name)} ${paint(style.dim, summary)}`;

      if (part.state.status === "error")
        return `${paint(style.red, "✗")} ${paint(style.bold, part.name)} ${paint(style.dim, summary)}\n  ${paint(style.red, oneLine(part.state.error.message, 160))}`;

      return undefined;
    }
  }
};

/** Render a whole non-assistant message once. */
const renderMessage = (message: SessionMessageInfo): string => {
  switch (message.type) {
    case "user":
      return `${paint(style.cyan, "›")} ${clip(message.text, 12)}`;
    case "synthetic":
      return paint(
        style.dim,
        `↳ ${oneLine(message.description ?? message.text, columns() - 4)}`,
      );
    case "compaction":
      return paint(style.dim, "· context compacted");
    default:
      return "";
  }
};

/** Prints each piece of a session once, in order, as it becomes final. */
const makeRenderer = () => {
  const printed = new Set<string>();

  const emit = (key: string, text: string) => {
    printed.add(key);

    if (text !== "") process.stdout.write(`${text}\n\n`);
  };

  /** Print everything new in `messages` (oldest first) that is now final. */
  return (messages: readonly SessionMessageInfo[]) => {
    for (const message of messages) {
      if (message.type !== "assistant") {
        if (!printed.has(message.id)) emit(message.id, renderMessage(message));
        continue;
      }

      const done = message.time.completed !== undefined;

      for (const [index, part] of message.content.entries()) {
        const key = `${message.id}:${index}`;

        if (printed.has(key)) continue;

        const text = renderPart(
          part,
          done || index < message.content.length - 1,
        );

        // Keep the order: nothing after a part that is still streaming.
        if (text === undefined) return;

        emit(key, text);
      }

      if (message.error && !printed.has(`${message.id}:error`))
        emit(
          `${message.id}:error`,
          paint(style.red, `Error: ${oneLine(message.error.message, 200)}`),
        );

      if (!done) return;
    }
  };
};

const request = <A>(label: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new SessionWatchError({
        message: `Could not ${label}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      }),
  });

const PAGE = 200;

/** Every message in the session, oldest first. */
const readMessages = Effect.fn("sessionWatch.readMessages")(function* (
  client: Client,
  sessionID: string,
) {
  const messages: SessionMessageInfo[] = [];
  let cursor: string | undefined;

  for (let page = 0; page < 50; page++) {
    // A cursor already carries its order, so the two can't be sent together.
    const result = yield* request("read the session's messages", () =>
      client.message.list(
        cursor === undefined
          ? { sessionID, order: "asc", limit: PAGE }
          : { sessionID, cursor, limit: PAGE },
      ),
    );

    messages.push(...result.data);

    const next = result.cursor.next;

    if (!next || result.data.length < PAGE) break;
    cursor = next;
  }

  return messages;
});

const isBusy = Effect.fn("sessionWatch.isBusy")(function* (
  client: Client,
  sessionID: string,
) {
  const active = yield* request("read which sessions are running", () =>
    client.session.active(),
  );

  return active[sessionID] !== undefined;
});

const header = (session: SessionInfo) => {
  const model = session.model
    ? `${session.model.providerID}/${session.model.id}${session.model.variant ? `#${session.model.variant}` : ""}`
    : "default model";

  return [
    `${paint(style.bold, `▪ ${session.agent ?? "agent"}`)} ${paint(style.dim, `· ${model}`)}`,
    paint(style.bold, session.title ?? session.id),
    paint(
      style.dim,
      `${session.parentID ? "subagent · " : ""}${tidyPath(session.location.directory)}`,
    ),
    "",
  ].join("\n");
};

/** Wait for any key, or until `timeout` passes, showing the time left. */
const waitToClose = (timeout: Duration.Duration, isRunning: () => boolean) =>
  Effect.callback<"key" | "timeout" | "resumed">((resume) => {
    const deadline = Date.now() + Duration.toMillis(timeout);
    const stdin = process.stdin;
    const raw = stdin.isTTY === true;

    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

      process.stdout.write(
        `\r${ESC}2K${paint(style.dim, `Any key closes · ${time}`)}`,
      );

      if (left === 0) finish("timeout");
      else if (isRunning()) finish("resumed");
    };

    const onKey = () => finish("key");

    const timer = setInterval(tick, 1000);

    const finish = (reason: "key" | "timeout" | "resumed") => {
      clearInterval(timer);
      stdin.off("data", onKey);

      if (raw) stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write(`\r${ESC}2K`);
      resume(Effect.succeed(reason));
    };

    if (raw) stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onKey);
    tick();

    return Effect.sync(() => {
      clearInterval(timer);
      stdin.off("data", onKey);
    });
  });

/**
 * Show an OpenCode session live and read-only until it goes idle, then close
 * on any key or after `closeAfter`.
 */
export const sessionWatch = Effect.fn("sessionWatch")(
  function* (options: {
    readonly sessionId: string;
    readonly closeAfter: Duration.Duration;
  }) {
    const endpoint = yield* request("find the OpenCode service", () =>
      Service.discover(),
    );

    if (!endpoint)
      return yield* new SessionWatchError({
        message: "The OpenCode service isn't running",
      });

    const client = OpenCode.make({
      baseUrl: endpoint.url,
      headers: Service.headers(endpoint),
    });

    const sessionID = options.sessionId;

    const session = yield* request("read the session", () =>
      client.session.get({ sessionID }),
    );

    process.stdout.write(`${header(session)}\n`);

    const render = makeRenderer();
    let running = true;

    // The pane closes on a key or the timeout. If the session picks up more
    // work while the pane waits, carry on showing it instead.
    while (true) {
      while (running) {
        render(yield* readMessages(client, sessionID));
        running = yield* isBusy(client, sessionID);

        if (running) yield* Effect.sleep("1 second");
      }

      render(yield* readMessages(client, sessionID));

      process.stdout.write(
        `${paint(style.green, "■")} ${paint(style.bold, "Done")}\n${paint(style.dim, "Reopen with:")}\n${paint(style.dim, `opencode2 --session ${sessionID}`)}\n\n`,
      );

      let busy = false;

      const poll = setInterval(() => {
        client.session.active().then(
          (active) => {
            busy = active[sessionID] !== undefined;
          },
          () => {},
        );
      }, 2000);

      const reason = yield* waitToClose(options.closeAfter, () => busy).pipe(
        Effect.ensuring(Effect.sync(() => clearInterval(poll))),
      );

      if (reason !== "resumed") return;
      running = true;
    }
  },
  Effect.catchTag("SessionWatchError", (error) =>
    Effect.sync(() => {
      console.error(error.message);
      process.exitCode = 1;
    }),
  ),
);

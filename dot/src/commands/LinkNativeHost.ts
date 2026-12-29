import { join } from "node:path";
import { Effect, FileSystem, Option, Schema, Stdio, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { unpackedExtensionId } from "../lib/dotLinksExtension.js";
import {
  type TrackedCheckout,
  trackedCheckouts,
} from "../lib/trackedCheckouts.js";
import { itemAgentPrompt, itemOwnership } from "../git/itemAgent.js";
import {
  type GitItem,
  gitItemFromGitHubUrl,
  gitItemGitHubUrl,
  gitItemLink,
  pullRequestFromGitHubUrl,
} from "../git/itemLinks.js";
import { HOME_DIR } from "../lib/paths.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { followCopiedPages } from "./OverlayCopy.js";
import type { CopyPage } from "../lib/overlayCopy.js";

const MAX_MESSAGE_BYTES = 1024 * 1024;

/** A request from the dot links extension about the page in a tab. */
const NativeRequest = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literals([
      "resolve",
      "open",
      "review",
      "agent",
      "clear-deps",
      "route",
      "listen",
    ]),
    url: Schema.optionalKey(Schema.String),
  }),
);

/** A request the native host can't answer. */
class NativeHostError extends Schema.TaggedError<NativeHostError>()(
  "NativeHostError",
  { message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
) {}

// Chromium frames each message with a 32-bit length in native byte order,
// which is little-endian on every machine this runs on.
const frameLength = (bytes: Uint8Array) =>
  bytes.byteLength < 4
    ? undefined
    : new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);

const frameEnded = (bytes: Uint8Array) => {
  const length = frameLength(bytes);

  return (
    length !== undefined &&
    (length > MAX_MESSAGE_BYTES || bytes.byteLength >= 4 + length)
  );
};

const readRequest = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;

  const bytes = yield* stdio.stdin.pipe(
    Stream.scan(
      () => new Uint8Array(),
      (buffered, chunk) => {
        const combined = new Uint8Array(buffered.byteLength + chunk.byteLength);

        combined.set(buffered);
        combined.set(chunk, buffered.byteLength);

        return combined;
      },
    ),
    Stream.takeUntil(frameEnded),
    Stream.runLast,
    Effect.mapError(
      (cause) =>
        new NativeHostError({ message: "Could not read the request", cause }),
    ),
  );

  const length = Option.isSome(bytes) ? frameLength(bytes.value) : undefined;

  if (
    Option.isNone(bytes) ||
    length === undefined ||
    length > MAX_MESSAGE_BYTES ||
    bytes.value.byteLength < 4 + length
  )
    return yield* new NativeHostError({ message: "Incomplete request" });

  return yield* Schema.decodeEffect(NativeRequest)(
    new TextDecoder().decode(bytes.value.subarray(4, 4 + length)),
  ).pipe(
    Effect.mapError(
      (cause) => new NativeHostError({ message: "Unsupported request", cause }),
    ),
  );
}).pipe(Effect.withSpan("LinkNativeHost.readRequest"));

/** The host's reply, sent back to the extension as JSON. */
type NativeReply =
  | {
      readonly ok: true;
      readonly link?: string | null;
      readonly listed?: boolean;
      /** The tracked checkout an agent on the issue or pull request opens in. */
      readonly checkout?: string | null;
    }
  | { readonly ok: false; readonly error: string };

const writeFrame = (
  message:
    | NativeReply
    | {
        readonly pages: readonly CopyPage[];
        readonly copied: readonly CopyPage[];
        readonly defluffer?: string;
      },
) => {
  const payload = new TextEncoder().encode(JSON.stringify(message));
  const frame = new Uint8Array(4 + payload.byteLength);

  new DataView(frame.buffer).setUint32(0, payload.byteLength, true);
  frame.set(payload, 4);

  return frame;
};

const writeReply = Effect.fn("LinkNativeHost.writeReply")(function* (
  reply: NativeReply,
) {
  const stdio = yield* Stdio.Stdio;
  const frame = writeFrame(reply);

  yield* Stream.make(frame).pipe(
    Stream.run(stdio.stdout({ endOnDone: false })),
  );
});

// uwsm-app puts the command in its own unit, so it outlives this host and
// Chromium's process group.
const startApp = Effect.fn("LinkNativeHost.startApp")(function* (
  args: readonly string[],
  failure: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  yield* spawner
    .spawn(
      ChildProcess.make("uwsm-app", ["--", ...args], {
        cwd: HOME_DIR,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        detached: true,
      }),
    )
    .pipe(
      Effect.flatMap((child) => child.unref),
      Effect.asVoid,
      Effect.scoped,
      Effect.mapError(
        (cause) => new NativeHostError({ message: failure, cause }),
      ),
    );
});

const itemCheckout = Effect.fn("LinkNativeHost.itemCheckout")(function* (
  item: GitItem,
) {
  const checkouts = yield* trackedCheckouts([item.repo]).pipe(
    Effect.orElseSucceed(() => new Map<string, TrackedCheckout>()),
  );

  return checkouts.get(item.repo.toLowerCase()) ?? null;
});

/**
 * Site Defluffer's ID, loaded unpacked from its tracked checkout; without one,
 * a copy shows the whole window.
 */
const siteDefluffer = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const repo = "timmo001/site-defluffer";
  const checkout = (yield* trackedCheckouts([repo])).get(repo);

  return checkout
    ? unpackedExtensionId(yield* fs.realPath(join(checkout.path, "extension")))
    : undefined;
}).pipe(Effect.catchCause(() => Effect.undefined));

const answer = Effect.gen(function* () {
  const request = yield* readRequest;

  // The one request that keeps the port open, for `dot overlay copy`
  if (request.type === "listen") {
    const defluffer = yield* siteDefluffer;

    yield* followCopiedPages(process.stdin, (copy) => {
      process.stdout.write(writeFrame({ ...copy, defluffer }));
    });

    return undefined;
  }

  const url = request.url ?? "";
  const pull = pullRequestFromGitHubUrl(url);
  const item = gitItemFromGitHubUrl(url) ?? pull;

  if (request.type === "review") {
    if (!pull)
      return yield* new NativeHostError({ message: "Not a pull request" });

    yield* startApp(
      ["plannotator", "review", gitItemGitHubUrl(pull)],
      "Could not start Plannotator",
    );

    return { ok: true } satisfies NativeReply;
  }

  if (request.type === "route") {
    if (!/^https?:\/\//i.test(url))
      return yield* new NativeHostError({ message: "Not a web link" });

    yield* startApp(["dot", "link", "open", url], "Could not open the link");

    return { ok: true } satisfies NativeReply;
  }

  if (request.type === "clear-deps") {
    const executor = yield* CommandExecutor;

    yield* executor.run("upkeep", ["run", "notifications"]).pipe(
      Effect.mapError(
        (cause) =>
          new NativeHostError({
            message: "Could not queue the upkeep notifications job",
            cause,
          }),
      ),
    );

    return { ok: true } satisfies NativeReply;
  }

  if (request.type === "agent") {
    if (!item)
      return yield* new NativeHostError({
        message: "Not an issue or pull request",
      });

    const checkout = yield* itemCheckout(item);

    if (!checkout)
      return yield* new NativeHostError({
        message: `No tracked checkout of ${item.repo}`,
      });

    const prompt = itemAgentPrompt(item, yield* itemOwnership(item));

    yield* startApp(
      [
        "dot",
        "herdr",
        "repo",
        "open",
        "--agent",
        "opencode2",
        "--prompt",
        prompt,
        checkout.name,
        checkout.path,
      ],
      "Could not start an agent",
    );

    return { ok: true } satisfies NativeReply;
  }

  if (request.type === "resolve") {
    if (!item)
      return { ok: true, link: null, listed: false } satisfies NativeReply;

    const checkout = yield* itemCheckout(item);

    return {
      ok: true,
      link: gitItemLink(item),
      listed: false,
      checkout: checkout?.name ?? null,
    } satisfies NativeReply;
  }

  if (!item)
    return yield* new NativeHostError({
      message: "Not an issue or pull request",
    });

  yield* startApp(
    ["dot", "link", "open", gitItemGitHubUrl(item)],
    "Could not open the link",
  );

  return { ok: true } satisfies NativeReply;
});

/**
 * `dot link native-host`: the dot links Chromium extension's native messaging
 * host. Answers one request on stdin, in Chromium's length-prefixed JSON:
 * `resolve` reports a page's `dot://` link (the Git panel no longer lists
 * items, so never as listed), and `open` opens its GitHub page through
 * `dot link open`.
 * `review` opens a pull request in a Plannotator review, from any of its tabs,
 * and `agent` starts an OpenCode agent on an issue or pull request in its
 * tracked checkout. `clear-deps` queues a run of upkeep's `notifications` job
 * now instead of waiting for its schedule. `route` opens any web link through
 * `dot link open`, for links clicked in web app windows.
 * Stdout carries only the reply.
 */
export const linkNativeHost = answer.pipe(
  Effect.catchTag("NativeHostError", (error) =>
    Effect.succeed({ ok: false, error: error.message } satisfies NativeReply),
  ),
  Effect.flatMap((reply) => (reply ? writeReply(reply) : Effect.void)),
  Effect.withSpan("LinkNativeHost"),
);

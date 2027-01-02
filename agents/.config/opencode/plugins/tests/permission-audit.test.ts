// oxlint-disable timmo-effect/prefer-platform-services -- these drive real files directly
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@opencode/schema/agent";
import { AbsolutePath } from "@opencode/schema/schema";
import { Session } from "@opencode/schema/session";
import { Tool } from "@opencode/schema/tool";
import { Effect, Schema } from "effect";
import { type AuditEntry, callResource, clean, formatEntry } from "../lib/permission-audit/entry";
import { Blocked, blockedDenial, createPrompts, recordDenial } from "../lib/permission-audit/prompts";
import { audited, type Context, type Fields, refused, sawCall, shared } from "../lib/permission-audit/record";
import { createStore, prune } from "../lib/permission-audit/store";

const root = await mkdtemp(join(tmpdir(), "permission-audit-"));

afterAll(() => rm(root, { recursive: true, force: true }));

const at = "2027-01-02T10:00:00.000Z";
const session = Session.ID.create();

const context: Context = {
  session: {
    get: () =>
      Effect.succeed({
        parentID: Session.ID.make("ses_parent"),
        agent: Agent.ID.make("build"),
        location: { directory: AbsolutePath.make(root) },
      }),
  },
};

const decodeLine = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

/** Lines written so far by the shared recorder, once its background writes land. */
const lines = async (directory: string) => {
  await Bun.sleep(100);
  await shared.store.flush();

  const files = await readdir(directory).catch(() => []);
  const texts = await Promise.all(files.map((file) => readFile(join(directory, file), "utf8")));

  return texts
    .join("")
    .split("\n")
    .filter(Boolean)
    .map((line) => decodeLine(line));
};

let count = 0;
let directory = "";

beforeEach(() => {
  directory = join(root, `log-${++count}`);
  shared.store = createStore(directory);
  shared.follows.clear();
  shared.claimed.clear();
  shared.prompts.clear();
});

describe("masking and cutting", () => {
  test("masks secrets", () => {
    const masked = clean("curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456' https://example.com");

    expect(masked).toContain("[redacted]");
    expect(masked).not.toContain("abcdefghijklmnop");
  });

  test("cuts a heredoc body to 200 characters and keeps the command around it", () => {
    const masked = clean(`cat <<'EOF' > notes.md\n${"a ".repeat(500)}\nEOF\necho done`);

    expect(masked).toBe(`cat <<'EOF' > notes.md\n${"a ".repeat(100)}…\nEOF\necho done`);
  });

  test("cuts an unterminated heredoc and a long quoted body", () => {
    expect(clean(`cat <<EOF\n${"b ".repeat(500)}`)).toBe(`cat <<EOF\n${"b ".repeat(100)}…`);
    expect(clean(`gh pr create --body "${"c ".repeat(500)}" --draft`)).toBe(
      `gh pr create --body "${"c ".repeat(100)}…" --draft`,
    );
  });

  test("masks before cutting, so a secret across the limit leaves nothing behind", () => {
    const secret = `ghp_${"A1b2C3d4".repeat(5)}`;
    const masked = clean(`cat <<EOF\n${"x ".repeat(90)}${secret}\nEOF`);

    expect(masked).not.toContain("ghp_A1b2");
  });

  test("never takes file contents as a call's resource", () => {
    expect(callResource({ path: "/tmp/a", content: "file text" })).toBe("/tmp/a");
    expect(callResource({ content: "file text", patchText: "patch text" })).toBeUndefined();
    expect(callResource({ code: "x".repeat(500) })).toHaveLength(201);
  });
});

describe("lines", () => {
  test("is one JSON line with unknown and empty fields left out", () => {
    const entry: AuditEntry & { readonly extra: string } = {
      at,
      harness: "opencode",
      event: "asked",
      action: "shell",
      resources: ["echo one\necho two"],
      save: [],
      parent: undefined,
      extra: "no",
    };

    const line = formatEntry(entry);

    expect(line.indexOf("\n")).toBe(line.length - 1);
    expect(Object.keys(JSON.parse(line))).toEqual(["at", "harness", "event", "action", "resources"]);
  });

  test("masks save and message", () => {
    const secret = `ghp_${"A1b2C3d4".repeat(5)}`;
    const line = formatEntry({ at, harness: "opencode", event: "refused", save: [secret], message: `not ${secret}` });

    expect(line).not.toContain(secret);
  });
});

describe("store", () => {
  test("keeps the directory and files to the user", async () => {
    await createStore(directory).append("{}\n", at);

    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, "2027-01-02.jsonl"))).mode & 0o777).toBe(0o600);
  });

  test("swallows a failed write", async () => {
    await writeFile(join(root, "a-file"), "");
    const store = createStore(join(root, "a-file", "log"));

    await store.append("{}\n", at);
    await store.append("{}\n", at);
  });

  test("prunes day files older than 90 days and leaves other files", async () => {
    await createStore(directory).append("{}\n", at);
    const now = Date.parse(at);
    const day = (ago: number) => `${new Date(now - ago * 86_400_000).toISOString().slice(0, 10)}.jsonl`;

    for (const name of [day(89), day(90), day(91), "keep.txt"]) await writeFile(join(directory, name), "");

    await prune(directory, now);

    expect((await readdir(directory)).sort()).toEqual([day(90), day(89), day(0), "keep.txt"].sort());
  });
});

describe("next call", () => {
  const call = (id: string, command: string) => ({
    tool: "shell",
    sessionID: session,
    agent: "build",
    id: Tool.CallID.make(id),
    input: { command },
  });

  test("names the call after a refusal, once", async () => {
    await Effect.runPromise(refused(context, session, { call: "one", refusedBy: "rule" }));
    await Effect.runPromise(sawCall(context, call("two", "git status")));
    await Effect.runPromise(sawCall(context, call("three", "ls")));

    const written = await lines(directory);

    expect(written.map((line) => JSON.stringify(line.event)).sort((a, b) => a.localeCompare(b))).toEqual([
      '"next"',
      '"refused"',
    ]);
    expect(written.find((line) => line.event === "next")).toMatchObject({
      after: "refused",
      call: "one",
      next: { action: "shell", resource: "git status" },
      parent: "ses_parent",
      harness: "opencode",
    });
  });

  test("records a guard's refusal without changing it, and a refused retry as the next call", async () => {
    const error = new Tool.Error({ message: "Not that" });
    const hook = audited(context, "notes-guard", () => Effect.fail(error));

    expect(await Effect.runPromise(Effect.flip(hook(call("one", "first"))))).toBe(error);
    await Effect.runPromise(Effect.flip(hook(call("two", "second"))));

    const written = await lines(directory);

    expect(written.filter((line) => line.event === "refused")).toHaveLength(2);
    expect(written.find((line) => line.event === "next")).toMatchObject({ call: "one", next: { resource: "second" } });
  });

  test("a failed write leaves the refusal as it was", async () => {
    await writeFile(join(root, "blocker"), "");
    shared.store = createStore(join(root, "blocker", "log"));
    const error = new Tool.Error({ message: "Not that" });

    const hook = audited(context, "notes-guard", () => Effect.fail(error));

    expect(await Effect.runPromise(Effect.flip(hook(call("one", "first"))))).toBe(error);
    await Bun.sleep(100);
  });
});

describe("prompts", () => {
  const asked = {
    type: "permission.asked",
    data: {
      sessionID: session,
      id: "per_1",
      action: "shell",
      resources: ["git push"],
      save: ["git push *"],
      source: { id: "call_1" },
    },
    location: { directory: "/work" },
  };

  const follow = () => {
    const written: Fields[] = [];
    const prompts = createPrompts((_, fields) => Effect.sync(() => void written.push(fields)), "/work");

    return { written, prompts };
  };

  test("joins an answer to what was asked, once across instances", async () => {
    const first = follow();
    const second = follow();
    const replied = { type: "permission.replied", data: { sessionID: session, requestID: "per_1", reply: "always" } };

    for (const event of [asked, replied])
      for (const instance of [first, second]) await Effect.runPromise(instance.prompts.handle(event));

    await Effect.runPromise(first.prompts.close);

    expect(second.written).toEqual([]);
    expect(first.written).toMatchObject([
      { event: "asked", request: "per_1", call: "call_1", save: ["git push *"] },
      { event: "answered", answer: "always", action: "shell", answeredBy: "unknown", via: "unknown" },
    ]);
  });

  test("ends open prompts when the session is stopped or deleted, or the location closes", async () => {
    const stopped = { type: "session.execution.interrupted", data: { sessionID: session, reason: "user" } };
    const deleted = { type: "session.deleted", data: { sessionID: session } };
    const shutdown = { type: "session.execution.interrupted", data: { sessionID: session, reason: "shutdown" } };
    const endings: unknown[] = [];

    for (const [id, end] of [["per_2", stopped], ["per_3", deleted], ["per_4", undefined], ["per_5", shutdown]] as const) {
      const { written, prompts } = follow();

      await Effect.runPromise(prompts.handle({ ...asked, data: { ...asked.data, id } }));
      await Effect.runPromise(end === undefined ? prompts.close : prompts.handle(end));
      endings.push(written.at(-1)?.endedBy);
    }

    expect(endings).toEqual(["stopped", "session-ended", "unknown", "restarted"]);
  });

  test("joins an answer heard only by another instance, and never reopens it", async () => {
    const first = follow();
    const second = follow();
    const replied = { type: "permission.replied", data: { sessionID: session, requestID: "per_1", reply: "once" } };

    await Effect.runPromise(first.prompts.handle(asked));
    await Effect.runPromise(second.prompts.handle(replied));
    await Effect.runPromise(second.prompts.handle(asked));
    await Effect.runPromise(second.prompts.close);

    expect(second.written).toMatchObject([
      { event: "answered", call: "call_1", action: "shell", resources: ["git push"], save: ["git push *"] },
    ]);
    expect(shared.prompts.size).toBe(0);
  });

  test("keeps at most 500 open prompts, dropping the oldest", async () => {
    const { prompts } = follow();

    for (let id = 0; id <= 500; id++)
      await Effect.runPromise(prompts.handle({ ...asked, data: { ...asked.data, id: `per_${id}` } }));

    expect(shared.prompts.size).toBe(500);
    expect(shared.prompts.has("per_0")).toBe(false);
    expect(shared.prompts.has("per_500")).toBe(true);
  });

  test("puts a prompt's message on the asked line only", async () => {
    const { written, prompts } = follow();
    const replied = { type: "permission.replied", data: { sessionID: session, requestID: "per_1", reply: "once" } };

    await Effect.runPromise(prompts.handle({ ...asked, data: { ...asked.data, message: "Pushes to main" } }));
    await Effect.runPromise(prompts.handle(replied));

    expect(written.map((fields) => fields.message)).toEqual(["Pushes to main", undefined]);
  });

  test("records a caught write denial once when the failed call is seen too", async () => {
    const call = { sessionID: session, agent: "build", id: Tool.CallID.make("call_1") };

    const denied = (resource: string) =>
      new Tool.Error({
        message: "Denied",
        error: Blocked.make({ permission: "git.write push", resources: [resource] }),
      });

    // The assert, then the failed call, then another write of the same program.
    for (const resource of ["git_push", "git_push", "git_tag"])
      await Effect.runPromise(recordDenial(context, call, denied(resource)));

    await Effect.runPromise(recordDenial(context, call, new Tool.Error({ message: "Rejected" })));

    const written = await lines(directory);

    expect(written.map((line) => JSON.stringify(line.resources)).sort((a, b) => a.localeCompare(b))).toEqual([
      '["git_push"]',
      '["git_tag"]',
    ]);
    expect(written[0]).toMatchObject({ event: "refused", call: "call_1", refusedBy: "rule", message: "Denied" });
  });

  test("finds a rule denial however it is wrapped, and no other failure", () => {
    const blocked = Blocked.make({ permission: "read", resources: ["a"] });
    const wrapped = new Tool.Error({ message: "Failed", error: { error: blocked } });

    expect(blockedDenial(wrapped)).toEqual({
      action: "read",
      resources: ["a"],
      reason: undefined,
    });
    expect(blockedDenial(new Tool.Error({ message: "Failed" }))).toBeUndefined();
  });
});

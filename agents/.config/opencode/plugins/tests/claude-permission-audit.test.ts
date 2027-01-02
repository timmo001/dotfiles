// oxlint-disable timmo-effect/prefer-platform-services -- these drive the hook as Claude Code does, on real files
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Schema } from "effect";
import { hostedRepository } from "../lib/permission-audit/origin";

const hook = join(import.meta.dir, "..", "lib", "permission-audit", "claude-hook.ts");
const root = await mkdtemp(join(tmpdir(), "claude-permission-audit-"));

afterAll(() => rm(root, { recursive: true, force: true }));

const decodeLine = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

let count = 0;
let state = "";
let directory = "";

beforeEach(() => {
  state = join(root, `state-${++count}`);
  directory = join(state, "opencode", "permission-audit");
});

const run = async (stdin: string) => {
  const child = Bun.spawn(["bun", "--no-install", hook], {
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, XDG_STATE_HOME: state, UPKEEP_MACHINE: "test-machine" },
  });

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { stdout, stderr, exitCode };
};

const silent = { stdout: "", stderr: "", exitCode: 0 };

const send = async (payload: Record<string, Schema.Json>) => {
  expect(await run(JSON.stringify(payload))).toEqual(silent);
};

const text = async () => {
  const files = (await readdir(directory).catch(() => [])).filter((name) => name.endsWith(".jsonl"));

  return (await Promise.all(files.map((name) => readFile(join(directory, name), "utf8")))).join("");
};

const lines = async () =>
  (await text())
    .split("\n")
    .filter(Boolean)
    .map((line) => decodeLine(line));

// The shapes Claude Code 2.1.358 sends, captured from a real session.
const common = (event: string) => ({
  session_id: "fd205645-b12e-4d08-a01e-334264104a23",
  transcript_path: "/nowhere/transcript.jsonl",
  cwd: root,
  permission_mode: "default",
  hook_event_name: event,
});

const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command, description: "Do the thing" } });

const preToolUse = (id: string, command: string) => send({ ...common("PreToolUse"), ...bash(command), tool_use_id: id });

const batch = (id: string, command: string, response: Schema.Json) =>
  send({ ...common("PostToolBatch"), tool_calls: [{ ...bash(command), tool_use_id: id, tool_response: response }] });

const rejected =
  "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";

describe("prompts", () => {
  test("a prompt is logged as asked", async () => {
    await send({ ...common("PermissionRequest"), ...bash("touch a"), permission_suggestions: [] });

    expect(await lines()).toEqual([
      {
        at: expect.any(String),
        machine: "test-machine",
        harness: "claude",
        session: "fd205645-b12e-4d08-a01e-334264104a23",
        directory: root,
        event: "asked",
        action: "Bash",
        resources: ["touch a"],
      },
    ]);
  });

  test("the repository and the subagent are named", async () => {
    const repo = join(root, "repo");

    await Bun.spawn(["git", "init", "-q", repo]).exited;
    await Bun.spawn(["git", "-C", repo, "remote", "add", "origin", "git@github.com:owner/name.git"]).exited;
    await send({ ...common("PermissionRequest"), ...bash("ls"), cwd: repo, agent_id: "a1", agent_type: "Explore" });

    expect((await lines())[0]).toMatchObject({ repository: "owner/name", agent: "Explore" });
  });

  test("secrets are masked and file contents are left out", async () => {
    await send({ ...common("PermissionRequest"), ...bash("curl -H 'Authorization: Bearer abc123def456ghi789' x") });
    await send({
      ...common("PermissionRequest"),
      tool_name: "Write",
      tool_input: { file_path: "/tmp/out.txt", content: "private file body" },
    });
    await send({ ...common("PermissionRequest"), ...bash(`cat <<EOF\n${"y".repeat(500)}\nEOF`) });

    const log = await text();

    expect(log).toContain("[redacted]");
    expect(log).not.toContain("abc123def456ghi789");
    expect(log).toContain("/tmp/out.txt");
    expect(log).not.toContain("private file body");
    expect(log).not.toContain("y".repeat(201));
  });

  test("a question dialog is not a permission prompt", async () => {
    await send({ ...common("PermissionRequest"), tool_name: "AskUserQuestion", tool_input: { questions: [] } });

    expect(await lines()).toEqual([]);
  });

  test("only the user can read the log", async () => {
    await send({ ...common("PermissionRequest"), ...bash("ls") });

    const [file = ""] = await readdir(directory);

    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, file))).mode & 0o777).toBe(0o600);
  });
});

describe("refusals", () => {
  test("auto mode's refusal, then the next call once", async () => {
    await send({
      ...common("PermissionDenied"),
      ...bash("rm -rf /tmp/build"),
      tool_use_id: "toolu_1",
      reason: "[Irreversible Local Destruction]",
    });
    // The refused call's own hook can run late, and is not what came next.
    await preToolUse("toolu_1", "rm -rf /tmp/build");
    await preToolUse("toolu_2", "ls /tmp/build");
    await preToolUse("toolu_3", "ls");

    expect(await lines()).toMatchObject([
      { event: "refused", call: "toolu_1", refusedBy: "auto-mode", message: "[Irreversible Local Destruction]" },
      { event: "next", after: "refused", call: "toolu_1", next: { action: "Bash", resource: "ls /tmp/build" } },
    ]);
  });

  test("a deny rule, a rejection with a note and an unanswerable prompt", async () => {
    await batch("toolu_1", "touch a", "Permission to use Bash with command touch a has been denied.");
    await batch(
      "toolu_2",
      "touch b",
      `${rejected} To tell you how to proceed, the user said:\nrun true instead\n\nNote: The user's next message may contain a correction or preference.`,
    );
    await batch("toolu_3", "touch c", "Claude requested permissions to use Bash, but you haven't granted it yet.");

    expect(await lines()).toMatchObject([
      { event: "refused", call: "toolu_1", refusedBy: "rule", resources: ["touch a"] },
      { event: "refused", call: "toolu_2", refusedBy: "user", message: "run true instead" },
      { event: "refused", call: "toolu_3", refusedBy: "unattended" },
    ]);
  });

  test("a tool's own output and failures are never logged", async () => {
    await batch("toolu_1", "cat notes", "private output: Permission to use Bash has been denied.");
    await batch("toolu_2", "false", "Exit code 1");
    await batch("toolu_3", "cat image", [{ type: "text", text: "private block" }]);
    await send({ ...common("PostToolUseFailure"), ...bash("false"), tool_use_id: "toolu_4", error: "Exit code 1" });

    expect(await lines()).toEqual([]);
  });

  test("a file left by an ended session is removed", async () => {
    const stale = join(directory, "follow", "old~main~toolu_0");

    await mkdir(join(directory, "follow"), { recursive: true });
    await writeFile(stale, "");
    await utimes(stale, new Date(0), new Date(0));
    await preToolUse("toolu_1", "ls");

    expect(await readdir(join(directory, "follow"))).toEqual([]);
    expect(await lines()).toEqual([]);
  });
});

test("only a hosted remote names a repository", () => {
  for (const url of [
    "git@github.com:owner/name.git",
    "https://github.com/owner/name",
    "ssh://git@github.com:22/owner/name.git",
    "https://gitlab.com/group/owner/name.git",
  ]) {
    expect(hostedRepository(url)).toBe("owner/name");
  }

  expect(hostedRepository("/srv/git/owner/name")).toBeUndefined();
  expect(hostedRepository("file:///srv/git/owner/name")).toBeUndefined();
});

describe("failures", () => {
  test("malformed stdin writes nothing and exits 0", async () => {
    for (const stdin of ["", "not json", "{}", '{"hook_event_name":"PreToolUse","session_id":"../../x"}']) {
      expect(await run(stdin)).toEqual(silent);
    }

    expect(await lines()).toEqual([]);
  });

  test("an unwritable directory is silent", async () => {
    await mkdir(state, { recursive: true });
    await chmod(state, 0o500);
    await send({ ...common("PermissionDenied"), ...bash("ls"), tool_use_id: "toolu_1" });
    await chmod(state, 0o700);

    expect(await lines()).toEqual([]);
  });
});

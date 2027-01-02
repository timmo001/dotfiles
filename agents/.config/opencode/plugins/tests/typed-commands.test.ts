// oxlint-disable timmo-effect/prefer-platform-services -- these drive real files directly
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Tool } from "@opencode/schema/tool";
import type { PermissionEvaluation } from "@opencode/plugin/effect/permission";
import { Effect, Schema } from "effect";
import plugin from "../cli-tools";
import { blockedCommandLine } from "../env-protection";
import { ghJobs } from "../lib/cli-tools/gh";
import { gitNamespace } from "../lib/cli-tools/git";
import { jobsNamespace } from "../lib/cli-tools/jobs";
import { miseNamespace } from "../lib/cli-tools/mise";
import { bunNamespace, pnpmNamespace } from "../lib/cli-tools/package-managers";
import { evaluateRules, type PermissionRule, strictest } from "../lib/cli-tools/permission-policy";
import type { CliInput, ClientNamespace, ClientTool } from "../lib/cli-tools/tool";

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  { action: "shell", resource: "env *", effect: "ask" },
  { action: "shell", resource: "sudo *", effect: "ask" },
  { action: "shell", resource: "gh pr merge *", effect: "ask" },
  { action: "shell", resource: "rm -rf /*", effect: "deny" },
  { action: "shell", resource: "slice-denied *", effect: "deny" },
  { action: "shell", resource: "slice-asks *", effect: "ask" },
  { action: "shell.listed", resource: "*ha core restart*", effect: "ask" },
];

interface Request {
  readonly action: string;
  readonly resources: readonly string[];
  readonly save?: readonly string[];
  readonly metadata?: PermissionEvaluation["metadata"];
}

interface Evaluation extends Request {
  effect: "allow" | "ask" | "deny";
  message?: string;
}

interface Registered {
  readonly name: string;
  readonly options: { readonly namespace: string };
  readonly execute: (input: CliInput, caller: typeof call) => Effect.Effect<{ output: unknown }, Tool.Error>;
}

interface Draft {
  readonly namespace: () => void;
  readonly add: (entry: Registered) => void;
}

const requests: Evaluation[] = [];
const tools = new Map<string, Registered>();
let evaluate: ((event: Evaluation) => Effect.Effect<void>) | undefined;
let directory = "";

const call = { sessionID: "ses_test", agent: "build", messageID: "msg_test", id: "call_test" };

// Core's part: the rules on each resource, then the plugin's hook unless they deny. Every prompt is rejected.
const context = {
  session: { get: () => Effect.succeed({ location: { directory }, agent: "build", permissions: [] }) },
  agent: { get: () => Effect.succeed({ data: { permissions: rules } }) },
  permission: {
    hook: (_: string, hook: typeof evaluate) => Effect.sync(() => void (evaluate = hook)),
    assert: (request: Request) =>
      Effect.gen(function* () {
        const event: Evaluation = {
          ...call,
          ...request,
          effect: strictest(request.resources.map((resource) => evaluateRules(rules, request.action, resource))),
        };

        if (event.effect !== "deny" && evaluate !== undefined) yield* evaluate(event);

        requests.push(event);

        if (event.effect !== "allow")
          return yield* Effect.fail(new Tool.Error({ message: `${event.effect}: ${event.message ?? ""}` }));
      }),
  },
  tool: {
    hook: () => Effect.void,
    list: () => Effect.succeed([]),
    transform: (register: (draft: Draft) => void) =>
      Effect.sync(() =>
        register({
          namespace: () => undefined,
          add: (entry) => void tools.set(`${entry.options.namespace}.${entry.name}`, entry),
        }),
      ),
  },
};

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "typed-commands-"));

  await writeFile(
    join(directory, "mise.toml"),
    `[tasks.fails]\nrun = 'for i in $(seq 1 40); do echo "line $i $GREETING"; done; exit 3'\n[tasks.says]\nrun = 'echo said'\n`,
  );
  await writeFile(join(directory, "hello.ts"), "console.log(process.argv[2], process.env.GREETING);\n");

  // @ts-expect-error -- the fake has only what this plugin uses of the host
  await Effect.runPromise(Effect.scoped(plugin.effect(context)));
}, 60_000);

afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
});

const run = async (name: string, input: CliInput) => {
  requests.length = 0;

  const registered = tools.get(name);

  if (registered === undefined) throw new Error(`no tool ${name}`);

  return Effect.runPromise(
    registered.execute(input, call).pipe(
      Effect.map((result) => ({ output: result.output, refused: "" })),
      Effect.catch((error) => Effect.succeed({ output: undefined, refused: error.message })),
    ),
  );
};

const find = (namespaces: readonly ClientNamespace[], name: string): ClientTool => {
  const found = namespaces
    .flatMap((namespace) => namespace.tools.map((tool) => [`${namespace.command}.${tool.name}`, tool] as const))
    .find(([id]) => id === name)?.[1];

  if (found === undefined) throw new Error(`no tool ${name}`);

  return found;
};

const own = [miseNamespace, bunNamespace, pnpmNamespace, gitNamespace];

const prepare = (name: string, input: CliInput) =>
  Effect.runPromise(find(own, name).prepare(input, { directory, sessionID: "ses_test" }));

/** What the rules and hook say about a call, without running it. */
const verdict = async (name: string, input: CliInput) => {
  const { shell } = await prepare(name, input);

  if (shell === undefined) throw new Error(`${name} isn't judged by the shell's rules`);

  const event: Evaluation = {
    ...call,
    action: "shell",
    resources: [shell.command],
    metadata: { typedLine: shell },
    effect: evaluateRules(rules, "shell", shell.command),
  };

  if (event.effect !== "deny" && evaluate !== undefined) await Effect.runPromise(evaluate(event));

  return event.effect;
};

const Finished = Schema.Struct({ exitCode: Schema.Number, output: Schema.String });
const finished = Schema.decodeUnknownSync(Finished);

describe("mise.run", () => {
  test("takes one task by name", async () => {
    const { output } = await run("mise.run", { directory, task: "says" });

    expect(finished(output)).toMatchObject({ exitCode: 0 });
    expect(finished(output).output).toContain("said");
  });

  test("returns a failing task's exit code and all its output", async () => {
    const { output, refused } = await run("mise.run", {
      directory,
      tasks: [{ name: "fails" }],
      env: { GREETING: "hi there" },
    });

    expect(refused).toBe("");
    expect(finished(output).exitCode).not.toBe(0);
    expect(finished(output).output).toContain("line 1 hi there");
    expect(finished(output).output).toContain("line 40 hi there");
    expect(requests.map((request) => request.action)).toEqual(["shell", "mise.write run fails"]);
  });

  test("shows agents both ways to name a task, and still takes a directory", () => {
    const run = find(own, "mise.run");

    if (!Schema.isSchema(run.input)) throw new Error("mise.run has no schema");


    expect(Schema.toJsonSchemaDocument(run.input).schema).toMatchObject({
      type: "object",
      properties: { directory: {}, task: {}, args: {}, tasks: {}, env: {} },
    });
    expect(run.directory).toBe(true);
  });

  test.each<CliInput>([
    {},
    { task: "says", tasks: [{ name: "says" }] },
    { tasks: [{ name: "says" }], args: ["x"] },
    { task: "--cd=/" },
    { task: "says", env: { "A B": "1" } },
  ])("refuses %j", async (input) => {
    expect((await run("mise.run", input)).refused).toContain("Invalid input");
  });
});

describe("mise.exec", () => {
  test("runs a harmless command and judges it", async () => {
    const { output } = await run("mise.exec", { directory, command: "echo", args: ["a b", "it's"] });

    expect(finished(output)).toMatchObject({ exitCode: 0, output: "a b it's" });
    expect(requests.find((request) => request.action === "shell")?.resources).toEqual([`echo 'a b' 'it'\\''s'`]);
  });

  test("is refused by a deny rule before it runs", async () => {
    const { refused } = await run("mise.exec", { directory, command: "slice-denied", args: ["x"] });

    expect(refused).toStartWith("deny");
  });

  test("asks where the shell would", async () => {
    const { refused } = await run("mise.exec", { directory, command: "slice-asks", args: ["x"] });

    expect(refused).toStartWith("ask");
    expect(requests.map((request) => request.action)).toEqual(["shell"]);
  });

  test.each([
    [{ command: "rm", args: ["-rf", "~"] }, "deny"],
    [{ command: "rm", args: ["-rf", "/"] }, "deny"],
    [{ command: "bash", args: ["-c", "rm -rf ~"] }, "deny"],
    [{ command: "bash", args: ["-c", "slice-denied x"] }, "deny"],
    [{ command: "env" }, "deny"],
    [{ command: "env", args: ["slice-denied", "x"] }, "deny"],
    [{ command: "sudo", args: ["ls"] }, "ask"],
    [{ command: "gh", args: ["pr", "merge", "1"] }, "ask"],
    [{ command: "gh", args: ["pr", "merge", "1"], env: { GH_TOKEN: "x" } }, "ask"],
    [{ command: "ls", env: { MISE_TRUSTED_CONFIG_PATHS: "/somewhere" } }, "deny"],
    [{ command: "ls" }, "allow"],
    [{ command: "ls", env: { FOO: "$(slice-denied x)" } }, "allow"],
  ] as const)("judges %j as %s", async (input, effect) => {
    expect(await verdict("mise.exec", input)).toBe(effect);
  });

  test.each(["LD_PRELOAD", "PATH", "NODE_OPTIONS", "BUN_OPTIONS", "BASH_ENV", "GIT_SSH_COMMAND", "MISE_YES"])(
    "asks every time when %s is set",
    async (name) => {
      const input = { command: "ls", env: { [name]: "/tmp/x" } };

      expect(await verdict("mise.exec", input)).toBe("ask");
      await run("mise.exec", input);
      expect(requests.at(-1)?.save).toEqual([]);
    },
  );

  test.each<CliInput>([{ command: "-c" }, { command: "ls", tools: ["--command=rm -rf ~"] }])(
    "takes no option of mise's own as %j",
    async (input) => {
      expect((await run("mise.exec", input)).refused).toContain("Invalid input");
    },
  );

  test("doesn't answer mise's trust question", async () => {
    expect((await prepare("mise.exec", { command: "ls" })).job?.args).toEqual(["exec", "--", "ls"]);
  });

  test("is stopped from reading .env files, as the shell is", async () => {
    const { refused } = await run("mise.exec", { directory, command: "cat", args: [".env"] });

    expect(refused).not.toBe("");
    expect(requests).toEqual([]);
    expect(blockedCommandLine("cat .env", directory, [])).toBeDefined();
  });
});

describe("bun and pnpm", () => {
  test("bun.script runs a file with arguments and variables", async () => {
    const { output } = await run("bun.script", {
      directory,
      path: "hello.ts",
      args: ["first"],
      env: { GREETING: "hi" },
    });

    expect(finished(output)).toMatchObject({ exitCode: 0, output: "first hi" });
    expect(requests.find((request) => request.action === "shell")?.resources).toEqual(["bun ./hello.ts first"]);
  });

  test("bun.eval runs code and returns a failure whole", async () => {
    const { output } = await run("bun.eval", { directory, code: "console.log('out'); process.exit(2)" });

    expect(finished(output)).toMatchObject({ exitCode: 2, output: "out" });
    expect(requests.map((request) => request.action)).toContain("shell");
  });

  test("a bare script name is never one of bun's commands", async () => {
    expect((await prepare("bun.script", { path: "x" })).shell?.command).toBe("bun ./x");
  });

  test.each([
    ["bun.run", { script: "test" }],
    ["bun.test", {}],
    ["bun.exec", { command: "tsc" }],
    ["bun.script", { path: "a.ts" }],
    ["bun.eval", { code: "1" }],
    ["pnpm.run", { script: "test" }],
    ["pnpm.exec", { command: "tsc" }],
  ] as const)("%s takes variables and asks for one that swaps what runs", async (name, input) => {
    expect(await verdict(name, { ...input, env: { CI: "1" } })).toBe("allow");
    expect(await verdict(name, { ...input, env: { NODE_OPTIONS: "--require /tmp/x.js" } })).toBe("ask");
  });

  test("without variables, a script keeps only its own permission", async () => {
    expect((await prepare("bun.run", { script: "test" })).shell).toBeUndefined();
    expect((await prepare("pnpm.exec", { command: "tsc" })).shell).toBeUndefined();
  });

  test.each([
    ["bun.script", { path: "-e" }],
    ["bun.run", { script: "-e" }],
    ["pnpm.exec", { command: "-c", args: ["rm -rf ~"] }],
  ] as const)("%s takes no option in place of a name: %j", async (name, input) => {
    const error = await Effect.runPromise(
      find(own, name).prepare(input, { directory, sessionID: "ses_test" }).pipe(Effect.flip),
    );

    expect(error.message).toContain("Invalid input");
  });
});

describe("jobs.start", () => {
  const jobs = jobsNamespace([miseNamespace, bunNamespace, pnpmNamespace, gitNamespace, ghJobs]);

  const start = (tool: string, input: CliInput) =>
    Effect.runPromise(
      find([jobs], "jobs.start").prepare({ tool, input }, { directory, sessionID: "ses_test" }).pipe(
        Effect.map((prepared) => ({ ...prepared, refused: "" })),
        Effect.catch((error) =>
          Effect.succeed({ refused: error.message, permission: undefined, resource: undefined }),
        ),
      ),
    );

  test.each([
    ["mise.run", { task: "says" }, "says"],
    ["mise.exec", { command: "ls" }, "ls"],
    ["bun.run", { script: "test" }, "test"],
    ["bun.test", {}, "all"],
    ["bun.script", { path: "a.ts" }, "a.ts"],
    ["pnpm.run", { script: "test" }, "test"],
    ["git.fetch", {}, "origin"],
    ["git.pull", {}, undefined],
    ["gh.run_watch", { runId: 1, repo: "o/r" }, undefined],
  ] as const)("runs %s with that tool's own permission", async (tool, input, resource) => {
    const prepared = await start(tool, input);
    const [namespace, name] = tool.split(".");

    expect(prepared.refused).toBe("");
    expect(prepared.permission).toMatchObject({ namespace, tool: name });
    expect(prepared.resource).toBe(resource);
  });

  test("keeps a tool that always asks doing so", async () => {
    const prepared = await start("git.push_with_lease", { refs: [{ rev: "HEAD", branch: "b", expected: "" }] });

    expect(prepared.permission?.alwaysAsk).toBe(true);
  });

  test("says what it can run for a tool it can't", async () => {
    const { refused } = await start("git.status", {});

    expect(refused).toContain("mise.run");
    expect(refused).toContain("git.fetch");
  });

  test("judges the command before a job starts", async () => {
    expect((await run("jobs.start", { tool: "mise.exec", input: { directory, command: "slice-denied", args: ["x"] } })).refused)
      .toStartWith("deny");
    expect((await run("jobs.start", { tool: "bun.eval", input: { code: "1", env: { PATH: "/tmp" } } })).refused)
      .toStartWith("ask");
  });
});

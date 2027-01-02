// oxlint-disable timmo-effect/prefer-platform-services -- these drive real files directly
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Tool } from "@opencode/schema/tool";
import type { PermissionEvaluation } from "@opencode/plugin/effect/permission";
import { Effect, Schema } from "effect";
import plugin from "../cli-tools";
import { blockedCommandLine } from "../env-protection";
import { externalDirectory } from "../lib/cli-tools/external-directory";
import { ghJobs } from "../lib/cli-tools/gh";
import { gitNamespace } from "../lib/cli-tools/git";
import { jobsNamespace } from "../lib/cli-tools/jobs";
import { miseNamespace } from "../lib/cli-tools/mise";
import {
  aubeNamespace,
  bunNamespace,
  npmNamespace,
  pnpmNamespace,
  yarnNamespace,
} from "../lib/cli-tools/package-managers";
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
  { action: "external_directory", resource: "*", effect: "ask" },
  { action: "read", resource: "**/unreadable/**", effect: "deny" },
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

  // The tools trust no config on their own; name mise.toml explicitly so CI=true still writes a trust record.
  await Bun.$`mise trust mise.toml`.cwd(directory).quiet();

  // @ts-expect-error -- the fake has only what this plugin uses of the host
  await Effect.runPromise(Effect.scoped(plugin.effect(context)));
}, 60_000);

afterAll(async () => {
  await Bun.$`mise trust --untrust mise.toml`.cwd(directory).quiet().nothrow();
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

const managers = [bunNamespace, pnpmNamespace, npmNamespace, yarnNamespace, aubeNamespace];

const own = [miseNamespace, gitNamespace, ...managers];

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

  test.each<[string, CliInput]>([
    ["mise.tasks", {}],
    ["mise.env", {}],
    ["mise.run", { task: "says" }],
    ["mise.exec", { command: "echo" }],
  ])("%s never trusts a config by itself", async (name, input) => {
    const untrusted = join(directory, "untrusted");

    await mkdir(untrusted, { recursive: true });
    await writeFile(join(untrusted, "mise.toml"), `[env]\nA = "{{ 'x' }}"\n[tasks.says]\nrun = 'echo said'\n`);

    const { output, refused } = await run(name, { ...input, directory: untrusted });

    expect(`${refused}${JSON.stringify(output)}`).toContain("not trusted");
    expect(await Bun.$`mise trust --show`.cwd(untrusted).text()).toContain("untrusted");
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

  test.each([
    "LD_PRELOAD",
    "PATH",
    "NODE_OPTIONS",
    "BUN_OPTIONS",
    "BASH_ENV",
    "GIT_SSH_COMMAND",
    "MISE_YES",
    "MISE_ENV",
    "MISE_DATA_DIR",
    "HOME",
    "XDG_CONFIG_HOME",
    "NPM_CONFIG_SCRIPT_SHELL",
    "npm_config_script_shell",
    "PYTHONSTARTUP",
    "SHELLOPTS",
    "IFS",
  ])(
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

  test("asks a call naming extra tools as a shape of its own", async () => {
    expect((await prepare("mise.exec", { command: "ls" })).resource).toBe("ls");
    expect((await prepare("mise.exec", { command: "ls", tools: [] })).resource).toBe("ls");
    expect((await prepare("mise.exec", { command: "ls", tools: ["node@24"] })).resource).toBe("tools:node@24 ls");
  });
});

describe.each(["bun", "pnpm", "npm", "yarn", "aube"])("%s.exec without variables", (manager) => {
  test.each([
    [{ command: "rm", args: ["-rf", "/"] }, "deny"],
    [{ command: "bash", args: ["-c", "slice-denied x"] }, "deny"],
    [{ command: "sudo", args: ["ls"] }, "ask"],
    [{ command: "tsc", args: ["--noEmit"] }, "allow"],
  ] as const)("judges %j as %s, as mise.exec does", async (input, effect) => {
    expect(await verdict(`${manager}.exec`, input)).toBe(effect);
    expect(await verdict("mise.exec", input)).toBe(effect);
  });

  test("judges the command itself, and is stopped from reading .env files", async () => {
    const { shell } = await prepare(`${manager}.exec`, { command: "cat", args: [".env"] });

    expect(shell?.command).toBe("cat .env");
    expect(blockedCommandLine(shell?.line ?? "", directory, [])).toBeDefined();
  });
});

describe("a directory outside the session's", () => {
  let outside = "";
  let allowed = "";
  let sibling = "";

  beforeAll(async () => {
    outside = await realpath(await mkdtemp(join(tmpdir(), "typed-outside-")));
    allowed = await realpath(await mkdtemp(join(tmpdir(), "typed-allowed-")));
    sibling = `${await realpath(directory)}2`;
    await mkdir(sibling);
    await mkdir(join(directory, "inner"));
    await symlink(outside, join(directory, "out"));
    await symlink(directory, join(outside, "back"));
    rules.push({ action: "external_directory", resource: join(allowed, "*"), effect: "allow" });
  });

  afterAll(async () => {
    await Promise.all([outside, allowed, sibling].map((path) => rm(path, { recursive: true, force: true })));
  });

  const asked = () =>
    requests.filter((request) => request.action === "external_directory").flatMap((request) => request.resources);

  test("is told from the session's by where it really is", async () => {
    expect(await externalDirectory(directory, directory)).toBeUndefined();
    expect(await externalDirectory(`${directory}/`, directory)).toBeUndefined();
    expect(await externalDirectory(join(directory, "inner"), `${directory}/`)).toBeUndefined();
    expect(await externalDirectory(join(outside, "back"), directory)).toBeUndefined();
    expect(await externalDirectory(sibling, directory)).toBe(`${sibling}/*`);
    expect(await externalDirectory(join(directory, "out"), directory)).toBe(`${outside}/*`);
    // `..` after a link leaves the link's target, not the project.
    expect(await externalDirectory(`${directory}/out/..`, directory)).toBe(join(outside, "..", "*"));
    expect(await externalDirectory(`${directory}/inner/../..`, directory)).toBeDefined();
  });

  test("isn't asked about inside the project", async () => {
    await run("mise.exec", { directory: join(directory, "inner"), command: "echo" });

    expect(asked()).toEqual([]);
  });

  test("runs where a rule allows it", async () => {
    const { refused } = await run("mise.exec", { directory: allowed, command: "echo" });

    expect(refused).toBe("");
    expect(asked()).toEqual([`${allowed}/*`]);
  });

  test.each<[string, CliInput]>([
    ["mise.exec", { command: "echo" }],
    ["mise.env", {}],
    ["mise.tasks", {}],
    ["bun.eval", { code: "1" }],
    ["git.status", {}],
  ])("asks before %s does anything there", async (name, input) => {
    const { refused } = await run(name, { ...input, directory: outside });

    expect(refused).toStartWith("ask");
    expect(requests.map((request) => request.action)).toEqual(["external_directory"]);
  });

  test("asks before a job works there", async () => {
    const { refused } = await run("jobs.start", { tool: "mise.exec", input: { directory: outside, command: "echo" } });

    expect(refused).toStartWith("ask");
    expect(asked()).toEqual([`${outside}/*`]);
  });
});

describe("a job with variables", () => {
  const value = 'kept-back "quoted" $HOME `x` \\ value';
  let state = "";
  const original = { path: process.env.PATH, state: process.env.XDG_STATE_HOME };

  // A stand-in for systemd-run that records its arguments, so nothing is started.
  beforeAll(async () => {
    state = await mkdtemp(join(tmpdir(), "typed-jobs-"));
    await writeFile(join(state, "systemd-run"), `#!/bin/sh\nprintf '%s\\n' "$@" >'${join(state, "argv")}'\n`);
    await chmod(join(state, "systemd-run"), 0o755);
    process.env.XDG_STATE_HOME = state;
    process.env.PATH = `${state}:${original.path}`;
  });

  afterAll(async () => {
    process.env.PATH = original.path;

    if (original.state === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = original.state;

    await rm(state, { recursive: true, force: true });
  });

  test("keeps their values to a private file systemd reads", async () => {
    const jobs = join(state, "opencode", "codemode-jobs");

    const { output, refused } = await run("jobs.start", {
      tool: "mise.exec",
      input: { command: "ls", env: { TOKEN: value } },
    });

    expect(refused).toBe("");

    const [id = ""] = await readdir(jobs);
    const file = (name: string) => join(jobs, id, name);
    const record = await readFile(file("job.json"), "utf8");
    const argv = await readFile(join(state, "argv"), "utf8");

    expect(await readFile(file("env"), "utf8")).toContain('TOKEN="kept-back \\"quoted\\" \\$HOME \\`x\\` \\\\ value"\n');
    expect((await stat(file("env"))).mode & 0o777).toBe(0o600);
    expect((await stat(file("job.json"))).mode & 0o777).toBe(0o600);
    expect((await stat(jobs)).mode & 0o777).toBe(0o700);
    expect((await stat(join(jobs, id))).mode & 0o777).toBe(0o700);
    expect(argv).toContain(`--property=EnvironmentFile=${file("env")}`);
    expect(argv).toContain("--expand-environment=no");
    expect(record).toContain('"envKeys"');
    expect(output).toMatchObject({ command: "mise exec -- ls", envKeys: ["TOKEN", "__MISE_REQUIRE_EXPLICIT_TRUST"] });

    const returned = [
      output,
      (await run("jobs.list", {})).output,
      (await run("jobs.wait", { id, timeoutSeconds: 0 })).output,
      (await run("jobs.log", { id })).output,
    ];

    for (const text of [record, argv, ...returned.map((part) => JSON.stringify(part))])
      expect(text).not.toContain("kept-back");

    // The stand-in's unit is never active, so looking the job up removed its variables.
    expect(await readdir(join(jobs, id))).not.toContain("env");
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

describe("sqlite.query through the plugin", () => {
  const database = async (folder: string) => {
    await mkdir(folder, { recursive: true });

    const path = join(folder, "data.db");

    await Bun.$`sqlite3 ${path} ${"create table t (n integer); insert into t values (1)"}`.quiet();

    return path;
  };

  const query = (path: string) => run("sqlite.query", { database: path, sql: "select n from t" });

  test("reads a database in the project without a read request", async () => {
    await database(directory);

    expect(await query("data.db")).toEqual({
      output: { rows: [{ n: 1 }], rowCount: 1, truncated: false, totalRows: 1 },
      refused: "",
    });
    expect(requests).toEqual([]);
  });

  test("refuses one the read rules deny", async () => {
    const path = await database(join(directory, "unreadable"));

    expect((await query(path)).refused).toContain("The read rules deny");
  });

  test("asks about one outside the project", async () => {
    const outside = await mkdtemp(join(tmpdir(), "typed-sqlite-"));
    const path = await database(outside);

    expect((await query(path)).refused).toStartWith("ask");
    expect(requests.map((request) => request.action)).toEqual(["external_directory"]);
    await rm(outside, { recursive: true, force: true });
  });
});

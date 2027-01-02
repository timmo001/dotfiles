import { Duration, Effect, Layer, Schema } from "effect";
import {
  type ClientNamespace,
  clientTools,
  commandExists,
  environment,
  Operand,
  runCliOutput,
  runToEnd,
  shellLine,
  toToolError,
} from "./tool";

const tool = clientTools(Layer.empty);

const directory = Schema.optionalKey(
  Schema.String.check(Schema.isStartingWith("/")).annotate({
    description: "An absolute directory to run in instead of the session's",
  }),
);

const tools = Schema.Array(Schema.String).annotate({ description: "Tools such as node or node@24" });

/** The directory a call runs in: its own `directory`, or the session's. */
const cwd = (input: { readonly directory?: string }, context: { readonly directory: string }) =>
  input.directory ?? context.directory;

// mise trusts an untrusted config for good when told `--yes`, and by itself for `run`, `exec` and `install`.
// This, which its MCP server sets on its own children, makes it trust nothing on its own: only `trust` does.
const NO_TRUST = { __MISE_REQUIRE_EXPLICIT_TRUST: "agent" };

const mise = (
  args: readonly string[],
  dir: string,
  options: { json?: boolean; timeout?: Duration.Input } = {},
) =>
  runCliOutput("mise", args, {
    cwd: dir,
    json: options.json,
    timeout: options.timeout,
    env: NO_TRUST,
  });

const trust = (path: string | undefined, dir: string) => mise(["trust", ...(path === undefined ? [] : [path])], dir);

const Variables = Schema.Record(Schema.String, Schema.String);

const Task = Schema.Struct({
  name: Operand,
  args: Schema.optionalKey(Schema.Array(Schema.String)),
});

const RunInput = Schema.Struct({
  directory,
  task: Schema.optionalKey(Operand).annotate({ description: "One task to run, with args. Or give tasks" }),
  args: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "Arguments for task" }),
  tasks: Schema.optionalKey(Schema.NonEmptyArray(Schema.Union([Operand, Task]))).annotate({
    description: "Several tasks, each a name, or a name with args",
  }),
  env: environment,
}).check(
  Schema.makeFilter(({ task, args, tasks }) => {
    if ((task === undefined) === (tasks === undefined)) return "give either task or tasks";

    return args === undefined || task !== undefined || "args goes with task; put each task's own args in tasks";
  }),
);

/** The tasks a run names, whether as `task` or `tasks`. */
const named = (input: typeof RunInput.Type): readonly (typeof Task.Type)[] =>
  input.tasks?.map((task) => (Schema.is(Schema.String)(task) ? { name: task } : task)) ?? [
    { name: input.task ?? "", args: input.args },
  ];

const runArgs = (input: typeof RunInput.Type) => [
  "run",
  ...named(input).flatMap((task, index) => [...(index > 0 ? [":::"] : []), task.name, ...(task.args ?? [])]),
];

const ExecInput = Schema.Struct({
  directory,
  tools: Schema.optionalKey(Schema.Array(Operand)).annotate({
    description: "Tools such as node@24, besides those the config requests",
  }),
  command: Operand.annotate({ description: "The program to run, without its arguments" }),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  env: environment,
});

const execJob = (input: typeof ExecInput.Type, dir: string) => ({
  command: "mise",
  args: ["exec", ...(input.tools ?? []), "--", input.command, ...(input.args ?? [])],
  env: { ...input.env, ...NO_TRUST },
  cwd: dir,
});

const runJob = (input: typeof RunInput.Type, dir: string) => ({
  command: "mise",
  args: runArgs(input),
  env: { ...input.env, ...NO_TRUST },
  cwd: dir,
});

const installArgs = (input: { readonly tools?: readonly string[] }) => ["install", ...(input.tools ?? [])];

const upgradeArgs = (input: { readonly tools?: readonly string[]; readonly bump?: boolean }) => [
  "upgrade",
  ...(input.bump ? ["--bump"] : []),
  ...(input.tools ?? []),
];

/** mise tools, tasks, environment and config. */
export const miseNamespace: ClientNamespace = {
  kind: "client",
  command: "mise",
  description:
    "mise in the session's directory, or another with directory: list tasks, installed and outdated tools, the environment and config files, and run tasks and commands, install, pin or upgrade tools, and trust config files.",
  available: commandExists("mise"),
  tools: [
    tool({
      name: "tasks",
      description: "List the tasks available here, with their descriptions and sources.",
      access: "read",
      pinned: true,
      input: Schema.Struct({
        directory,
        hidden: Schema.optionalKey(Schema.Boolean),
        all: Schema.optionalKey(Schema.Boolean).annotate({ description: "Every project in the monorepo" }),
      }),
      run: (input, context) =>
        mise(["tasks", "ls", "--json", ...(input.hidden ? ["--hidden"] : []), ...(input.all ? ["--all"] : [])], cwd(input, context), {
          json: true,
        }),
    }),
    tool({
      name: "tools",
      description: "List installed tools with their versions, whether they're active here, and the config requesting them.",
      access: "read",
      input: Schema.Struct({
        directory,
        current: Schema.optionalKey(Schema.Boolean).annotate({ description: "Only tools the config here requests" }),
      }),
      run: (input, context) =>
        mise(["ls", "--json", ...(input.current ? ["--current"] : [])], cwd(input, context), { json: true }),
    }),
    tool({
      name: "outdated",
      description: "List tools whose installed version is older than their config allows, or than the newest release with bump.",
      access: "read",
      input: Schema.Struct({ directory, tools: Schema.optionalKey(tools), bump: Schema.optionalKey(Schema.Boolean) }),
      run: (input, context) =>
        mise(["outdated", "--json", ...(input.bump ? ["--bump"] : []), ...(input.tools ?? [])], cwd(input, context), {
          json: true,
          timeout: "2 minutes",
        }),
    }),
    tool({
      name: "env",
      description: "Read the environment mise sets here. Values of variables marked for redaction are masked.",
      access: "read",
      input: Schema.Struct({ directory }),
      run: (input, context) =>
        Effect.gen(function* () {
          const dir = cwd(input, context);
          const decode = Schema.decodeUnknownEffect(Variables);
          const all = yield* Effect.flatMap(mise(["env", "--json"], dir, { json: true }), decode);
          const redacted = yield* Effect.flatMap(mise(["env", "--json", "--redacted"], dir, { json: true }), decode);

          return Object.fromEntries(
            Object.entries(all).map(([name, value]) => [name, name in redacted ? "[redacted]" : value]),
          );
        }).pipe(Effect.mapError(toToolError)),
    }),
    tool({
      name: "config",
      description: "List the config files in use here, lowest precedence first, with the tools each requests.",
      access: "read",
      input: Schema.Struct({ directory }),
      run: (input, context) => mise(["config", "ls", "--json"], cwd(input, context), { json: true }),
    }),
    tool({
      name: "run",
      pinned: true,
      description:
        "Run one task (task, args) or several in parallel (tasks), and wait, returning the exit code and full output. Long-running servers belong in pitchfork instead.",
      access: "write",
      timeout: "30 minutes",
      input: RunInput,
      resource: (input) =>
        named(input)
          .map((task) => [task.name, ...(task.args ?? [])].join(" "))
          .join(" ::: "),
      summary: (input) =>
        `mise run ${named(input)
          .map((task) => task.name)
          .join(" ::: ")}`,
      shell: (input, context) =>
        input.env === undefined ? undefined : shellLine(["mise", ...runArgs(input)], input.env, cwd(input, context)),
      job: (input, context) => runJob(input, cwd(input, context)),
      run: (input, context) => runToEnd(runJob(input, cwd(input, context)), context),
    }),
    tool({
      name: "exec",
      pinned: true,
      description:
        "Run a command with the tools and environment mise sets here, as mise exec does, returning its exit code and full output. The command is judged by the shell's permission rules. There's no shell, so no pipes, globs or variables.",
      access: "write",
      timeout: "30 minutes",
      input: ExecInput,
      // Extra tools may be installed first, so a call naming them is its own shape: `tools:...`.
      resource: (input) =>
        input.tools?.length ? `tools:${input.tools.join(" ")} ${input.command}` : input.command,
      summary: (input) => `mise exec ${[...(input.tools ?? []), "--", input.command, ...(input.args ?? [])].join(" ")}`,
      shell: (input, context) => shellLine([input.command, ...(input.args ?? [])], input.env, cwd(input, context)),
      job: (input, context) => execJob(input, cwd(input, context)),
      run: (input, context) => runToEnd(execJob(input, cwd(input, context)), context),
    }),
    tool({
      name: "install",
      description: "Install tools, or every missing tool the config here requests when none are given.",
      access: "write",
      timeout: "15 minutes",
      input: Schema.Struct({ directory, tools: Schema.optionalKey(tools) }),
      resource: (input) => (input.tools?.length ? input.tools.join(" ") : "config"),
      summary: (input) => `mise install ${(input.tools ?? []).join(" ")}`.trim(),
      job: (input, context) => ({ command: "mise", args: installArgs(input), env: NO_TRUST, cwd: cwd(input, context) }),
      run: (input, context) => mise(installArgs(input), cwd(input, context), { timeout: "15 minutes" }),
    }),
    tool({
      name: "use",
      description:
        "Add or change a tool version in the config here, or the global config with global, installing it. pin writes the exact version.",
      access: "write",
      timeout: "15 minutes",
      input: Schema.Struct({
        directory,
        tools: Schema.NonEmptyArray(Schema.String).annotate({ description: "Tools such as node@24" }),
        global: Schema.optionalKey(Schema.Boolean),
        pin: Schema.optionalKey(Schema.Boolean),
      }),
      resource: (input) => `${input.tools.join(" ")}${input.global ? " global" : ""}`,
      summary: (input) => `mise use ${input.global ? "--global " : ""}${input.pin ? "--pin " : ""}${input.tools.join(" ")}`,
      run: (input, context) =>
        mise(
          ["use", ...(input.global ? ["--global"] : []), ...(input.pin ? ["--pin"] : []), ...input.tools],
          cwd(input, context),
          { timeout: "15 minutes" },
        ),
    }),
    tool({
      name: "upgrade",
      description:
        "Upgrade tools to the newest version their config allows, or every outdated tool when none are given. bump also raises the config's version request.",
      access: "write",
      timeout: "15 minutes",
      input: Schema.Struct({ directory, tools: Schema.optionalKey(tools), bump: Schema.optionalKey(Schema.Boolean) }),
      resource: (input) => `${input.tools?.length ? input.tools.join(" ") : "all"}${input.bump ? " bump" : ""}`,
      summary: (input) => `mise upgrade ${input.bump ? "--bump " : ""}${(input.tools ?? []).join(" ")}`.trim(),
      job: (input, context) => ({ command: "mise", args: upgradeArgs(input), env: NO_TRUST, cwd: cwd(input, context) }),
      run: (input, context) => mise(upgradeArgs(input), cwd(input, context), { timeout: "15 minutes" }),
    }),
    tool({
      name: "trust",
      description: "Trust a config file, or the one here when no path is given, so mise loads its env and tasks.",
      access: "write",
      input: Schema.Struct({
        directory,
        path: Schema.optionalKey(Schema.String).annotate({ description: "A config file or directory" }),
      }),
      resource: (input) => input.path ?? ".",
      summary: (input) => `mise trust ${input.path ?? ""}`.trim(),
      run: (input, context) => trust(input.path, cwd(input, context)),
    }),
  ],
};

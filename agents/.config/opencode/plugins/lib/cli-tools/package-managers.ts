import { Layer, Schema } from "effect";
import {
  type ClientContext,
  type ClientNamespace,
  type ClientTool,
  clientTools,
  commandExists,
  type Environment,
  environment,
  Operand,
  runCliOutput,
  runToEnd,
  shellLine,
} from "./tool";

const tool = clientTools(Layer.empty);

const directory = Schema.optionalKey(
  Schema.String.check(Schema.isStartingWith("/")).annotate({
    description: "An absolute directory to run in instead of the session's",
  }),
);

const args = Schema.optionalKey(Schema.Array(Schema.String));

const packages = Schema.NonEmptyArray(Schema.String).annotate({ description: "Packages such as lit or lit@3" });

/** The directory a call runs in: its own `directory`, or the session's. */
const cwd = (input: { readonly directory?: string }, context: { readonly directory: string }) =>
  input.directory ?? context.directory;

/** How one package manager spells each operation. */
interface PackageManager {
  readonly command: "pnpm" | "bun" | "npm" | "yarn" | "aube";
  readonly description: string;
  readonly run: (script: string, args: readonly string[]) => readonly string[];
  /** Runs a binary from the project's dependencies, never downloading one. */
  readonly exec: (command: string, args: readonly string[]) => readonly string[];
  readonly install: (frozen: boolean) => readonly string[];
  readonly add: (packages: readonly string[], dev: boolean, exact: boolean) => readonly string[];
  readonly remove: (packages: readonly string[]) => readonly string[];
  /** Unset when the manager has no built-in outdated report. */
  readonly outdated?: {
    readonly args: (packages: readonly string[]) => readonly string[];
    /** Exit codes that report outdated packages rather than a failure. */
    readonly exitCodes: readonly number[];
  };
  readonly why: (name: string) => readonly string[];
  /** Tools listed up front for this manager, without a search. */
  readonly pinned?: ReadonlySet<string>;
}

/** The command a call runs, with its variables. */
const job = (
  command: string,
  argv: readonly string[],
  input: { readonly directory?: string; readonly env?: Environment },
  context: ClientContext,
) => ({ command, args: argv, env: input.env, cwd: cwd(input, context) });

/** Variables make a call more than its script or command, so the line they make is judged by the shell's rules. */
const judgedWithEnv = (
  command: string,
  argv: readonly string[],
  input: { readonly directory?: string; readonly env?: Environment },
  context: ClientContext,
) => (input.env === undefined ? undefined : shellLine([command, ...argv], input.env, cwd(input, context)));

const commandLine = (command: string, argv: readonly string[]) => [command, ...argv].join(" ");

/** The outdated report, for managers that have one built in. */
const outdatedTools = (command: string, outdated: PackageManager["outdated"]): readonly ClientTool[] =>
  outdated === undefined
    ? []
    : [
        tool({
          name: "outdated",
          description: "List dependencies with newer releases, all of them or those named.",
          access: "read",
          input: Schema.Struct({ directory, packages: Schema.optionalKey(Schema.Array(Schema.String)) }),
          run: (input, context) =>
            runCliOutput(command, outdated.args(input.packages ?? []), {
              cwd: cwd(input, context),
              exitCodes: outdated.exitCodes,
            }),
        }),
      ];

const packageManagerTools = (pm: PackageManager): readonly ClientTool[] => [
  tool({
    name: "run",
    pinned: pm.pinned?.has("run"),
    description:
      "Run a package.json script and wait for it, returning its exit code and full output. Long-running servers belong in pitchfork instead.",
    access: "write",
    timeout: "30 minutes",
    input: Schema.Struct({ directory, script: Operand, args, env: environment }),
    resource: (input) => input.script,
    summary: (input) => commandLine(pm.command, pm.run(input.script, input.args ?? [])),
    shell: (input, context) => judgedWithEnv(pm.command, pm.run(input.script, input.args ?? []), input, context),
    job: (input, context) => job(pm.command, pm.run(input.script, input.args ?? []), input, context),
    run: (input, context) => runToEnd(job(pm.command, pm.run(input.script, input.args ?? []), input, context), context),
  }),
  tool({
    name: "exec",
    pinned: pm.pinned?.has("exec"),
    description:
      "Run a binary from the project's dependencies, such as eslint or tsc, returning its exit code and full output. Never downloads a missing one. The command is judged by the shell's permission rules.",
    access: "write",
    timeout: "30 minutes",
    input: Schema.Struct({ directory, command: Operand, args, env: environment }),
    resource: (input) => input.command,
    summary: (input) => commandLine(pm.command, pm.exec(input.command, input.args ?? [])),
    // A name not in the dependencies is found on PATH, so the command is judged every time, as the shell's own.
    shell: (input, context) => shellLine([input.command, ...(input.args ?? [])], input.env, cwd(input, context)),
    job: (input, context) => job(pm.command, pm.exec(input.command, input.args ?? []), input, context),
    run: (input, context) =>
      runToEnd(job(pm.command, pm.exec(input.command, input.args ?? []), input, context), context),
  }),
  tool({
    name: "install",
    description: "Install the project's dependencies. frozen fails instead of changing the lockfile.",
    access: "write",
    timeout: "15 minutes",
    input: Schema.Struct({ directory, frozen: Schema.optionalKey(Schema.Boolean) }),
    resource: (input) => (input.frozen ? "frozen" : "lockfile"),
    summary: (input) => commandLine(pm.command, pm.install(input.frozen ?? false)),
    job: (input, context) => job(pm.command, pm.install(input.frozen ?? false), input, context),
    run: (input, context) =>
      runCliOutput(pm.command, pm.install(input.frozen ?? false), {
        cwd: cwd(input, context),
        timeout: "15 minutes",
        mergeStderr: true,
      }),
  }),
  tool({
    name: "add",
    description: "Add dependencies to package.json and install them. exact pins the exact version.",
    access: "write",
    timeout: "15 minutes",
    input: Schema.Struct({
      directory,
      packages,
      dev: Schema.optionalKey(Schema.Boolean),
      exact: Schema.optionalKey(Schema.Boolean),
    }),
    resource: (input) => input.packages.join(" "),
    summary: (input) => commandLine(pm.command, pm.add(input.packages, input.dev ?? false, input.exact ?? false)),
    run: (input, context) =>
      runCliOutput(pm.command, pm.add(input.packages, input.dev ?? false, input.exact ?? false), {
        cwd: cwd(input, context),
        timeout: "15 minutes",
        mergeStderr: true,
      }),
  }),
  tool({
    name: "remove",
    description: "Remove dependencies from package.json and the install.",
    access: "write",
    timeout: "15 minutes",
    input: Schema.Struct({ directory, packages: Schema.NonEmptyArray(Schema.String).annotate({ description: "Package names" }) }),
    resource: (input) => input.packages.join(" "),
    summary: (input) => commandLine(pm.command, pm.remove(input.packages)),
    run: (input, context) =>
      runCliOutput(pm.command, pm.remove(input.packages), {
        cwd: cwd(input, context),
        timeout: "15 minutes",
        mergeStderr: true,
      }),
  }),
  ...outdatedTools(pm.command, pm.outdated),
  tool({
    name: "why",
    description: "Show why a package is installed: the dependency chains that pull it in.",
    access: "read",
    input: Schema.Struct({ directory, package: Schema.String }),
    run: (input, context) => runCliOutput(pm.command, pm.why(input.package), { cwd: cwd(input, context) }),
  }),
];

const namespace = (pm: PackageManager, extra: readonly ClientTool[] = []): ClientNamespace => ({
  kind: "client",
  command: pm.command,
  description: pm.description,
  available: commandExists(pm.command),
  tools: [...packageManagerTools(pm), ...extra],
});

const flagWhen = (set: boolean, flag: string) => (set ? [flag] : []);

const testArgs = (input: { readonly filters?: readonly string[]; readonly args?: readonly string[] }) => [
  "test",
  ...(input.filters ?? []),
  ...(input.args ?? []),
];

// A bare name could be one of bun's own commands, such as `x`, so it is always written as a path.
const scriptArgs = (input: { readonly path: string; readonly args?: readonly string[] }) => [
  input.path.includes("/") ? input.path : `./${input.path}`,
  ...(input.args ?? []),
];

/** pnpm in the session's directory, or another with directory. */
export const pnpmNamespace = namespace({
  command: "pnpm",
  description:
    "pnpm in the session's directory, or another with directory: run package.json scripts and dependency binaries with their full output, install, add or remove dependencies, and list outdated ones or why one is installed.",
  run: (script, rest) => ["run", script, ...rest],
  exec: (command, rest) => ["exec", command, ...rest],
  install: (frozen) => ["install", ...flagWhen(frozen, "--frozen-lockfile")],
  add: (names, dev, exact) => ["add", ...flagWhen(dev, "--save-dev"), ...flagWhen(exact, "--save-exact"), ...names],
  remove: (names) => ["remove", ...names],
  outdated: { args: (names) => ["outdated", ...names], exitCodes: [0, 1] },
  why: (name) => ["why", name],
});

/** aube, jdx's pnpm-compatible package manager, in the session's directory, or another with directory. */
export const aubeNamespace = namespace({
  command: "aube",
  description:
    "aube in the session's directory, or another with directory: run package.json scripts and dependency binaries with their full output, install, add or remove dependencies, and list outdated ones or why one is installed.",
  // `--` stops aube reading flags such as --version or --help as its own.
  run: (script, rest) => ["run", "--", script, ...rest],
  exec: (command, rest) => ["exec", "--", command, ...rest],
  install: (frozen) => ["install", ...flagWhen(frozen, "--frozen-lockfile")],
  add: (names, dev, exact) => ["add", ...flagWhen(dev, "--save-dev"), ...flagWhen(exact, "--save-exact"), ...names],
  remove: (names) => ["remove", ...names],
  outdated: { args: (names) => ["outdated", ...names], exitCodes: [0, 1] },
  why: (name) => ["why", name],
});

/** Yarn Berry (2 and later) in the session's directory, or another with directory. */
export const yarnNamespace = namespace({
  command: "yarn",
  description:
    "Yarn Berry (2 and later) in the session's directory, or another with directory: run package.json scripts and dependency binaries with their full output, install, add or remove dependencies, and show why one is installed.",
  run: (script, rest) => ["run", script, ...rest],
  exec: (command, rest) => ["run", "--binaries-only", command, ...rest],
  install: (frozen) => ["install", ...flagWhen(frozen, "--immutable")],
  add: (names, dev, exact) => ["add", ...flagWhen(dev, "--dev"), ...flagWhen(exact, "--exact"), ...names],
  remove: (names) => ["remove", ...names],
  why: (name) => ["why", name],
});

/** npm in the session's directory, or another with directory. */
export const npmNamespace = namespace({
  command: "npm",
  description:
    "npm in the session's directory, or another with directory: run package.json scripts and dependency binaries with their full output, install, add or remove dependencies, and list outdated ones or why one is installed.",
  run: (script, rest) => ["run", script, ...(rest.length > 0 ? ["--", ...rest] : [])],
  exec: (command, rest) => ["exec", "--no", "--", command, ...rest],
  install: (frozen) => [frozen ? "ci" : "install"],
  add: (names, dev, exact) => ["install", ...flagWhen(dev, "--save-dev"), ...flagWhen(exact, "--save-exact"), ...names],
  remove: (names) => ["uninstall", ...names],
  outdated: { args: (names) => ["outdated", ...names], exitCodes: [0, 1] },
  why: (name) => ["explain", name],
});

/** bun's package manager and test runner in the session's directory, or another with directory. */
export const bunNamespace = namespace(
  {
    command: "bun",
    pinned: new Set(["run", "exec"]),
    description:
      "bun in the session's directory, or another with directory: run package.json scripts, dependency binaries, bun test, script files and one-off code with their full output, install, add or remove dependencies, and list outdated ones or why one is installed.",
    run: (script, rest) => ["run", script, ...rest],
    exec: (command, rest) => ["x", "--no-install", command, ...rest],
    install: (frozen) => ["install", ...flagWhen(frozen, "--frozen-lockfile")],
    add: (names, dev, exact) => ["add", ...flagWhen(dev, "--dev"), ...flagWhen(exact, "--exact"), ...names],
    remove: (names) => ["remove", ...names],
    outdated: { args: (names) => ["outdated", ...names], exitCodes: [0] },
    why: (name) => ["why", name],
  },
  [
    tool({
      name: "test",
      pinned: true,
      description: "Run bun's test runner, returning its exit code and full output.",
      access: "write",
      timeout: "30 minutes",
      input: Schema.Struct({
        directory,
        filters: Schema.optionalKey(Schema.Array(Schema.String)).annotate({ description: "Test file paths or name filters" }),
        args,
        env: environment,
      }),
      resource: (input) => (input.filters?.length ? input.filters.join(" ") : "all"),
      summary: (input) => commandLine("bun", testArgs(input)),
      shell: (input, context) => judgedWithEnv("bun", testArgs(input), input, context),
      job: (input, context) => job("bun", testArgs(input), input, context),
      run: (input, context) => runToEnd(job("bun", testArgs(input), input, context), context),
    }),
    tool({
      name: "script",
      pinned: true,
      description:
        "Run a script file with bun, returning its exit code and full output. The line is judged by the shell's permission rules.",
      access: "write",
      timeout: "30 minutes",
      input: Schema.Struct({
        directory,
        path: Operand.annotate({ description: "A script file, such as scripts/report.ts" }),
        args,
        env: environment,
      }),
      resource: (input) => input.path,
      summary: (input) => commandLine("bun", scriptArgs(input)),
      shell: (input, context) => shellLine(["bun", ...scriptArgs(input)], input.env, cwd(input, context)),
      job: (input, context) => job("bun", scriptArgs(input), input, context),
      run: (input, context) => runToEnd(job("bun", scriptArgs(input), input, context), context),
    }),
    tool({
      name: "eval",
      pinned: true,
      description:
        "Run a piece of JavaScript or TypeScript with bun -e, returning its exit code and full output. The line is judged by the shell's permission rules.",
      access: "write",
      timeout: "30 minutes",
      input: Schema.Struct({ directory, code: Schema.NonEmptyString, env: environment }),
      summary: (input) => commandLine("bun", ["-e", input.code]),
      shell: (input, context) => shellLine(["bun", "-e", input.code], input.env, cwd(input, context)),
      job: (input, context) => job("bun", ["-e", input.code], input, context),
      run: (input, context) => runToEnd(job("bun", ["-e", input.code], input, context), context),
    }),
  ],
);

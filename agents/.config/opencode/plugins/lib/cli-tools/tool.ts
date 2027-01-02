import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Tool } from "@opencode/schema/tool";
import {
  DateTime,
  Duration,
  Effect,
  FileSystem,
  JsonSchema,
  Layer,
  Option,
  Predicate,
  Result,
  Schema,
  SchemaAST,
  SchemaIssue,
  SchemaParser,
  SchemaRepresentation,
  StandardSchema,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/** Whether a tool only reads state or changes something. */
export type CliToolAccess = "read" | "write";

/** The command line, stdin and working directory for one tool call. */
export interface CliInvocation {
  readonly args: readonly string[];
  readonly stdin?: string;
  /** Where to run, when the call names a directory instead of using the session's. */
  readonly cwd?: string;
}

/** Tool input as JSON, before each tool decodes it with its own schema. */
export const CliInput = Schema.Record(Schema.String, Schema.Json);

/** Tool input as JSON, before each tool decodes it with its own schema. */
export type CliInput = typeof CliInput.Type;

/** Reject keys a tool doesn't take, so a misspelt option fails instead of being dropped. */
const strictInput = { onExcessProperty: "error" } as const;

const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1();

const safeIntegerBounds = new Map([
  ["minimum", Number.MIN_SAFE_INTEGER],
  ["maximum", Number.MAX_SAFE_INTEGER],
]);

const isJsonSchema = Schema.is(Schema.Record(Schema.String, Schema.Unknown));

/** A tool that takes no input: Effect's `Struct({})` accepts any keys, so this rejects them all. */
const NoInput = Schema.Record(Schema.String, Schema.Never);

// Effect adds the safe-integer range to every Schema.Int; drop it as OpenCode does, so the
// catalogue's signatures stay the same.
const dropSafeIntegerBounds = (schema: JsonSchema.JsonSchema): JsonSchema.JsonSchema => {
  const integer = schema.type === "integer";

  // oxlint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns
  const nested = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(nested) : isJsonSchema(value) ? dropSafeIntegerBounds(value) : value;

  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key, value]) => !integer || safeIntegerBounds.get(key) !== value)
      .map(([key, value]) => [key, nested(value)]),
  );
};

const jsonSchemaOf = (schema: Schema.Top): JsonSchema.JsonSchema => {
  const document = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" });

  return dropSafeIntegerBounds(
    Object.keys(document.definitions).length === 0
      ? document.schema
      : { ...document.schema, $defs: document.definitions },
  );
};

/**
 * The codec to check input against, if there is one, and the JSON Schema to show, as OpenCode
 * would build them. Without a codec, input passes as it does in OpenCode.
 */
const describeInput = (
  input: Schema.Codec<unknown> | JsonSchema.JsonSchema,
): readonly [Schema.Codec<unknown> | undefined, JsonSchema.JsonSchema] => {
  const json = Schema.isSchema(input) ? jsonSchemaOf(input) : input;
  const { not, ...rest } = json;

  // Effect describes an empty struct as anything but null; OpenCode shows it as an empty object.
  if (isJsonSchema(not) && not.type === "null" && Object.keys(not).length === 1)
    return [NoInput, { ...rest, type: "object", properties: {}, additionalProperties: false }];

  if (Schema.isSchema(input)) return [input, json];

  // dot's tools arrive as JSON Schema from its own manifest, so its patterns are trusted.
  try {
    const document = JsonSchema.fromSchemaDraft2020_12(input);

    return [Schema.make(SchemaRepresentation.fromJsonSchemaDocument(document, { patterns: "apply" }).ast), json];
  } catch {
    return [undefined, json];
  }
};

/**
 * Wrap a tool's input schema so OpenCode rejects keys the tool doesn't take. OpenCode decodes
 * plugin tool input with Effect's default, which strips unknown keys even though the JSON Schema
 * it shows has `additionalProperties: false`, so a misspelt option was dropped without a word and
 * the call ran without it. A Standard Schema gets the raw input instead: this decodes it strictly
 * against the same schema and, when it passes, hands it on unchanged for the tool to decode.
 */
export const strictToolInput = (input: Tool.ValueSchema): Tool.ValueSchema => {
  if (Predicate.hasProperty(input, "~standard")) return input;

  const [codec, json] = describeInput(input);
  const decode = codec && SchemaParser.decodeUnknownResult(codec, { ...strictInput, errors: "all" });

  const schema: StandardSchema.StandardSchemaV1 & StandardSchema.StandardJSONSchemaV1 = {
    "~standard": {
      version: 1,
      vendor: "dotfiles-cli-tools",
      validate: (value) =>
        decode === undefined
          ? { value }
          : Result.match(decode(value), {
              onFailure: formatIssue,
              onSuccess: () => ({ value }),
            }),
      jsonSchema: { input: () => json, output: () => json },
    },
  };

  return schema;
};

/** One CLI command exposed as a Code Mode tool. */
export interface CliTool {
  readonly name: string;
  readonly description: string;
  readonly access: CliToolAccess;
  readonly pinned: boolean;
  readonly timeout: Duration.Input;
  /** True when stdout is JSON to decode into the tool output. */
  readonly json: boolean;
  /** Exit codes that report an outcome rather than a failure (default: 0 only). */
  readonly exitCodes?: readonly number[];
  /** Asks on every call, never saving an "always" answer. */
  readonly alwaysAsk?: boolean;
  /** Takes a directory input to run in. */
  readonly directory?: boolean;
  readonly input: Tool.ValueSchema;
  readonly invocation: (input: CliInput) => Effect.Effect<CliInvocation, Tool.Error>;
}

/** Define a tool whose input is an Effect Schema, decoded before building its command line. */
export const defineCliTool = <S extends Schema.Codec<any, any>>(tool: {
  readonly name: string;
  readonly description: string;
  readonly access: CliToolAccess;
  readonly pinned?: boolean;
  readonly timeout?: Duration.Input;
  readonly json: boolean;
  readonly input: S;
  readonly invocation: (input: S["Type"]) => CliInvocation;
}): CliTool => ({
  ...tool,
  pinned: tool.pinned ?? false,
  timeout: tool.timeout ?? "2 minutes",
  invocation: (input) =>
    Schema.decodeUnknownEffect(tool.input)(input, strictInput).pipe(
      Effect.map(tool.invocation),
      Effect.mapError(
        (error) => new Tool.Error({ message: `Invalid input for ${tool.name}: ${error.message}` }),
      ),
    ),
});

/** Add a boolean flag when it is set. */
export const switchFlag = (name: string, value: boolean | undefined): readonly string[] =>
  value ? [`--${name}`] : [];

/** Add a value flag when it is set. */
export const valueFlag = (name: string, value: string | undefined): readonly string[] =>
  value === undefined ? [] : [`--${name}`, value];

/** Another namespace's tool whose operation a call ran instead, because it covers the call better. */
export interface Redirect {
  readonly namespace: string;
  readonly tool: string;
  /** The input to call it with directly. */
  readonly input: CliInput;
  /** Why it covers the call better. */
  readonly reason: string;
}

/** A command line a call runs, which the shell's rules judge as they would if it were typed. */
export interface ShellLine {
  /** The command without its variables, as the rules match it. */
  readonly command: string;
  /** The whole line, with the variables the call sets. */
  readonly line: string;
  readonly directory: string;
  /** Variables that change what runs, so the call asks every time. */
  readonly swaps: readonly string[];
}

/** A command a job can run detached, in place of running the call here. */
export interface JobCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  /** Variables for the command alone, kept apart so their values are never recorded or put in a command line. */
  readonly env?: Environment;
}

/** Variables a call sets for what it runs. */
export type Environment = Readonly<Record<string, string>>;

export const environment = Schema.optionalKey(
  Schema.Record(Schema.String.check(Schema.isPattern(/^[A-Za-z_]\w*$/)), Schema.String).annotate({
    description: "Variables to set for the command. Values are passed as written, never expanded",
  }),
);

/** A word that can't be read as one of the program's own options. */
export const Operand = Schema.String.check(Schema.isPattern(/^[^-]/));

// Variables that load code, swap the program that runs, give it a command of their own to run, or turn off a
// confirmation: what runs is then not what the rules read. npm reads its settings in either case.
const SWAPS =
  /^(?:PATH|ENV|BASH_ENV|SHELLOPTS|IFS|HOME|XDG_CONFIG_HOME|NODE_OPTIONS|NODE_PATH|BUN_OPTIONS|PYTHONPATH|PYTHONSTARTUP|RUBYOPT|PERL5OPT|[Nn][Pp][Mm]_[Cc][Oo][Nn][Ff][Ii][Gg]_[Ss][Cc][Rr][Ii][Pp][Tt]_[Ss][Hh][Ee][Ll][Ll]|(?:LD|DYLD)_\w+|GIT_(?:SSH(?:_COMMAND)?|EXTERNAL_DIFF|ASKPASS|EXEC_PATH|CONFIG\w*)|MISE_(?:YES|ENV|DATA_DIR|SHIMS_DIR|\w*(?:CONFIG|TRUST)\w*))$/;

const PLAIN_WORD = /^[\w./=:@%+,~-]+$/;

const quoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

const shellWord = (word: string) => (PLAIN_WORD.test(word) ? word : quoted(word));

/** The line `argv` with `env` set would be in a shell, each word quoted so the shell reads it as it is. */
export const shellLine = (argv: readonly string[], env: Environment | undefined, directory: string): ShellLine => {
  const [program = "", ...rest] = argv;
  // A program with `=` in it would read as a variable.
  const command = [program.includes("=") ? quoted(program) : shellWord(program), ...rest.map(shellWord)].join(" ");
  const variables = Object.entries(env ?? {});

  return {
    command,
    line: [...variables.map(([name, value]) => `${name}=${shellWord(value)}`), command].join(" "),
    directory,
    swaps: variables.map(([name]) => name).filter((name) => SWAPS.test(name)),
  };
};

/**
 * Run a command and return its exit code with all of its output, so failing lints, tests and tasks
 * come back in full rather than as an error's last lines.
 */
export const runToEnd = (job: JobCommand, caller: Caller) =>
  Effect.map(
    // A scope's `systemd-run` inherits these and passes them on, so no value is in a command line.
    runCli(job.command, job.args, { cwd: job.cwd, env: job.env, timeout: "30 minutes", mergeStderr: true, scoped: caller }),
    (run) => ({ exitCode: run.exitCode, output: run.stdout.trimEnd() }),
  );

/** What a client tool call does, prepared before the permission check. */
export interface ClientCall {
  /** The call as the permission prompt shows it. */
  readonly summary: string;
  /** A pattern appended to the tool id as the permission resource, so "always allow" covers calls of the same shape. */
  readonly resource?: string;
  /** This call's access, when the tool's depends on its input, such as an API method. */
  readonly access?: CliToolAccess;
  /** The tool whose write permission this call asks for, when it runs another namespace's tool. */
  readonly permission?: { readonly namespace: string; readonly tool: string; readonly alwaysAsk?: boolean };
  /** The tool this call was redirected to, which asks its permission and is named to the agent. */
  readonly redirect?: Redirect;
  /** The command line the shell's rules must also let through. */
  readonly shell?: ShellLine;
  /** The command a job runs for this call. */
  readonly job?: JobCommand;
  /** The directory the call works in, when it isn't named by the call's own `directory` input. */
  readonly directory?: string;
  /** Files the call reads, which the `read` rules must not deny. */
  readonly reads?: readonly string[];
  readonly run: Effect.Effect<unknown, Tool.Error>;
}

/** Where a client tool is called from. */
export interface ClientContext {
  /** The session's directory. */
  readonly directory: string;
  /** The calling session's ID. */
  readonly sessionID: string;
}

/** One Effect client operation exposed as a Code Mode tool. */
export interface ClientTool {
  readonly name: string;
  readonly description: string;
  readonly access: CliToolAccess;
  readonly pinned: boolean;
  readonly timeout: Duration.Input;
  readonly input: Tool.ValueSchema;
  /** Takes a directory input to run in. */
  readonly directory?: boolean;
  /** Whether to register the tool, when it depends on more than its namespace being available. */
  readonly available?: Effect.Effect<boolean>;
  /** Asks on every call, never saving an "always" answer. */
  readonly alwaysAsk?: boolean;
  /** Whether `jobs.start` can run it. */
  readonly detachable?: boolean;
  readonly prepare: (input: CliInput, context: ClientContext) => Effect.Effect<ClientCall, Tool.Error>;
}

const WithMessage = Schema.Struct({ message: Schema.NonEmptyString });

/** Map any client failure to a `Tool.Error` carrying its message. */
export const toToolError = (cause: unknown) =>
  cause instanceof Tool.Error
    ? cause
    : new Tool.Error({
        message: Option.match(Schema.decodeUnknownOption(WithMessage)(cause), {
          onNone: () => String(cause),
          onSome: ({ message }) => message,
        }),
        error: cause,
      });

/**
 * Turn a client result into plain JSON for the tool output: options become their value or
 * null, and dates and date-times ISO strings, so decoded models read the way their wire format does.
 * Client results are already decoded by their own schemas; this only reshapes them for output.
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns
export const plain = (value: unknown): unknown => {
  if (Option.isOption(value)) return Option.isSome(value) ? plain(value.value) : null;

  if (value instanceof Date) return value.toISOString();

  if (DateTime.isDateTime(value)) return DateTime.formatIso(value);

  if (Predicate.isBigInt(value)) return value.toString();

  if (Array.isArray(value)) return value.map(plain);

  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [String(key), plain(item)]));

  if (Predicate.isObject(value)) {
    const entries = Object.entries(value).filter(([key]) => !key.startsWith("~"));

    return Object.fromEntries(entries.map(([key, item]) => [key, plain(item)]));
  }

  return value;
};

/**
 * Bind client tool definitions to the layer that provides their client. Each call builds the
 * layer, so connections live only as long as the call.
 */
export const clientTools =
  <R, LE>(layer: Layer.Layer<R, LE>) =>
  <S extends Schema.Codec<any, any>, A, E>(tool: {
    readonly name: string;
    readonly description: string;
    readonly access: CliToolAccess;
    readonly pinned?: boolean;
    readonly timeout?: Duration.Input;
    readonly input: S;
    /** Whether to register the tool, when it depends on more than its namespace being available. */
    readonly available?: Effect.Effect<boolean>;
    /** Asks on every call, never saving an "always" answer. */
    readonly alwaysAsk?: boolean;
    /**
     * A pattern narrowing the permission resource below the tool id, worked out before the
     * permission check, such as from the repository a call acts on.
     */
    readonly resource?: (input: S["Type"], context: ClientContext) => string | Effect.Effect<string, Tool.Error>;
    /** The call as the permission prompt shows it; the tool name and input when unset. */
    readonly summary?: (input: S["Type"]) => string;
    /** Another namespace's tool that covers this call better, when `run` runs its operation instead. */
    readonly redirect?: (input: S["Type"]) => Redirect | undefined;
    /** The command line the call runs, when it must pass the shell's rules too. */
    readonly shell?: (input: S["Type"], context: ClientContext) => ShellLine | undefined;
    /** The command a detached job runs for the call. */
    readonly job?: (input: S["Type"], context: ClientContext) => JobCommand;
    /** Whether `jobs.start` can run it when only `plan` knows the job's command. */
    readonly detachable?: boolean;
    readonly run: (input: S["Type"], context: ClientContext) => Effect.Effect<A, E, R>;
    /**
     * Work done before the permission check that decides what the call asks and how it runs, in
     * place of `resource` and `run`. Undefined leaves those as they are.
     */
    readonly plan?: (
      input: S["Type"],
      context: ClientContext,
    ) => Effect.Effect<
      | {
          readonly resource?: string;
          readonly permission?: ClientCall["permission"];
          /** The command a detached job runs, in place of `job`. */
          readonly job?: JobCommand;
          /** A directory the call works in that `external_directory` must allow. */
          readonly directory?: string;
          /** Files the call reads, which the `read` rules must not deny. */
          readonly reads?: readonly string[];
          readonly run: Effect.Effect<A, E, R>;
        }
      | undefined,
      E,
      R
    >;
  }): ClientTool => ({
    name: tool.name,
    description: tool.description,
    access: tool.access,
    pinned: tool.pinned ?? false,
    timeout: tool.timeout ?? "2 minutes",
    input: tool.input,
    directory:
      SchemaAST.isObjects(tool.input.ast) &&
      tool.input.ast.propertySignatures.some((property) => property.name === "directory"),
    available: tool.available,
    alwaysAsk: tool.alwaysAsk,
    detachable: tool.detachable ?? tool.job !== undefined,
    prepare: (input, context) =>
      Schema.decodeUnknownEffect(tool.input)(input, strictInput).pipe(
        Effect.mapError(
          (error) => new Tool.Error({ message: `Invalid input for ${tool.name}: ${error.message}` }),
        ),
        Effect.flatMap((decoded) => {
          const bounded = <B>(effect: Effect.Effect<B, E, R>) =>
            effect.pipe(
              Effect.provide(layer),
              Effect.mapError(toToolError),
              Effect.timeoutOrElse({
                duration: tool.timeout ?? "2 minutes",
                orElse: () => Effect.fail(new Tool.Error({ message: `${tool.name} timed out` })),
              }),
            );

          const planning =
            tool.plan === undefined ? Effect.succeed(undefined) : bounded(tool.plan(decoded, context));

          return Effect.flatMap(planning, (planned) => {
            const resource = planned === undefined ? tool.resource?.(decoded, context) : planned.resource;

            return Effect.map(
              Effect.isEffect(resource) ? resource : Effect.succeed(resource),
              (resource) => ({
                summary: tool.summary?.(decoded) ?? `${tool.name} ${JSON.stringify(input)}`,
                resource,
                permission: planned?.permission,
                redirect: tool.redirect?.(decoded),
                shell: tool.shell?.(decoded, context),
                job: planned?.job ?? tool.job?.(decoded, context),
                directory: planned?.directory,
                reads: planned?.reads,
                run: bounded(
                  Effect.map(planned?.run ?? tool.run(decoded, context), (output) =>
                    output === undefined ? { ok: true } : plain(output),
                  ),
                ),
              }),
            );
          });
        }),
      ),
  });

/** CLI commands exposed as Code Mode tools, available when the command is on the PATH. */
export interface CliNamespace {
  readonly kind: "cli";
  readonly command: string;
  readonly description: string;
  readonly tools: readonly CliTool[];
}

/** Effect client operations exposed as Code Mode tools. */
export interface ClientNamespace {
  readonly kind: "client";
  /** The namespace name, also the prefix of its permission. */
  readonly command: string;
  readonly description: string;
  /** Whether the client can reach its service, checked once when the tools load. */
  readonly available: Effect.Effect<boolean>;
  readonly tools: readonly ClientTool[];
}

/** One Code Mode namespace. */
export type Namespace = CliNamespace | ClientNamespace;

/** Whether a file or socket exists, for checking a client's service is set up. */
export const pathExists = (path: string) =>
  Effect.flatMap(Effect.service(FileSystem.FileSystem), (fs) => fs.exists(path)).pipe(
    Effect.provide(NodeServices.layer),
    Effect.orElseSucceed(() => false),
  );

/** Whether a command is on the PATH, for namespaces that run CLIs through `runCliOutput`. */
export const commandExists = (command: string) => Effect.sync(() => Bun.which(command) !== null);

/** Whether `systemctl --user` can reach a user manager, which containers such as the Home Assistant app lack. */
export const userManagerReachable = Effect.suspend(() => {
  const runtimeDirectory = process.env.XDG_RUNTIME_DIR;

  return runtimeDirectory === undefined || runtimeDirectory === ""
    ? Effect.succeed(false)
    : pathExists(join(runtimeDirectory, "systemd", "private"));
});

/** Run a CLI from a client tool, failing on an exit code outside `exitCodes` (default: 0), and return stdout without its trailing newline. */
export const runCliText = (
  command: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly stdin?: string;
    readonly timeout?: Duration.Input;
    readonly exitCodes?: readonly number[];
    readonly mergeStderr?: boolean;
    readonly env?: Readonly<Record<string, string>>;
    readonly scoped?: Caller;
  } = {},
) =>
  runCli(command, args, { ...options, timeout: options.timeout ?? "2 minutes" }).pipe(
    Effect.flatMap((run) =>
      (options.exitCodes ?? [0]).includes(run.exitCode)
        ? Effect.succeed(run.stdout.trimEnd())
        : Effect.fail(
            new Tool.Error({
              message: `${[command, ...args].join(" ")} exited ${run.exitCode}\n${tailLines(run.stderr || run.stdout)}`,
              metadata: { exitCode: run.exitCode },
            }),
          ),
    ),
  );

/** Run a CLI from a client tool, failing on an exit code outside `exitCodes` (default: 0), and decode stdout as JSON when `json` is set. */
export const runCliOutput = (
  command: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly stdin?: string;
    readonly timeout?: Duration.Input;
    readonly json?: boolean;
    readonly exitCodes?: readonly number[];
    readonly mergeStderr?: boolean;
    readonly env?: Readonly<Record<string, string>>;
    readonly scoped?: Caller;
  } = {},
) =>
  runCliText(command, args, options).pipe(
    Effect.flatMap((stdout) => {
      if (!options.json) return Effect.succeed<unknown>(stdout);

      return Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(stdout).pipe(
        Effect.mapError(
          (error) =>
            new Tool.Error({
              message: `${[command, ...args].join(" ")} did not print JSON: ${error.message}\n${tailLines(stdout)}`,
            }),
        ),
      );
    }),
  );

/** The last lines of a command's output, for error messages. */
export const tailLines = (text: string) => text.trim().split("\n").slice(-20).join("\n");

/** The output of one finished CLI run. */
export interface CliRun {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

/** The session a command runs for. */
type Caller = Pick<ClientContext, "sessionID">;

/** A unit's description, ending in the session's ID so what it leaves running can be traced to it. */
export const unitDescription = (text: string, sessionID: string) =>
  /^ses_[A-Za-z0-9]+$/.test(sessionID) ? `${text} ${sessionID}` : text;

/** The `systemd-run` arguments for a command's own scope, the same as `opencode2-shell` uses. */
const commandScope = (caller: Caller) => [
  "--user",
  "--scope",
  "--quiet",
  "--collect",
  "--expand-environment=no",
  "--slice=app-agents.slice",
  `--description=${unitDescription("OpenCode agent command", caller.sessionID)}`,
  "-p",
  "MemoryMax=45%",
  "-p",
  "MemorySwapMax=15%",
  "-p",
  "OOMPolicy=continue",
];

/**
 * The command to spawn in a scope of its own, or as it is where none can be made. A refused scope
 * can't be told apart from a failed command, so one is tried with `true` first, for a limited time
 * as a hung user manager would otherwise hold up every command.
 */
const inScope = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  command: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
  caller: Caller,
) =>
  spawner
    .exitCode(
      ChildProcess.make("systemd-run", [...commandScope(caller), "--", "true"], {
        env,
        extendEnv: true,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    )
    .pipe(
      Effect.map(Number),
      Effect.timeout("2 seconds"),
      Effect.orElseSucceed(() => 1),
      Effect.map((exitCode) =>
        exitCode === 0
          ? {
              command: "systemd-run",
              // The default name comes from the PID, which a systemd-run the command execs would share.
              args: [...commandScope(caller), `--unit=agent-command-${crypto.randomUUID()}`, "--", command, ...args],
            }
          : { command, args },
      ),
    );

/** Run a CLI to completion, capturing stdout and stderr, and kill it on timeout. */
export const runCli = (
  command: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly stdin?: string;
    readonly timeout: Duration.Input;
    /** Interleave stderr into stdout, for commands such as test runners that report on stderr. */
    readonly mergeStderr?: boolean;
    /** Extra environment variables, on top of OpenCode's own. */
    readonly env?: Readonly<Record<string, string>>;
    /**
     * Run in a systemd scope of its own with a memory limit, for commands that can use a lot of
     * memory, such as builds and test suites.
     */
    readonly scoped?: Caller;
    /** Stop the command, failing with `message`, once its stdout passes `bytes`. */
    readonly maxOutput?: { readonly bytes: number; readonly message: string };
  },
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const env = { ...options.env, NO_COLOR: "1" };
    const spawned = options.scoped ? yield* inScope(spawner, command, args, env, options.scoped) : { command, args };

    const proc = yield* spawner.spawn(
      ChildProcess.make(spawned.command, spawned.args, {
        cwd: options.cwd,
        env,
        extendEnv: true,
        stdin:
          options.stdin === undefined
            ? "ignore"
            : Stream.make(options.stdin).pipe(Stream.encodeText),
        stdout: "pipe",
        stderr: "pipe",
      }),
    );

    if (options.mergeStderr) {
      const [all, exitCode] = yield* Effect.all(
        [proc.all.pipe(Stream.decodeText(), Stream.mkString), proc.exitCode],
        { concurrency: "unbounded" },
      );

      return { stdout: all, stderr: "", exitCode: Number(exitCode) } satisfies CliRun;
    }

    const { maxOutput } = options;
    let size = 0;

    const output =
      maxOutput === undefined
        ? proc.stdout
        : proc.stdout.pipe(
            Stream.mapEffect((chunk) => {
              size += chunk.byteLength;

              return size > maxOutput.bytes
                ? Effect.fail(new Tool.Error({ message: maxOutput.message }))
                : Effect.succeed(chunk);
            }),
          );

    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        output.pipe(Stream.decodeText(), Stream.mkString),
        proc.stderr.pipe(Stream.decodeText(), Stream.mkString),
        proc.exitCode,
      ],
      { concurrency: "unbounded" },
    );

    return { stdout, stderr, exitCode: Number(exitCode) } satisfies CliRun;
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: options.timeout,
      orElse: () =>
        Effect.fail(
          new Tool.Error({
            message: `${command} ${args.join(" ")} timed out after ${Duration.format(Duration.fromInputUnsafe(options.timeout))}`,
          }),
        ),
    }),
    Effect.provide(NodeServices.layer),
    Effect.mapError((error) =>
      error instanceof Tool.Error
        ? error
        : new Tool.Error({ message: `Could not run ${command}: ${String(error)}`, error }),
    ),
  );

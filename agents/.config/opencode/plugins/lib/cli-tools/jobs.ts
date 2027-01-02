import { homedir } from "node:os";
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Tool } from "@opencode/schema/tool";
import { Clock, Duration, Effect, FileSystem, Option, Random, Schema } from "effect";
import {
  CliInput,
  type CliNamespace,
  type ClientContext,
  type ClientNamespace,
  type ClientTool,
  clientTools,
  commandExists,
  type Environment,
  type Namespace,
  runCli,
  tailLines,
  unitDescription,
  userManagerReachable,
} from "./tool";

const tool = clientTools(NodeServices.layer);

const jobsDirectory = () =>
  join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "opencode", "codemode-jobs");

const jobDirectory = (id: string) => join(jobsDirectory(), id);

/** How long finished jobs are kept before `start` prunes them. */
const keepFinished = Duration.days(7);

const Job = Schema.Struct({
  id: Schema.String,
  tool: Schema.String,
  command: Schema.Array(Schema.String),
  cwd: Schema.String,
  unit: Schema.String,
  startedAt: Schema.String,
  json: Schema.Boolean,
  exitCodes: Schema.Array(Schema.Number),
  /** The names of the variables the call set; their values are never recorded. */
  envKeys: Schema.optionalKey(Schema.Array(Schema.String)),
});

type Job = typeof Job.Type;

const decodeJob = Schema.decodeUnknownEffect(Schema.fromJsonString(Job));

/** A job's variables, for systemd to read once: the runner removes it as soon as it starts. */
const environmentFile = (id: string) => join(jobDirectory(id), "env");

/** One `EnvironmentFile=` line per variable, double-quoted so systemd reads each value as written. */
export const environmentLines = (env: Environment) =>
  Object.entries(env)
    .map(([name, value]) => `${name}="${value.replace(/["\\`$]/g, "\\$&")}"\n`)
    .join("");

const jobId = Schema.String.annotate({ description: "A job id from start or list" });

// Runs the command with the job's files, records its exit code and sends a desktop notification.
const runner = `
dir=$1 label=$2 ok=$3
shift 3
# systemd has read the variables by now. \`command -p\` finds rm even when they change PATH.
command -p rm -f "$dir/env"
input=/dev/null
[ -f "$dir/stdin" ] && input=$dir/stdin
"$@" <"$input" >"$dir/stdout" 2>"$dir/stderr"
code=$?
printf '%s\\n' "$code" >"$dir/exit"
case " $ok " in
  *" $code "*) result="finished, exit $code" ;;
  *) result="failed, exit $code" ;;
esac
if command -v omarchy >/dev/null 2>&1; then
  omarchy notification send "Code Mode job" "$label $result" >/dev/null 2>&1 || true
elif command -v notify-send >/dev/null 2>&1; then
  notify-send "Code Mode job" "$label $result" >/dev/null 2>&1 || true
fi
exit "$code"
`;

/**
 * Streams the job's stdout and stderr as they're written, then prints its exit code once it ends.
 * It lives in the job's directory so the follow command stays a single plain call the shell rules
 * and nudges have nothing to say about.
 */
const followScript = (job: Job) => {
  const directory = jobDirectory(job.id);

  return `dir='${directory}'
tail -q -n +1 -F "$dir/stdout" "$dir/stderr" 2>/dev/null &
t=$!
until [ -e "$dir/exit" ] || ! systemctl --user is-active --quiet '${job.unit}'; do sleep 2; done
sleep 1
kill "$t" 2>/dev/null
wait "$t" 2>/dev/null
echo "${job.tool} ${job.id} exit $(cat "$dir/exit" 2>/dev/null || echo stopped)"
`;
};

const readJob = Effect.fn("jobs.readJob")(function* (id: string) {
  const fs = yield* FileSystem.FileSystem;

  const text = yield* fs
    .readFileString(join(jobDirectory(id), "job.json"))
    .pipe(Effect.mapError((error) => new Tool.Error({ message: `No job ${id}`, error })));

  return yield* decodeJob(text).pipe(
    Effect.mapError((error) => new Tool.Error({ message: `Job ${id} has a broken record: ${error.message}` })),
  );
});

const readOptional = (path: string) =>
  Effect.flatMap(Effect.service(FileSystem.FileSystem), (fs) => fs.readFileString(path)).pipe(
    Effect.option,
  );

/** A job's state: running, finished with an expected exit code, failed, or stopped before it could finish. */
const jobStatus = Effect.fn("jobs.status")(function* (job: Job) {
  const exit = yield* readOptional(join(jobDirectory(job.id), "exit"));

  if (Option.isSome(exit)) {
    const exitCode = Number(exit.value.trim());

    return { state: job.exitCodes.includes(exitCode) ? "finished" : "failed", exitCode } as const;
  }

  const active = yield* runCli("systemctl", ["--user", "is-active", job.unit], { timeout: "10 seconds" }).pipe(
    Effect.map((run) => ["active", "activating", "deactivating", "reloading"].includes(run.stdout.trim())),
    Effect.orElseSucceed(() => false),
  );

  // A job stopped before its runner started would leave its variables behind.
  if (!active) {
    const fs = yield* FileSystem.FileSystem;

    yield* fs.remove(environmentFile(job.id), { force: true }).pipe(Effect.ignore);
  }

  return { state: active ? "running" : "stopped", exitCode: null } as const;
});

const tail = (text: Option.Option<string>, lines: number) =>
  Option.match(text, {
    onNone: () => "",
    onSome: (value) => value.trimEnd().split("\n").slice(-lines).join("\n"),
  });

const summary = (job: Job, status: { readonly state: string; readonly exitCode: number | null }) => {
  const shown = {
    id: job.id,
    tool: job.tool,
    command: job.command.join(" "),
    cwd: job.cwd,
    startedAt: job.startedAt,
    ...status,
  };

  return job.envKeys === undefined ? shown : { ...shown, envKeys: job.envKeys };
};

/** The job's result once it has ended: stdout, decoded when the tool prints JSON, and the end of stderr. */
const jobResult = Effect.fn("jobs.result")(function* (job: Job) {
  const directory = jobDirectory(job.id);
  const stdout = Option.getOrElse(yield* readOptional(join(directory, "stdout")), () => "");
  const stderr = Option.getOrElse(yield* readOptional(join(directory, "stderr")), () => "");

  const output = job.json
    ? Option.getOrElse(Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(stdout), () => stdout)
    : stdout.trimEnd();

  return { output, stderr: tailLines(stderr) };
});

const prune = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const now = yield* Clock.currentTimeMillis;
  const ids = yield* fs.readDirectory(jobsDirectory()).pipe(Effect.orElseSucceed(() => []));

  yield* Effect.forEach(
    ids,
    (id) =>
      fs.stat(join(jobDirectory(id), "exit")).pipe(
        Effect.flatMap((info) =>
          Option.exists(info.mtime, (mtime) => now - mtime.getTime() > Duration.toMillis(keepFinished))
            ? fs.remove(jobDirectory(id), { recursive: true })
            : Effect.void,
        ),
        Effect.ignore,
      ),
    { discard: true },
  );
}).pipe(Effect.withSpan("jobs.prune"));

const StartInput = Schema.Struct({
  tool: Schema.String.annotate({
    description: "The tool to run, as namespace.tool, such as gh.run_watch or mise.run. Only CLI-backed namespaces",
  }),
  input: Schema.optionalKey(CliInput).annotate({ description: "That tool's input" }),
  timeoutMinutes: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1440 }))).annotate({
    description: "Stop the job after this many minutes (default: the tool's own timeout)",
  }),
});

/** The tools a job can run, as `namespace.tool`, with CLI namespaces named whole. */
const detachable = (namespaces: readonly Namespace[]) =>
  namespaces.flatMap((namespace) =>
    namespace.kind === "cli"
      ? [`${namespace.command}.*`]
      : namespace.tools.filter((entry) => entry.detachable).map((entry) => `${namespace.command}.${entry.name}`),
  );

/** What a job runs for a tool, with the permission that tool would have asked for itself. */
const detached = Effect.fn("jobs.detached")(function* (
  namespaces: readonly Namespace[],
  name: string,
  input: CliInput,
  context: ClientContext,
) {
  const [namespaceName = "", toolName = ""] = name.split(/\.(.*)/s);
  const matching = namespaces.filter((entry) => entry.command === namespaceName);

  const cli = matching
    .filter((entry): entry is CliNamespace => entry.kind === "cli")
    .flatMap((entry) => entry.tools.map((tool) => ({ namespace: entry.command, tool })))
    .find((entry) => entry.tool.name === toolName);

  if (cli !== undefined) {
    const invocation = yield* cli.tool.invocation(input);

    return {
      namespace: cli.namespace,
      name: cli.tool.name,
      command: [cli.namespace, ...invocation.args],
      cwd: invocation.cwd ?? context.directory,
      env: undefined,
      stdin: invocation.stdin,
      json: cli.tool.json,
      exitCodes: cli.tool.exitCodes ?? [0],
      timeout: cli.tool.timeout,
      access: cli.tool.access,
      alwaysAsk: cli.tool.alwaysAsk,
      resource: undefined,
      shell: undefined,
    };
  }

  const client = matching
    .filter((entry): entry is ClientNamespace => entry.kind === "client")
    .flatMap((entry) => entry.tools.map((tool) => ({ namespace: entry.command, tool })))
    .find((entry) => entry.tool.name === toolName && entry.tool.detachable);

  const prepared = client === undefined ? undefined : yield* client.tool.prepare(input, context);

  if (client === undefined || prepared?.job === undefined)
    return yield* Effect.fail(
      new Tool.Error({
        message: `No CLI-backed tool ${name}. Jobs can run: ${detachable(namespaces).join(", ")}`,
      }),
    );

  return {
    namespace: client.namespace,
    name: client.tool.name,
    command: [prepared.job.command, ...prepared.job.args],
    cwd: prepared.job.cwd,
    env: prepared.job.env,
    stdin: undefined,
    json: false,
    exitCodes: [0],
    timeout: client.tool.timeout,
    access: prepared.access ?? client.tool.access,
    alwaysAsk: client.tool.alwaysAsk,
    resource: prepared.resource,
    shell: prepared.shell,
  };
});

/**
 * Start a CLI-backed tool as a detached job. The call asks or runs exactly as the tool it starts
 * would, so its permission is that tool's.
 */
const startTool = (namespaces: readonly Namespace[]): ClientTool => ({
  name: "start",
  description:
    "Start a CLI-backed Code Mode tool as a detached job and return its id at once. It keeps running through OpenCode restarts and shows a Herdr notification when it ends. Run the returned follow command, unchanged, in a background shell: it streams the job's output live and its end wakes the session. Don't wait on the job in the same turn.",
  access: "write",
  pinned: true,
  timeout: "30 seconds",
  input: StartInput,
  prepare: (raw, context) =>
    Effect.gen(function* () {
      const input = yield* Schema.decodeUnknownEffect(StartInput)(raw).pipe(
        Effect.mapError((error) => new Tool.Error({ message: `Invalid input for start: ${error.message}` })),
      );

      const target = yield* detached(namespaces, input.tool, input.input ?? {}, context);
      const { command, cwd } = target;

      const timeout =
        input.timeoutMinutes === undefined
          ? Duration.fromInputUnsafe(target.timeout)
          : Duration.minutes(input.timeoutMinutes);

      const envKeys = Object.keys(target.env ?? {});

      const run = Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const now = yield* Clock.currentTimeMillis;
        const suffix = (yield* Random.nextIntBetween(0, 36 ** 4)).toString(36).padStart(4, "0");
        const stamp = new Date(now).toISOString().replace(/\D/g, "").slice(0, 14);
        const id = `${target.namespace}-${target.name}-${stamp}-${suffix}`;
        const directory = jobDirectory(id);

        const record: Job = {
          id,
          tool: `${target.namespace}.${target.name}`,
          command,
          cwd,
          unit: `codemode-job-${id}.service`,
          startedAt: new Date(now).toISOString(),
          json: target.json,
          exitCodes: [...target.exitCodes],
        };

        const job: Job = envKeys.length === 0 ? record : { ...record, envKeys };

        yield* prune;
        // Private to the user, as a job's output and variables can hold secrets.
        yield* fs.makeDirectory(jobsDirectory(), { recursive: true, mode: 0o700 });
        yield* fs.chmod(jobsDirectory(), 0o700);
        yield* fs.makeDirectory(directory, { mode: 0o700 });
        yield* fs.writeFileString(join(directory, "job.json"), `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 });
        yield* fs.writeFileString(join(directory, "follow"), followScript(job));

        if (target.stdin !== undefined) yield* fs.writeFileString(join(directory, "stdin"), target.stdin);

        if (envKeys.length > 0)
          yield* fs.writeFileString(environmentFile(id), environmentLines(target.env ?? {}), { mode: 0o600 });

        const started = yield* runCli(
          "systemd-run",
          [
            "--user",
            "--quiet",
            "--collect",
            // The arguments run as the rules read them, with no `${VAR}` filled in.
            "--expand-environment=no",
            ...(envKeys.length > 0 ? [`--property=EnvironmentFile=${environmentFile(id)}`] : []),
            `--unit=${job.unit}`,
            "--slice=app-agents.slice",
            `--description=${unitDescription(`Code Mode job ${job.tool}`, context.sessionID)}`,
            `--working-directory=${cwd}`,
            `--setenv=PATH=${process.env.PATH ?? ""}`,
            "--setenv=NO_COLOR=1",
            // As the git tools run it: a job can't answer a prompt or an editor.
            "--setenv=GIT_TERMINAL_PROMPT=0",
            "--setenv=GIT_EDITOR=true",
            `--setenv=OPENCODE_SESSION_ID=${context.sessionID}`,
            `--property=RuntimeMaxSec=${Math.ceil(Duration.toSeconds(timeout))}`,
            "bash",
            "-c",
            runner,
            "codemode-job",
            directory,
            job.tool,
            job.exitCodes.join(" "),
            ...command,
          ],
          { timeout: "20 seconds" },
        );

        if (started.exitCode !== 0) {
          yield* fs.remove(directory, { recursive: true }).pipe(Effect.ignore);

          return yield* Effect.fail(
            new Tool.Error({ message: `systemd-run exited ${started.exitCode}\n${tailLines(started.stderr)}` }),
          );
        }

        const result = {
          id,
          tool: job.tool,
          command: command.join(" "),
          follow: `sh '${join(directory, "follow")}'`,
          stdout: join(directory, "stdout"),
          stderr: join(directory, "stderr"),
        };

        return job.envKeys === undefined ? result : { ...result, envKeys: job.envKeys };
      }).pipe(
        Effect.provide(NodeServices.layer),
        Effect.mapError((error) =>
          error instanceof Tool.Error ? error : new Tool.Error({ message: `Could not start the job: ${String(error)}`, error }),
        ),
      );

      return {
        summary: `jobs start ${command.join(" ")}`,
        access: target.access,
        resource: target.resource,
        permission: { namespace: target.namespace, tool: target.name, alwaysAsk: target.alwaysAsk },
        shell: target.shell,
        directory: cwd,
        run,
      };
    }),
});

/** Whether jobs can start: they run as transient units of a reachable user manager. */
export const jobsAvailable = Effect.zipWith(
  commandExists("systemd-run"),
  userManagerReachable,
  (exists, reachable) => exists && reachable,
);

/** Detached jobs running CLI-backed tools from the other namespaces. */
export const jobsNamespace = (namespaces: readonly Namespace[]): ClientNamespace => ({
  kind: "client",
  command: "jobs",
  description:
    "Detached jobs for long CLI-backed tools such as gh.run_watch or mise.run: start one and get its id at once, then list jobs, read a job's output while it runs, wait a bounded time for it to end, or stop it. Jobs keep running through OpenCode restarts.",
  available: jobsAvailable,
  tools: [
    startTool(namespaces),
    tool({
      name: "list",
      description: "List jobs, newest first, with their state: running, finished, failed or stopped.",
      access: "read",
      pinned: true,
      input: Schema.Struct({}),
      run: () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const ids = yield* fs.readDirectory(jobsDirectory()).pipe(Effect.orElseSucceed(() => []));

          const jobs = yield* Effect.forEach(
            ids,
            (id) =>
              readJob(id).pipe(
                Effect.flatMap((job) => Effect.map(jobStatus(job), (status) => summary(job, status))),
                Effect.option,
              ),
            { concurrency: 8 },
          );

          return jobs
            .flatMap((job) => (Option.isSome(job) ? [job.value] : []))
            .toSorted((left, right) => right.startedAt.localeCompare(left.startedAt));
        }),
    }),
    tool({
      name: "log",
      description: "Read the newest lines of a job's stdout and stderr, while it runs or after it ends.",
      access: "read",
      pinned: true,
      input: Schema.Struct({
        id: jobId,
        lines: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2000 }))).annotate({
          description: "The newest lines to show from each stream, 50 by default",
        }),
      }),
      run: (input) =>
        Effect.gen(function* () {
          const job = yield* readJob(input.id);
          const lines = input.lines ?? 50;

          return {
            ...summary(job, yield* jobStatus(job)),
            stdout: tail(yield* readOptional(join(jobDirectory(job.id), "stdout")), lines),
            stderr: tail(yield* readOptional(join(jobDirectory(job.id), "stderr")), lines),
          };
        }),
    }),
    tool({
      name: "wait",
      description:
        "Wait up to timeoutSeconds for a job to end, then return its state, and its output once it has ended. A timeout of 0 checks without waiting.",
      access: "read",
      timeout: "11 minutes",
      input: Schema.Struct({
        id: jobId,
        timeoutSeconds: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 600 }))).annotate({
          description: "How long to wait, 45 by default and 600 at most",
        }),
      }),
      run: (input) =>
        Effect.gen(function* () {
          const job = yield* readJob(input.id);
          const deadline = (yield* Clock.currentTimeMillis) + (input.timeoutSeconds ?? 45) * 1000;
          let status = yield* jobStatus(job);

          while (status.state === "running" && (yield* Clock.currentTimeMillis) < deadline) {
            yield* Effect.sleep("2 seconds");
            status = yield* jobStatus(job);
          }

          return status.state === "running"
            ? summary(job, status)
            : { ...summary(job, status), ...(yield* jobResult(job)) };
        }),
    }),
    tool({
      name: "stop",
      description: "Stop a running job.",
      access: "write",
      input: Schema.Struct({ id: jobId }),
      resource: (input) => input.id,
      summary: (input) => `jobs stop ${input.id}`,
      run: (input) =>
        Effect.gen(function* () {
          const job = yield* readJob(input.id);
          const stopped = yield* runCli("systemctl", ["--user", "stop", job.unit], { timeout: "1 minute" });

          if (stopped.exitCode !== 0)
            return yield* Effect.fail(
              new Tool.Error({ message: `systemctl stop exited ${stopped.exitCode}\n${tailLines(stopped.stderr)}` }),
            );

          return summary(job, yield* jobStatus(job));
        }),
    }),
  ],
});

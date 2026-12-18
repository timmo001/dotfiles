import { Duration, Effect, Schema } from "effect";
import { CommandExecutor } from "../services/CommandExecutor.js";

/** Error raised when `hc` or `herdr-app` fails or returns unexpected output. */
export class HcError extends Schema.TaggedError<HcError>()("HcError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

/** Terminal summary entry returned by `hc ls --json`. */
export const HcTerminalSummary = Schema.Struct({
  address: Schema.String,
  agent: Schema.optional(Schema.NullOr(Schema.String)),
  cwd: Schema.optional(Schema.NullOr(Schema.String)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
  state: Schema.String,
  status: Schema.optional(Schema.NullOr(Schema.String)),
  turn: Schema.optional(Schema.Finite),
  where: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Terminal summary type from `hc ls --json`. */
export interface HcTerminalSummary extends Schema.Schema.Type<
  typeof HcTerminalSummary
> {}

/** Machine summary entry returned by `hc ls --json`. */
export const HcMachineSummary = Schema.Struct({
  name: Schema.String,
  state: Schema.String,
  why: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Machine summary type from `hc ls --json`. */
export interface HcMachineSummary extends Schema.Schema.Type<
  typeof HcMachineSummary
> {}

const HcListResponse = Schema.Struct({
  terminals: Schema.Array(HcTerminalSummary),
  machines: Schema.optional(Schema.Array(HcMachineSummary)),
});

/** Foreground process details reported by `hc get --json`. */
export const HcForeground = Schema.Struct({
  argv: Schema.optional(Schema.Array(Schema.String)),
  cwd: Schema.optional(Schema.NullOr(Schema.String)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
  pid: Schema.optional(Schema.NullOr(Schema.Finite)),
});

/** Status record reported by `hc get --json`. */
export const HcStatusRecord = Schema.Struct({
  app: Schema.optional(Schema.NullOr(Schema.String)),
  state: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Full terminal details returned by `hc get <target> --json`. */
export const HcTerminalDetail = Schema.Struct({
  address: Schema.String,
  argv: Schema.optional(Schema.Array(Schema.String)),
  cwd: Schema.optional(Schema.NullOr(Schema.String)),
  foreground: Schema.optional(Schema.NullOr(HcForeground)),
  labels: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
  records: Schema.optional(Schema.Record(Schema.String, HcStatusRecord)),
  state: Schema.String,
  status: Schema.optional(Schema.NullOr(HcStatusRecord)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  turn: Schema.optional(Schema.Finite),
});

/** Full terminal details type from `hc get <target> --json`. */
export interface HcTerminalDetail extends Schema.Schema.Type<
  typeof HcTerminalDetail
> {}

/** Terminal entry inside a `herdr-app ls` tab. */
export const HerdrAppTerminal = Schema.Struct({
  terminal: Schema.String,
  pane: Schema.String,
  status: Schema.optional(Schema.NullOr(Schema.String)),
  app: Schema.optional(Schema.NullOr(Schema.String)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
});

/** Terminal entry type from `herdr-app ls`. */
export interface HerdrAppTerminal extends Schema.Schema.Type<
  typeof HerdrAppTerminal
> {}

/** Tab entry inside a `herdr-app ls` space. */
export const HerdrAppTab = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  active: Schema.Boolean,
  settled: Schema.optional(Schema.Boolean),
  terminals: Schema.Array(HerdrAppTerminal),
});

/** Tab entry type from `herdr-app ls`. */
export interface HerdrAppTab extends Schema.Schema.Type<typeof HerdrAppTab> {}

/** Space entry returned by `herdr-app ls`. */
export const HerdrAppSpace = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  folder: Schema.optional(Schema.NullOr(Schema.String)),
  machine: Schema.optional(Schema.NullOr(Schema.String)),
  active: Schema.Boolean,
  tabs: Schema.Array(HerdrAppTab),
});

/** Space entry type from `herdr-app ls`. */
export interface HerdrAppSpace extends Schema.Schema.Type<
  typeof HerdrAppSpace
> {}

const HerdrAppListResponse = Schema.Struct({
  spaces: Schema.Array(HerdrAppSpace),
});

const HcRunResponse = Schema.Struct({
  address: Schema.String,
});

const HerdrAppDoResult = Schema.Struct({
  space: Schema.optional(Schema.String),
  tab: Schema.optional(Schema.String),
  pane: Schema.optional(Schema.String),
  terminal: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
});

/** Decoded result of `herdr-app do <command>`. */
export interface HerdrAppDoResult extends Schema.Schema.Type<
  typeof HerdrAppDoResult
> {}

const parseJson = <S extends Schema.Top>(
  schema: S,
  stdout: string,
  label: string,
) =>
  Schema.decodeEffect(Schema.fromJsonString(schema))(stdout).pipe(
    Effect.mapError(
      (cause) =>
        new HcError({
          message: `Invalid JSON from ${label}: ${cause.message}`,
          cause,
        }),
    ),
  );

const runCli = (
  command: string,
  args: readonly string[],
  timeout: Duration.Input = "5 seconds",
) =>
  Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    return yield* executor.run(command, args).pipe(
      Effect.timeout(timeout),
      Effect.mapError(
        (cause) =>
          new HcError({
            message: `${command} ${args.join(" ")} failed`,
            cause,
          }),
      ),
    );
  });

/** Extract the OpenCode session ID from a terminal's status records. */
export function openCodeSessionFromRecords(
  records:
    Readonly<Record<string, { readonly app?: string | null }>> | undefined,
): string | undefined {
  if (!records) return undefined;

  return Object.entries(records).find(
    ([id, record]) => record.app === "opencode" && id.startsWith("ses"),
  )?.[0];
}

/** List live terminals and machines from `hc ls --json`. */
export const hcList = (timeout: Duration.Input = "5 seconds") =>
  runCli("hc", ["ls", "--json"], timeout).pipe(
    Effect.flatMap((stdout) => parseJson(HcListResponse, stdout, "hc ls")),
    Effect.withSpan("hc.list"),
  );

/** Read full details for one terminal from `hc get <target> --json`. */
export const hcGet = Effect.fn("hc.get")(function* (
  target: string,
  timeout: Duration.Input = "5 seconds",
) {
  const stdout = yield* runCli("hc", ["get", target, "--json"], timeout);

  return yield* parseJson(HcTerminalDetail, stdout, `hc get ${target}`);
});

/** Start a background terminal with `hc run --bg --json`. */
export const hcRunBackground = Effect.fn("hc.runBackground")(
  function* (options: {
    readonly cwd: string;
    readonly argv: readonly string[];
    readonly name?: string;
    readonly labels?: Readonly<Record<string, string>>;
    readonly noParent?: boolean;
    readonly noNotify?: boolean;
    readonly rm?: boolean;
    readonly on?: string;
  }) {
    const args = [
      "run",
      "--bg",
      "--json",
      "--cwd",
      options.cwd,
      ...(options.name ? ["--name", options.name] : []),
      ...(options.on ? ["--on", options.on] : []),
      ...(options.noParent ? ["--no-parent"] : []),
      ...(options.noNotify ? ["--no-notify"] : []),
      ...(options.rm ? ["--rm"] : []),
      ...Object.entries(options.labels ?? {}).flatMap(([key, value]) => [
        "--label",
        `${key}=${value}`,
      ]),
      ...(options.argv.length > 0 ? ["--", ...options.argv] : []),
    ];

    const stdout = yield* runCli("hc", args, "10 seconds");

    return yield* parseJson(HcRunResponse, stdout, "hc run");
  },
);

/** Send text (pasted + Enter) to a terminal through `hc send`. */
export const hcSend = Effect.fn("hc.send")(function* (
  target: string,
  text: string,
  timeout: Duration.Input = "15 seconds",
) {
  yield* runCli("hc", ["send", target, text], timeout);
});

/** Wait for a terminal to settle through `hc wait`. */
export const hcWait = Effect.fn("hc.wait")(function* (
  target: string,
  timeoutSeconds = 30,
) {
  yield* runCli(
    "hc",
    ["wait", "--timeout", String(timeoutSeconds), target],
    Duration.seconds(timeoutSeconds + 5),
  );
});

/** List open spaces, tabs and terminals in the running Herdr window. */
export const herdrAppList = (timeout: Duration.Input = "5 seconds") =>
  runCli("herdr-app", ["ls"], timeout).pipe(
    Effect.flatMap((stdout) =>
      parseJson(HerdrAppListResponse, stdout, "herdr-app ls"),
    ),
    Effect.withSpan("herdrApp.list"),
  );

/** Valid JSON argument value passed to `herdr-app do <command>`. */
export type HerdrAppArgValue =
  string | number | boolean | null | undefined | readonly string[];

/** Run a `herdr-app do <command>` action with JSON arguments. */
export const herdrAppDo = Effect.fn("herdrApp.do")(function* (
  command: string,
  args?: Readonly<Record<string, HerdrAppArgValue>>,
  timeout: Duration.Input = "10 seconds",
) {
  const cliArgs =
    args === undefined
      ? ["do", command]
      : ["do", command, JSON.stringify(args)];

  const stdout = yield* runCli("herdr-app", cliArgs, timeout);
  const trimmed = stdout.trim();

  if (!trimmed) return {} satisfies HerdrAppDoResult;

  const decoded = yield* parseJson(
    HerdrAppDoResult,
    trimmed,
    `herdr-app do ${command}`,
  );

  if (decoded.error) return yield* new HcError({ message: decoded.error });

  return decoded;
});

/** Check whether the Herdr desktop app window is currently reachable. */
export const herdrAppReady = herdrAppList("2 seconds").pipe(
  Effect.as(true),
  Effect.catch(() => Effect.succeed(false)),
  Effect.withSpan("herdrApp.ready"),
);

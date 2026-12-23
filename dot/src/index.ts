import { NodeServices } from "@effect/platform-node";
import {
  Auth,
  GhCommandError,
  Repository,
  layer as ghLayer,
} from "@timmo001/effect-gh/cli";
import { Effect, Layer, Option, Result } from "effect";
import { CliConfig, CliError, Command } from "effect/cli";
import { join } from "path";
import { cliBuiltIns, dotCommand, resolveCliCommand } from "./cli/spec.js";
import {
  bootstrapGitPullRebase,
  bootstrapGitRepoExists,
  ensureBootstrapParent,
} from "./lib/bootstrapGit.js";
import { ENV, envString, setEnv, unsetEnv } from "./lib/env.js";
import { hyprlandSpawnerLayer } from "./lib/hyprlandEnv.js";
import { isGvfsPath, writeMirroredLog } from "./lib/logMirror.js";
import {
  CONFIG_DIR,
  STATE_DIR,
  ensureUserPath,
  expandHomePath,
} from "./lib/paths.js";
import { formatCause } from "./lib/schema.js";
import { offerAgentOnFailure } from "./lib/failureAgent.js";
import { withStepTimeout, withTimeoutOption } from "./lib/workflowStep.js";
import { DotDiff } from "./git/services/DotDiff.js";
import { GitHub, lazyGitHubApi } from "./git/services/GitHub.js";
import { GitNotifications } from "./git/services/GitNotifications.js";
import { GitPullRequests } from "./git/services/GitPullRequests.js";
import { GitIssues } from "./git/services/GitIssues.js";
import { GitStaging } from "./git/services/GitStaging.js";
import { CommandExecutor } from "./services/CommandExecutor.js";
import { Config } from "./services/Config.js";
import { Launcher } from "./services/Launcher.js";
import { OutputLog } from "./services/OutputLog.js";
import { ProcessRunner } from "./services/ProcessRunner.js";
import { Search } from "./services/Search.js";

const DEFAULT_INIT_LOG_FILE = join(STATE_DIR, "dot", "init.log");

const PRIVATE_DOTFILES_REPO = "timmo001/dotfiles-private";

ensureUserPath();

const args = process.argv.slice(2);

const ownArgs =
  args[0] === "run" && args.includes("--")
    ? args.slice(0, args.indexOf("--"))
    : args;

const resolvedCommand = resolveCliCommand(args);

// Full command path, such as "git commit", or empty for bare `dot`.
const commandPath = resolvedCommand.path.join(" ");

const unsupportedNegation = ownArgs.find(
  (arg) =>
    arg.startsWith("---") || arg === "--no-help" || arg.startsWith("--no-no-"),
);

if (unsupportedNegation) {
  console.error(`dot: unknown option '${unsupportedNegation}'`);
  process.exit(1);
}

if (commandPath === "" && resolvedCommand.rest !== undefined) {
  console.error(`dot: unknown command '${resolvedCommand.rest}'`);
  console.error("Run 'dot --help' to see available commands.");
  process.exit(1);
}

function optionValue(name: string): string | undefined {
  const equals = args.find((arg) => arg.startsWith(`${name}=`));

  if (equals) return equals.slice(name.length + 1);
  const index = args.indexOf(name);

  return index >= 0 ? args[index + 1] : undefined;
}

function validateFloatingWebappWidth(): void {
  if (commandPath !== "launch floating webapp") return;
  const width = optionValue("--width");

  if (width === undefined || /^\d+$/.test(width)) return;
  console.error("launch floating webapp: WIDTH must be a non-negative integer");
  process.exit(2);
}

function appendBootstrapLog(message: string | Uint8Array): void {
  const logFile = envString(ENV.DOT_LOG_FILE);

  if (logFile) writeMirroredLog(logFile, message);
}

async function prepareInit(): Promise<void> {
  if (args[0] !== "init" || args.includes("--help") || args.includes("-h"))
    return;

  const requested = expandHomePath(
    optionValue("--log") ??
      envString(ENV.DOT_INIT_LOG_FILE) ??
      DEFAULT_INIT_LOG_FILE,
  );

  setEnv(
    ENV.DOT_LOG_FILE,
    isGvfsPath(requested) ? DEFAULT_INIT_LOG_FILE : requested,
  );

  if (envString(ENV.DOT_LOG_FILE) !== requested)
    setEnv(ENV.DOT_LOG_MIRROR_FILE, requested);
  else unsetEnv(ENV.DOT_LOG_MIRROR_FILE);
  setEnv(ENV.DOT_TEE_INHERIT_LOG, "1");
  const logFile = envString(ENV.DOT_LOG_FILE);

  if (!logFile) return;
  writeMirroredLog(logFile, "", { truncate: true });

  if (envString(ENV.DOT_ALLOW_PRIVATE) === "never") return;

  const privatePath = expandHomePath(
    envString(ENV.DOTFILES_PRIVATE_DIR) ?? join(CONFIG_DIR, "dotfiles-private"),
  );

  if (bootstrapGitRepoExists(privatePath)) {
    const exitCode = bootstrapGitPullRebase(privatePath, appendBootstrapLog);

    if (exitCode !== 0 && envString(ENV.DOT_ALLOW_PRIVATE) === "always")
      process.exit(exitCode);

    return;
  }

  const bootstrapGh = ghLayer().pipe(Layer.provide(NodeServices.layer));

  const authenticated = await Effect.runPromise(
    Auth.status().pipe(
      Effect.orElseSucceed(() => false),
      Effect.provide(bootstrapGh),
    ),
  );

  if (!authenticated) {
    const message =
      "[WARN] Skipping private dotfiles clone; run `gh auth login` before `dot init` if private dotfiles are wanted.\n";

    process.stderr.write(message);
    appendBootstrapLog(message);

    if (envString(ENV.DOT_ALLOW_PRIVATE) === "always") process.exit(1);

    return;
  }

  ensureBootstrapParent(privatePath);
  appendBootstrapLog(
    `\n$ gh repo clone ${PRIVATE_DOTFILES_REPO} ${privatePath}\n`,
  );

  const clone = await Effect.runPromise(
    Repository.clone({
      repository: PRIVATE_DOTFILES_REPO,
      directory: privatePath,
    }).pipe(Effect.result, Effect.provide(bootstrapGh)),
  );

  const output = Result.isSuccess(clone)
    ? clone.success
    : clone.failure instanceof GhCommandError
      ? clone.failure
      : { stdout: "", stderr: `${formatCause(clone.failure)}\n` };

  process.stdout.write(output.stdout);
  process.stderr.write(output.stderr);
  appendBootstrapLog(output.stdout);
  appendBootstrapLog(output.stderr);

  if (Result.isFailure(clone))
    process.exit(
      clone.failure instanceof GhCommandError ? clone.failure.exitCode : 1,
    );
}

validateFloatingWebappWidth();

await prepareInit();

const CliLayers = Launcher.layer.pipe(
  Layer.provideMerge(DotDiff.layer),
  Layer.provideMerge(GitNotifications.layer),
  Layer.provideMerge(GitPullRequests.layer),
  Layer.provideMerge(GitIssues.layer),
  Layer.provideMerge(GitStaging.layer),
  Layer.provideMerge(GitHub.layer),
  Layer.provideMerge(lazyGitHubApi),
  Layer.provideMerge(ghLayer()),
  Layer.provideMerge(OutputLog.layer),
  Layer.provideMerge(CommandExecutor.layer),
  Layer.provideMerge(Config.layer),
  Layer.provideMerge(ProcessRunner.layer),
  Layer.provideMerge(Search.layer),
  Layer.provideMerge(hyprlandSpawnerLayer),
  Layer.provideMerge(NodeServices.layer),
);

const NATIVE_COMMAND_TIMEOUT_SECONDS = {
  install: 10 * 60,
  stow: 3 * 60,
  clean: 3 * 60,
  "setup private repo": 10 * 60,
  "setup public repo": 3 * 60,
  "private pkg publish": 30 * 60,
  firewall: 3 * 60,
  skills: 2 * 60 * 60,
  "agent sync": 2 * 60,
  "mcp sync": 2 * 60,
  "agent oxlint": 10 * 60,
  completions: 2 * 60,
} satisfies Partial<Record<string, number>>;

function commandLabel(command: string): string {
  return command
    .split(/[\s-]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function withNativeCommandTimeout<E, R>(
  command: string,
  effect: Effect.Effect<void, E, R>,
): Effect.Effect<void, E, R | OutputLog> {
  // A group's timeout also covers its subcommands, such as every `skills` command.
  const seconds = Object.entries(NATIVE_COMMAND_TIMEOUT_SECONDS).find(
    ([name]) => command === name || command.startsWith(`${name} `),
  )?.[1];

  if (!seconds || !command) return effect;

  // The progress renderer would erase the induction questions during opt-in.
  if (
    command === "agent oxlint" &&
    args.includes("--opt-in") &&
    process.stdin.isTTY === true &&
    process.stdout.isTTY === true
  )
    return effect;

  if (command.startsWith("skills") && args.includes("--json")) {
    return Effect.gen(function* () {
      const completed = yield* withTimeoutOption(effect, seconds);

      if (Option.isNone(completed)) {
        console.error(
          `${commandLabel(command)} exceeded ${seconds}s and was stopped`,
        );
        process.exitCode = 1;
      }
    });
  }

  return Effect.gen(function* () {
    const completed = yield* withStepTimeout(
      commandLabel(command),
      seconds,
      effect,
    );

    if (!completed) process.exitCode = 1;
  });
}

const commandProgram = Command.runWith(dotCommand, { version: "1.0.0" })(
  args.length === 0 ? ["--help"] : args,
);

const timedProgram = withNativeCommandTimeout(commandPath, commandProgram);

// Update checks report available work through their exit code.
const offersFailureAgent =
  (commandPath === "up" || commandPath === "stow") &&
  !args.some((arg) =>
    ["--check", "--check-repos", "--check-all", "--help", "-h"].includes(arg),
  );

const program = (
  offersFailureAgent
    ? offerAgentOnFailure(`dot ${args.join(" ")}`, timedProgram)
    : timedProgram
).pipe(
  Effect.provide(
    Layer.mergeAll(CliLayers, CliConfig.layer({ builtIns: cliBuiltIns })),
  ),
  Effect.catch((error) =>
    Effect.sync(() => {
      appendBootstrapLog(`\n[ERROR] ${formatCause(error)}\n`);

      if (!CliError.isCliError(error)) console.error(error);
      process.exitCode =
        CliError.isCliError(error) &&
        (commandPath.startsWith("launch") ||
          resolvedCommand.path[0] === "herdr")
          ? 2
          : 1;
    }),
  ),
);

Effect.runPromise(program)
  .then(() => process.exit(process.exitCode ?? 0))
  .catch((error) => {
    appendBootstrapLog(`\n[ERROR] ${formatCause(error)}\n`);
    console.error(error);
    process.exit(1);
  });

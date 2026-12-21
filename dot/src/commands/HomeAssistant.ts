import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { Console, Effect, FileSystem, Schema } from "effect";
import { isAgent } from "../lib/agent.js";
import { writeFileAtomic } from "../lib/atomicWrite.js";
import { ENV, envString } from "../lib/env.js";
import { readLinkOrNull } from "../lib/fsProbe.js";
import { herdrAppDo, herdrAppList } from "../lib/hc.js";
import { CONFIG_DIR, STATE_DIR, expandHomePath } from "../lib/paths.js";
import { formatCause } from "../lib/schema.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { herdrRepoOpen } from "./HerdrRepoOpen.js";
import { type StatusRunOptions, statusOf, statusRun } from "./StatusRun.js";

/** Home Assistant dev command failure. */
export class HomeAssistantError extends Schema.TaggedError<HomeAssistantError>()(
  "HomeAssistantError",
  { message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
) {}

const CONFIG_FILE = join(CONFIG_DIR, "dot", "homeassistant.yml");

/**
 * Arguments for a checkout's serve daemon, read by its pitchfork `run` script
 * through `{{ namespace }}`.
 */
const serveArgsFile = (namespace: string) =>
  join(STATE_DIR, "dot", "homeassistant", `${namespace}.serve.args`);

const Repository = Schema.Struct({
  directory: Schema.String,
  workspace: Schema.String,
});

const ServeTarget = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
  daemon: Schema.optional(Schema.String),
});

const HomeAssistantConfig = Schema.Struct({
  core: Schema.Struct({
    ...Repository.fields,
    daemon: Schema.String,
    url: Schema.String,
  }),
  frontend: Schema.Struct({
    ...Repository.fields,
    build: Schema.String,
    serve: Schema.Struct({
      daemon: Schema.String,
      url: Schema.String,
      targets: Schema.Record(Schema.String, ServeTarget),
    }),
    /** Template copied into a worktree's throwaway Core dev instance. */
    worktree: Schema.optional(Schema.Struct({ config: Schema.String })),
  }),
});

type HomeAssistantConfig = typeof HomeAssistantConfig.Type;

type Repository = typeof Repository.Type;

/** Frontend dev servers run through the frontend's own background mode. */
export const FRONTEND_SUITES = {
  gallery: { title: "Gallery", script: "dev:gallery", translations: true },
  demo: { title: "Demo", script: "dev:demo", translations: true },
  e2e: { title: "E2E App", script: "test:e2e:app:dev", translations: false },
} as const;

/** Frontend suite name accepted by `dot homeassistant frontend <suite>`. */
export type FrontendSuite = keyof typeof FRONTEND_SUITES;

const SUITE_NAMES: readonly FrontendSuite[] = ["gallery", "demo", "e2e"];

const decodeConfig = Schema.decodeUnknownEffect(HomeAssistantConfig);

const loadConfig = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  const text = yield* fs.readFileString(CONFIG_FILE).pipe(
    Effect.mapError(
      (cause) =>
        new HomeAssistantError({
          message: `Could not read ${CONFIG_FILE}`,
          cause,
        }),
    ),
  );

  const config = yield* Effect.try(() => Bun.YAML.parse(text)).pipe(
    Effect.flatMap((parsed) =>
      decodeConfig(parsed, { onExcessProperty: "error" }),
    ),
    Effect.mapError(
      (error) =>
        new HomeAssistantError({
          message: `Invalid ${CONFIG_FILE}: ${error.message}`,
        }),
    ),
  );

  return {
    ...config,
    core: { ...config.core, directory: expandHomePath(config.core.directory) },
    frontend: {
      ...config.frontend,
      directory: expandHomePath(config.frontend.directory),
      ...(config.frontend.worktree && {
        worktree: { config: expandHomePath(config.frontend.worktree.config) },
      }),
    },
  } satisfies HomeAssistantConfig;
}).pipe(Effect.withSpan("HomeAssistant.loadConfig"));

const fail = (message: string) => new HomeAssistantError({ message });

const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** A linked frontend worktree with its own pitchfork namespace and daemons. */
interface Worktree {
  readonly directory: string;
  /** The worktree's hostname label, from its directory name. */
  readonly label: string;
  /** `<main namespace>-<label>`, such as `ha-frontend-fix-logs`. */
  readonly namespace: string;
}

// A worktree label takes precedence over a daemon name in pitchfork's
// hostnames, so these would shadow the main checkout's daemons
const RESERVED_LABELS = new Set(["build", "dev", "serve"]);

// Kept out of `git status` in every worktree through the shared info/exclude
const WORKTREE_IGNORES = ["/pitchfork.local.toml", "/.ha-dev/"];

/** Ignored files in the main checkout that each worktree links to. */
const WORKTREE_SHARED_FILES = [
  "translations/token.json",
  "opencode.json",
  ".opencode/opencode.jsonc",
];

const namespaceOf = (daemon: string) => daemon.split("/")[0];

/**
 * Put a daemon and worktree label in front of a main checkout URL's project,
 * matching pitchfork's `<daemon>.<worktree>.<project>.<tld>` hostnames.
 */
const worktreeUrl = (url: string, daemon: string, label: string) => {
  const parsed = new URL(url);

  parsed.hostname = [
    daemon,
    label,
    ...parsed.hostname.split(".").slice(1),
  ].join(".");

  return parsed.origin;
};

const gitOut = Effect.fn("HomeAssistant.gitOut")(function* (
  cwd: string,
  args: readonly string[],
) {
  const executor = yield* CommandExecutor;

  return yield* executor.run("git", args, { cwd }).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );
});

const gitCommonDir = (cwd: string) =>
  gitOut(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);

const worktreeOf = Effect.fn("HomeAssistant.worktreeOf")(function* (
  config: HomeAssistantConfig,
  directory: string,
) {
  const label = basename(directory)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");

  if (label === "" || RESERVED_LABELS.has(label))
    return yield* fail(
      `The worktree ${directory} would get the hostname label "${label}", which clashes with the main checkout's daemons. Use a different worktree directory name.`,
    );

  return {
    directory,
    label,
    namespace: `${namespaceOf(config.frontend.serve.daemon)}-${label}`,
  } satisfies Worktree;
});

/**
 * The linked frontend worktree this command runs in, or `undefined` for the
 * main checkout and anywhere outside the frontend repository.
 */
const resolveWorktree = Effect.fn("HomeAssistant.resolveWorktree")(function* (
  config: HomeAssistantConfig,
) {
  const cwd = process.cwd();
  const main = config.frontend.directory;
  const top = yield* gitOut(cwd, ["rev-parse", "--show-toplevel"]);

  if (top === "" || top === main) return undefined;

  const [common, mainCommon] = yield* Effect.all([
    gitCommonDir(cwd),
    gitCommonDir(main),
  ]);

  if (common === "" || common !== mainCommon) return undefined;

  return yield* worktreeOf(config, top);
});

/**
 * The config as seen from a worktree: its own directory and daemons, with
 * `core` as its throwaway Core dev instance.
 */
const worktreeConfig = (
  config: HomeAssistantConfig,
  worktree: Worktree,
): HomeAssistantConfig => {
  const { serve } = config.frontend;
  const daemon = (name: string) => `${worktree.namespace}/${name}`;

  return {
    core: {
      ...config.core,
      daemon: daemon("dev"),
      url: worktreeUrl(serve.url, "dev", worktree.label),
    },
    frontend: {
      ...config.frontend,
      directory: worktree.directory,
      build: daemon("build"),
      serve: {
        ...serve,
        daemon: daemon("serve"),
        url: worktreeUrl(serve.url, "serve", worktree.label),
      },
    },
  };
};

/**
 * The config for the checkout this command runs in, with the main checkout's
 * config as `base`.
 */
const loadCheckout = Effect.gen(function* () {
  const base = yield* loadConfig;
  const worktree = yield* resolveWorktree(base);

  return {
    base,
    worktree,
    config: worktree ? worktreeConfig(base, worktree) : base,
  };
}).pipe(Effect.withSpan("HomeAssistant.loadCheckout"));

/** Mark a title with the worktree it runs in. */
const titled = (title: string, worktree: Worktree | undefined) =>
  worktree ? `${title} [${worktree.label}]` : title;

const PitchforkProjects = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      namespace: Schema.String,
      config: Schema.Array(Schema.String),
    }),
  ),
);

/**
 * Write the worktree's `pitchfork.local.toml`: its namespace, the main
 * checkout's registered pitchfork config and `frontend-worktree.toml` beside
 * it. Nothing is registered with pitchfork, so its global config is untouched.
 * Also links the main checkout's ignored shared files into the worktree.
 */
const ensureWorktreeConfig = Effect.fn("HomeAssistant.ensureWorktreeConfig")(
  function* (base: HomeAssistantConfig, worktree: Worktree) {
    const executor = yield* CommandExecutor;
    const fs = yield* FileSystem.FileSystem;
    const namespace = namespaceOf(base.frontend.serve.daemon);

    const projects = yield* executor
      .run("pitchfork", ["config", "list", "--json"])
      .pipe(
        Effect.flatMap(Schema.decodeEffect(PitchforkProjects)),
        Effect.mapError(() =>
          fail("Could not read pitchfork config list --json"),
        ),
      );

    const main = projects.find((project) => project.namespace === namespace)
      ?.config[0];

    if (main === undefined)
      return yield* fail(`No pitchfork config is registered for ${namespace}`);

    const extra = join(dirname(main), "frontend-worktree.toml");

    const read = (path: string) =>
      fs
        .readFileString(path)
        .pipe(Effect.mapError(() => fail(`Could not read ${path}`)));

    const content = [
      `# Generated by dot homeassistant from ${main} and ${extra}. Changes are overwritten.`,
      `namespace = "${worktree.namespace}"`,
      "",
      yield* read(main),
      yield* read(extra),
    ].join("\n");

    const target = join(worktree.directory, "pitchfork.local.toml");

    const current = yield* fs
      .readFileString(target)
      .pipe(Effect.orElseSucceed(() => ""));

    if (current !== content) writeFileAtomic(target, content);

    const exclude = join(
      yield* gitCommonDir(worktree.directory),
      "info",
      "exclude",
    );

    const excluded = yield* fs
      .readFileString(exclude)
      .pipe(Effect.orElseSucceed(() => ""));

    const lines = excluded.split("\n");
    const missing = WORKTREE_IGNORES.filter((line) => !lines.includes(line));

    if (missing.length > 0)
      writeFileAtomic(
        exclude,
        `${excluded}${excluded === "" || excluded.endsWith("\n") ? "" : "\n"}${missing.join("\n")}\n`,
        { createDirectory: true },
      );

    // Ignored files a worktree needs from the main checkout: the GitHub token
    // the build fetches nightly translations with (it otherwise stops at a
    // device login) and the project's OpenCode config and MCP servers
    for (const file of WORKTREE_SHARED_FILES) {
      const source = join(base.frontend.directory, file);
      const target = join(worktree.directory, file);

      if ((yield* fs.exists(source)) && !(yield* fs.exists(target))) {
        yield* fs.makeDirectory(dirname(target), { recursive: true });
        yield* fs.symlink(source, target);
      }
    }
  },
);

/** Install a new worktree's dependencies, which only touches node_modules. */
const ensureBootstrapped = Effect.fn("HomeAssistant.ensureBootstrapped")(
  function* (worktree: Worktree) {
    const executor = yield* CommandExecutor;
    const fs = yield* FileSystem.FileSystem;

    if (yield* fs.exists(join(worktree.directory, "node_modules"))) return;

    const exitCode = yield* executor.inherit("script/bootstrap", [], {
      cwd: worktree.directory,
    });

    if (exitCode !== 0)
      return yield* fail(`script/bootstrap exited with ${exitCode}`);
  },
);

/** Linked frontend worktrees that `dot homeassistant` has set up. */
const frontendWorktrees = Effect.fn("HomeAssistant.frontendWorktrees")(
  function* (base: HomeAssistantConfig) {
    const fs = yield* FileSystem.FileSystem;

    const directories = (yield* gitOut(base.frontend.directory, [
      "worktree",
      "list",
      "--porcelain",
    ]))
      .split("\n")
      .filter((line) => line.startsWith("worktree "))
      .map((line) => line.slice("worktree ".length))
      .filter((directory) => directory !== base.frontend.directory);

    const worktrees: Worktree[] = [];

    for (const directory of directories) {
      const configured = yield* fs
        .exists(join(directory, "pitchfork.local.toml"))
        .pipe(Effect.orElseSucceed(() => false));

      if (!configured) continue;

      const worktree = yield* worktreeOf(base, directory).pipe(
        Effect.orElseSucceed(() => undefined),
      );

      if (worktree) worktrees.push(worktree);
    }

    return worktrees;
  },
);

/**
 * Abort a rebase left in progress by a failed pull or rebase.
 *
 * @returns Whether a rebase was in progress and has been aborted, restoring
 *   the branch to its pre-rebase state.
 */
export const abortGitRebase = Effect.fn("HomeAssistant.abortRebase")(function* (
  cwd: string,
) {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;

  const inProgress = yield* Effect.gen(function* () {
    for (const directory of ["rebase-merge", "rebase-apply"]) {
      const relative = yield* executor
        .run("git", ["rev-parse", "--git-path", directory], { cwd })
        .pipe(
          Effect.map((output) => output.trim()),
          Effect.orElseSucceed(() => ""),
        );

      if (relative.length === 0) continue;

      const path = relative.startsWith("/") ? relative : join(cwd, relative);

      if (yield* fs.exists(path)) return true;
    }

    return false;
  });

  if (!inProgress) return false;

  const exitCode = yield* executor.inherit("git", ["rebase", "--abort"], {
    cwd,
  });

  if (exitCode !== 0)
    return yield* fail(`git rebase --abort exited with ${exitCode}`);

  return true;
});

const daemonStatus = Effect.fn("HomeAssistant.daemonStatus")(function* (
  daemon: string,
) {
  const executor = yield* CommandExecutor;

  return yield* executor.run("pitchfork", ["status", daemon]).pipe(
    Effect.map(statusOf),
    Effect.orElseSucceed(() => "unknown"),
  );
});

/** Whether this shell runs inside the repository's Herdr space. */
const inWorkspace = Effect.fn("HomeAssistant.inWorkspace")(function* (
  label: string,
) {
  const current = envString(ENV.HC_TERMINAL_ID);

  if (!current) return false;

  const listed = yield* herdrAppList("2 seconds").pipe(
    Effect.orElseSucceed(() => undefined),
  );

  return (
    listed?.spaces.some(
      (space) =>
        space.name === label &&
        space.tabs.some((tab) =>
          tab.terminals.some((term) => term.terminal === current),
        ),
    ) ?? false
  );
});

const statusRunArgs = (options: StatusRunOptions) => [
  "--title",
  options.title,
  ...(options.url ? ["--url", options.url] : []),
  ...(options.via ? ["--via", options.via] : []),
  ...(options.setup ? ["--setup", options.setup] : []),
  ...(options.pitchfork ? ["--pitchfork", options.pitchfork] : []),
  ...options.conflicts.flatMap((conflict) => ["--conflicts", conflict]),
  ...(options.attach ? ["--attach"] : []),
  ...(options.background ? ["--background"] : []),
  ...(options.command.length > 0 ? ["--", ...options.command] : []),
];

/** Where a background run opens: a pane split off `from`, or the calling pane. */
interface Split {
  readonly from?: string;
  readonly direction: "right" | "down";
}

/**
 * Run under `dot status run` in a new pane split off another. The shell exits
 * once the run succeeds, closing the pane, and stays open on failure.
 */
const launchSplit = Effect.fn("HomeAssistant.launchSplit")(
  function* (repository: Repository, options: StatusRunOptions, split: Split) {
    let from = split.from;

    if (!from) {
      const current = envString(ENV.HC_TERMINAL_ID);

      if (current) {
        const listed = yield* herdrAppList("2 seconds").pipe(
          Effect.orElseSucceed(() => undefined),
        );

        from = listed?.spaces
          .flatMap((space) => space.tabs)
          .flatMap((tab) => tab.terminals)
          .find((term) => term.terminal === current)?.pane;
      }
    }

    const runCommand = `${["dot", "status", "run", ...statusRunArgs(options)].map(quote).join(" ")} && exit`;

    const opened = yield* herdrAppDo("pane.split", {
      direction: split.direction,
      pane: from,
      argv: [
        "zsh",
        "-lic",
        `cd -- ${quote(repository.directory)} && ${runCommand}`,
      ],
    });

    if (opened.pane) {
      yield* herdrAppDo("pane.rename", {
        pane: opened.pane,
        name: options.title,
      }).pipe(Effect.ignore);
    }

    return opened.pane;
  },
  Effect.mapError((error) =>
    fail(`Could not open a Herdr pane: ${formatCause(error)}`),
  ),
);

/**
 * Run under `dot status run` in the repository. Under Herdr, a split runs in
 * its own pane in the current space; otherwise, outside the repository's
 * space, it opens a tab there instead, as the shell functions did.
 *
 * @returns The split pane, when one was opened.
 */
const launch = Effect.fn("HomeAssistant.launch")(function* (
  repository: Repository,
  options: StatusRunOptions,
  placement: { readonly noFocus?: boolean; readonly split?: Split } = {},
) {
  const inHerdr = envString(ENV.HC_TERMINAL_ID) !== undefined;

  if (inHerdr && placement.split)
    return yield* launchSplit(repository, options, placement.split);

  if (inHerdr && !(yield* inWorkspace(repository.workspace))) {
    const prefix = /^\[[^\]]+\]/.exec(repository.workspace)?.[0];

    yield* herdrRepoOpen({
      layout: "tab",
      label: repository.workspace,
      directory: repository.directory,
      tabLabel: options.title,
      afterPrefix: prefix,
      noFocus: placement.noFocus,
      command: ["dot", "status", "run", ...statusRunArgs(options)]
        .map(quote)
        .join(" "),
    });

    return undefined;
  }

  process.chdir(repository.directory);

  yield* statusRun(options);

  return undefined;
});

/**
 * Agents never get prompts, Herdr tabs or Git setup: a conflicting daemon is
 * an error to report to the user, and a running daemon is reused.
 */
const ensureNoConflicts = Effect.fn("HomeAssistant.ensureNoConflicts")(
  function* (conflicts: readonly string[], what: string) {
    for (const conflict of conflicts) {
      if ((yield* daemonStatus(conflict)) !== "running") continue;

      return yield* fail(
        `${conflict} is running and can't run alongside ${what}. ${isAgent() ? "If no other agent in Herdr is using it, stop it with" : "Stop it first with"} dot homeassistant stop.`,
      );
    }
  },
);

/**
 * Fail when a frontend suite holds the build lock that `what` needs. Suites
 * are not pitchfork daemons, so status-run's conflict prompt can't see them.
 */
const ensureNoRunningSuites = Effect.fn("HomeAssistant.ensureNoRunningSuites")(
  function* (what: string, except?: FrontendSuite) {
    const executor = yield* CommandExecutor;

    const {
      config: { frontend },
    } = yield* loadCheckout;

    const running = yield* Effect.filter(
      SUITE_NAMES.filter((suite) => suite !== except),
      (suite) =>
        executor
          .run("pnpm", suiteCommand(suite, "--status"), {
            cwd: frontend.directory,
          })
          .pipe(
            Effect.map((output) => / running at /.test(output)),
            Effect.orElseSucceed(() => false),
          ),
      { concurrency: "unbounded" },
    );

    if (running.length === 0) return;

    const stop = `dot homeassistant stop ${running.join(" ")}`;

    return yield* fail(
      `The ${running.join(", ")} dev server can't run alongside ${what}. ${isAgent() ? `If no other agent in Herdr is using it, stop it with ${stop}.` : `Stop it first with ${stop}.`}`,
    );
  },
);

const startDaemonAsAgent = Effect.fn("HomeAssistant.startDaemonAsAgent")(
  function* (
    daemon: string,
    url: string,
    conflicts: readonly string[],
    cwd?: string,
  ) {
    const executor = yield* CommandExecutor;

    yield* ensureNoConflicts(conflicts, daemon);

    if ((yield* daemonStatus(daemon)) === "running")
      return yield* Console.log(`${daemon} is already running at ${url}`);

    const exitCode = yield* executor.inherit("pitchfork", ["start", daemon], {
      cwd,
    });

    if (exitCode !== 0)
      return yield* fail(`pitchfork start ${daemon} exited with ${exitCode}`);

    yield* Console.log(`${daemon} is running at ${url}`);
  },
);

const runAsAgent = Effect.fn("HomeAssistant.runAsAgent")(function* (
  directory: string,
  command: readonly string[],
) {
  const executor = yield* CommandExecutor;
  const [cmd, ...args] = command;
  const exitCode = yield* executor.inherit(cmd, args, { cwd: directory });

  if (exitCode !== 0) process.exitCode = exitCode;
});

const frontendDaemons = (config: HomeAssistantConfig) => [
  config.frontend.build,
  config.frontend.serve.daemon,
];

const section = (title: string) =>
  Console.log(`\n${"-".repeat(32)}\n${title}\n${"-".repeat(32)}`);

/**
 * Prepare Core: on a clean tree, switch to dev and pull it (and with
 * `latest`, rebase onto upstream/dev and push), then create the virtual
 * environment if needed and run script/bootstrap. A rebase that stops on
 * conflicts is aborted so the branch is restored instead of left mid-rebase.
 */
export const coreSetup = Effect.fn("HomeAssistant.coreSetup")(
  function* (options: { readonly latest: boolean }) {
    if (isAgent())
      return yield* fail(
        "Core setup switches, pulls and pushes Core's dev branch. Ask the user to run it.",
      );

    const executor = yield* CommandExecutor;
    const fs = yield* FileSystem.FileSystem;
    const { core } = yield* loadConfig;
    const cwd = core.directory;

    const step = Effect.fn("HomeAssistant.coreSetup.step")(function* (
      cmd: string,
      args: readonly string[],
      env?: Readonly<Record<string, string>>,
    ) {
      const exitCode = yield* executor.inherit(cmd, args, { cwd, env });

      if (exitCode !== 0)
        return yield* fail(
          `${[cmd, ...args].join(" ")} exited with ${exitCode}`,
        );
    });

    const git = (...args: readonly string[]) =>
      executor.run("git", args, { cwd }).pipe(Effect.map((out) => out.trim()));

    const gitRebase = Effect.fn("HomeAssistant.coreSetup.rebase")(function* (
      args: readonly string[],
    ) {
      const exitCode = yield* executor.inherit("git", args, { cwd });

      if (exitCode === 0) return;

      const aborted = yield* abortGitRebase(cwd);

      return yield* fail(
        aborted
          ? `git ${args.join(" ")} exited with ${exitCode}; aborted the rebase and restored the branch`
          : `git ${args.join(" ")} exited with ${exitCode}`,
      );
    });

    yield* section("Git status");
    yield* step("git", ["status"]);

    if ((yield* git("status", "--porcelain")) !== "") {
      yield* Console.log(
        "[WARN] Working tree is not clean, so dev is not switched, pulled or rebased.",
      );
    } else {
      if ((yield* git("rev-parse", "--abbrev-ref", "HEAD")) !== "dev") {
        yield* section("Switching to dev");
        yield* step("git", ["switch", "dev"]);
      }

      yield* section("Pulling dev");
      yield* gitRebase(["pull", "--rebase"]);
      yield* step("git", ["fetch", "upstream", "dev"]);

      if (options.latest) {
        yield* section("Rebasing onto upstream/dev");
        yield* gitRebase(["rebase", "upstream/dev"]);

        const ahead = yield* git("rev-list", "HEAD@{upstream}..HEAD").pipe(
          Effect.orElseSucceed(() => ""),
        );

        if (ahead !== "") {
          yield* section("Pushing dev");
          yield* step("git", ["push", "--force-with-lease"]);
        }
      }
    }

    if (!(yield* fs.exists(join(cwd, ".venv", "bin", "python3")))) {
      yield* section("Creating the virtual environment");
      yield* step("script/setup", [], { VIRTUAL_ENV: "" });
    }

    yield* section("Running script/bootstrap");
    yield* step("script/bootstrap", [], coreVenvEnv(cwd));
  },
);

/** The environment that runs a command inside Core's virtual environment. */
const coreVenvEnv = (cwd: string) => {
  const venv = join(cwd, ".venv");

  return {
    VIRTUAL_ENV: venv,
    PATH: `${join(venv, "bin")}:${envString(ENV.PATH) ?? ""}`,
  };
};

/**
 * `--latest` under an agent: fast-forward Core's dev to upstream/dev and
 * bootstrap it, without switching branches, rebasing or pushing. Anything that
 * needs more than a fast-forward fails, naming the command for the user.
 */
const coreLatestAsAgent = Effect.fn("HomeAssistant.coreLatestAsAgent")(
  function* (core: HomeAssistantConfig["core"]) {
    const executor = yield* CommandExecutor;
    const fs = yield* FileSystem.FileSystem;
    const cwd = core.directory;

    const askUser =
      "Ask the user to run dot homeassistant core setup --latest.";

    const git = (...args: readonly string[]) => gitOut(cwd, args);

    const isAncestor = (ancestor: string, of: string) =>
      executor
        .exitCode("git", ["merge-base", "--is-ancestor", ancestor, of], { cwd })
        .pipe(Effect.map((code) => code === 0));

    if ((yield* git("status", "--porcelain")) !== "")
      return yield* fail(
        `Core has local changes, so --latest can't update dev under an agent. ${askUser}`,
      );

    const branch = yield* git("rev-parse", "--abbrev-ref", "HEAD");

    if (branch !== "dev")
      return yield* fail(
        `Core is on ${branch || "a detached HEAD"}, not dev, so --latest won't switch it under an agent. ${askUser}`,
      );

    const fetched = yield* executor.inherit(
      "git",
      ["fetch", "upstream", "dev"],
      { cwd },
    );

    if (fetched !== 0)
      return yield* fail(`git fetch upstream dev exited with ${fetched}`);

    if (yield* isAncestor("upstream/dev", "HEAD"))
      return yield* Console.log("Core's dev already has upstream/dev.");

    if (!(yield* isAncestor("HEAD", "upstream/dev")))
      return yield* fail(
        `Core's dev has commits upstream/dev doesn't, so it can't fast-forward. ${askUser}`,
      );

    if ((yield* daemonStatus(core.daemon)) === "running")
      return yield* fail(
        `${core.daemon} is running from the old dev. If no other agent in Herdr is using it, stop it with dot homeassistant stop, then run this again.`,
      );

    if (!(yield* fs.exists(join(cwd, ".venv", "bin", "python3"))))
      return yield* fail(`Core has no virtual environment yet. ${askUser}`);

    const merged = yield* executor.inherit(
      "git",
      ["merge", "--ff-only", "upstream/dev"],
      { cwd },
    );

    if (merged !== 0)
      return yield* fail(
        `git merge --ff-only upstream/dev exited with ${merged}`,
      );

    const bootstrapped = yield* executor.inherit("script/bootstrap", [], {
      cwd,
      env: coreVenvEnv(cwd),
    });

    if (bootstrapped !== 0)
      return yield* fail(`script/bootstrap exited with ${bootstrapped}`);

    yield* Console.log(
      `Fast-forwarded Core's dev to upstream/dev (${yield* git("rev-parse", "--short", "HEAD")}). origin/dev isn't pushed under an agent; dot homeassistant core setup --latest pushes it.`,
    );
  },
);

/** A background run splits off the calling pane unless told otherwise. */
const backgroundSplit = (background: boolean, split?: Split) =>
  split ?? (background ? { direction: "right" as const } : undefined);

const OnboardingSteps = Schema.Array(
  Schema.Struct({ step: Schema.String, done: Schema.Boolean }),
);

const AuthCode = Schema.Struct({ auth_code: Schema.String });

const AccessToken = Schema.Struct({ access_token: Schema.String });

/**
 * Onboard a worktree's dev instance through Core's onboarding API, as the
 * frontend's onboarding does, with the user `dev` and password `dev`.
 */
const onboardDevInstance = Effect.fn("HomeAssistant.onboardDevInstance")(
  function* (daemon: string) {
    const executor = yield* CommandExecutor;

    const status = yield* executor
      .run("pitchfork", ["status", daemon])
      .pipe(Effect.orElseSucceed(() => ""));

    const port = /^Port:\s*(\d+)/m.exec(status)?.[1];

    if (port === undefined)
      return yield* fail(`Could not find ${daemon}'s port in pitchfork status`);

    const origin = `http://127.0.0.1:${port}`;
    const clientId = `${origin}/`;

    const call = <S extends Schema.Top>(
      schema: S,
      path: string,
      init?: RequestInit,
    ) =>
      Effect.tryPromise(async () => {
        const response = await fetch(`${origin}${path}`, init);
        const text = await response.text();

        // Core removes the onboarding views once every step is done
        if (path === "/api/onboarding" && response.status === 404) return [];

        if (!response.ok) throw new Error(`${response.status} ${text}`);

        const parsed: unknown = JSON.parse(text);

        return parsed;
      }).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
        Effect.mapError((error) =>
          fail(`Onboarding ${daemon} failed at ${path}: ${error.message}`),
        ),
      );

    const post = (
      body: Readonly<Record<string, string>>,
      token?: string,
    ): RequestInit => ({
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
    });

    const pending = (yield* call(OnboardingSteps, "/api/onboarding"))
      .filter((step) => !step.done)
      .map((step) => step.step);

    if (pending.length === 0) return;

    if (!pending.includes("user"))
      return yield* Console.log(
        `${daemon} is part way through onboarding, so it is left for you to finish.`,
      );

    const { auth_code } = yield* call(
      AuthCode,
      "/api/onboarding/users",
      post({
        name: "Dev",
        username: "dev",
        password: "dev",
        client_id: clientId,
        language: "en",
      }),
    );

    const { access_token } = yield* call(AccessToken, "/auth/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: auth_code,
        client_id: clientId,
      }),
    });

    for (const step of ["core_config", "analytics"])
      if (pending.includes(step))
        yield* call(
          Schema.Unknown,
          `/api/onboarding/${step}`,
          post({}, access_token),
        );

    if (pending.includes("integration"))
      yield* call(
        AuthCode,
        "/api/onboarding/integration",
        post(
          { client_id: clientId, redirect_uri: `${clientId}?auth_callback=1` },
          access_token,
        ),
      );

    yield* Console.log(`Onboarded ${daemon}. Sign in as dev, password dev.`);
  },
);

/**
 * Copy the dev config template to a worktree's `.ha-dev/config`. The copy keeps
 * symlinks as they are, so each relative one, such as those stow makes into the
 * private overlay, is re-pointed at the absolute path it resolves to from the
 * template. Left alone it would dangle from any directory depth other than the
 * template's. The template is read from its real path, since stow may fold it
 * into a symlink, which the copy would otherwise keep as one.
 */
export const seedDevConfig = Effect.fn("HomeAssistant.seedDevConfig")(
  function* (template: string, config: string) {
    const fs = yield* FileSystem.FileSystem;
    const source = yield* fs.realPath(template);

    yield* fs.copy(source, config);

    for (const entry of yield* fs.readDirectory(config, { recursive: true })) {
      const link = join(config, entry);
      const target = yield* readLinkOrNull(link);

      if (target === null || isAbsolute(target)) continue;

      yield* fs.remove(link);
      yield* fs.symlink(resolve(dirname(join(source, entry)), target), link);
    }
  },
);

/**
 * Start a worktree's throwaway Core dev instance, which serves the worktree's
 * own watch build from its own config in `.ha-dev/config`.
 */
const worktreeCoreDev = Effect.fn("HomeAssistant.worktreeCoreDev")(function* (
  base: HomeAssistantConfig,
  worktree: Worktree,
  config: HomeAssistantConfig,
  options: {
    readonly latest: boolean;
    readonly fresh?: boolean;
    readonly onboarding?: boolean;
  },
) {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;
  const { core } = config;

  if (options.latest)
    return yield* fail(
      "--latest rebases the shared Core checkout, so run it from the main frontend checkout instead.",
    );

  const template = base.frontend.worktree?.config;

  if (template === undefined)
    return yield* fail(
      `Set frontend.worktree.config in ${CONFIG_FILE} to the config folder copied into a worktree's dev instance.`,
    );

  const hass = join(base.core.directory, ".venv", "bin", "hass");

  if (!(yield* fs.exists(hass)))
    return yield* fail(
      `${hass} is missing. ${isAgent() ? "Ask the user to run" : "Run"} dot homeassistant core setup first.`,
    );

  yield* ensureWorktreeConfig(base, worktree);
  yield* ensureBootstrapped(worktree);
  yield* ensureNoRunningSuites(core.daemon);

  const instance = join(worktree.directory, ".ha-dev");

  if (options.fresh) {
    if ((yield* daemonStatus(core.daemon)) === "running")
      yield* executor.inherit("pitchfork", ["stop", core.daemon], {
        cwd: worktree.directory,
      });

    yield* fs.remove(instance, { recursive: true, force: true });
  }

  if (!(yield* fs.exists(join(instance, "config")))) {
    yield* fs.makeDirectory(instance, { recursive: true });
    yield* seedDevConfig(template, join(instance, "config"));
  }

  yield* startDaemonAsAgent(
    core.daemon,
    core.url,
    [config.frontend.serve.daemon],
    worktree.directory,
  );

  if (!options.onboarding) yield* onboardDevInstance(core.daemon);
});

/**
 * Start Core serving the local frontend build. In a frontend worktree, start
 * the worktree's throwaway Core dev instance instead.
 */
export const coreDev = Effect.fn("HomeAssistant.coreDev")(function* (options: {
  readonly latest: boolean;
  readonly background: boolean;
  readonly fresh?: boolean;
  readonly onboarding?: boolean;
  readonly noFocus?: boolean;
  readonly split?: Split;
}) {
  const { base, worktree, config } = yield* loadCheckout;
  const { core } = config;
  const conflicts = [config.frontend.serve.daemon];

  if (worktree) {
    yield* worktreeCoreDev(base, worktree, config, options);

    return undefined;
  }

  if (options.fresh || options.onboarding)
    return yield* fail(
      "--fresh and --onboarding only apply to a frontend worktree's dev instance.",
    );

  yield* ensureNoRunningSuites(core.daemon);

  if (isAgent()) {
    if (options.latest) yield* coreLatestAsAgent(core);

    yield* startDaemonAsAgent(core.daemon, core.url, conflicts);

    return undefined;
  }

  return yield* launch(
    core,
    {
      title: options.latest ? "HA Core Dev (latest)" : "HA Core Dev",
      url: core.url,
      setup: `dot homeassistant core setup${options.latest ? " --latest" : ""}`,
      pitchfork: core.daemon,
      conflicts,
      attach: false,
      background: options.background,
      command: [],
    },
    {
      noFocus: options.noFocus,
      split: backgroundSplit(options.background, options.split),
    },
  );
});

/** Start the frontend watch build that Core serves. */
export const frontendDev = Effect.fn("HomeAssistant.frontendDev")(
  function* (options: {
    readonly background: boolean;
    readonly attach: boolean;
    readonly split?: Split;
  }) {
    const { base, worktree, config } = yield* loadCheckout;
    const { frontend } = config;
    const conflicts = [frontend.serve.daemon];

    if (worktree) yield* ensureWorktreeConfig(base, worktree);

    yield* ensureNoRunningSuites(frontend.build);

    if (isAgent()) {
      if (worktree) yield* ensureBootstrapped(worktree);

      return yield* startDaemonAsAgent(
        frontend.build,
        config.core.url,
        conflicts,
        frontend.directory,
      );
    }

    yield* launch(
      frontend,
      {
        title: titled("HA Frontend Dev", worktree),
        url: config.core.url,
        via: "HA Core",
        setup: "script/bootstrap",
        pitchfork: frontend.build,
        conflicts,
        attach: options.attach,
        background: options.background,
        command: [],
      },
      { split: backgroundSplit(options.background, options.split) },
    );
  },
);

/**
 * Start the frontend dev server against a configured target, a Core URL, or
 * its default Core.
 */
export const frontendServe = Effect.fn("HomeAssistant.frontendServe")(
  function* (options: {
    readonly target?: string;
    readonly background: boolean;
  }) {
    const executor = yield* CommandExecutor;
    const { base, worktree, config } = yield* loadCheckout;
    const { frontend } = config;
    const { serve } = frontend;
    const conflicts = [frontend.build];

    const target =
      options.target === undefined
        ? undefined
        : /^https?:\/\//.test(options.target)
          ? { title: options.target, url: options.target, daemon: undefined }
          : serve.targets[options.target];

    if (options.target !== undefined && target === undefined)
      return yield* fail(
        `Unknown serve target ${options.target}. Use a URL or one of: ${Object.keys(serve.targets).join(", ")}`,
      );

    if (isAgent() && (yield* daemonStatus(serve.daemon)) === "running")
      return yield* Console.log(
        `${serve.daemon} is already running at ${serve.url}. If no other agent in Herdr is using it, restart it against another Core.`,
      );

    if (isAgent()) yield* ensureNoConflicts(conflicts, serve.daemon);

    yield* ensureNoRunningSuites(serve.daemon);

    if (worktree) {
      yield* ensureWorktreeConfig(base, worktree);

      if (isAgent()) yield* ensureBootstrapped(worktree);

      // Only forwarders started by dot, such as ha-core/prod, accept any
      // worktree's origin
      if (target?.daemon === undefined)
        yield* Console.log(
          `${target ? target.url : "The Core it connects to"} must allow ${serve.url} in its http cors_allowed_origins.`,
        );
    }

    if (
      target?.daemon !== undefined &&
      (yield* daemonStatus(target.daemon)) !== "running"
    ) {
      const exitCode = yield* executor.inherit("pitchfork", [
        "start",
        target.daemon,
      ]);

      if (exitCode !== 0)
        return yield* fail(
          `pitchfork start ${target.daemon} exited with ${exitCode}`,
        );
    }

    writeFileAtomic(
      serveArgsFile(namespaceOf(serve.daemon)),
      target ? `-c ${quote(target.url)}\n` : "\n",
      { createDirectory: true },
    );

    if (isAgent())
      return yield* startDaemonAsAgent(
        serve.daemon,
        serve.url,
        conflicts,
        frontend.directory,
      );

    yield* launch(
      frontend,
      {
        title: titled(
          target ? `HA Frontend Serve (${target.title})` : "HA Frontend Serve",
          worktree,
        ),
        url: serve.url,
        setup: "script/bootstrap",
        pitchfork: serve.daemon,
        conflicts,
        attach: false,
        background: options.background,
        command: [],
      },
      { split: backgroundSplit(options.background) },
    );
  },
);

/**
 * Run a frontend command that takes the frontend's build lock, stopping the
 * frontend daemons first.
 */
const frontendLocked = Effect.fn("HomeAssistant.frontendLocked")(function* (
  title: string,
  command: readonly string[],
  setup: boolean,
  suite?: FrontendSuite,
  background = false,
) {
  const { worktree, config } = yield* loadCheckout;
  const { frontend } = config;
  const conflicts = frontendDaemons(config);

  yield* ensureNoRunningSuites(title, suite);

  if (isAgent()) {
    yield* ensureNoConflicts(conflicts, title);

    return yield* runAsAgent(frontend.directory, command);
  }

  yield* launch(
    frontend,
    {
      title: titled(title, worktree),
      setup: setup ? "script/bootstrap" : undefined,
      conflicts,
      attach: false,
      background: false,
      command,
    },
    { split: backgroundSplit(background) },
  );
});

/** Start a frontend suite dev server: the gallery, demo or e2e app. */
export const frontendSuite = Effect.fn("HomeAssistant.frontendSuite")(
  function* (suite: FrontendSuite, options: { readonly background: boolean }) {
    const { title, script, translations } = FRONTEND_SUITES[suite];

    return yield* frontendLocked(
      `HA Frontend ${title}`,
      [
        "pnpm",
        script,
        ...(translations ? ["--fetch-translations"] : []),
        ...(options.background || isAgent() ? ["--background"] : []),
      ],
      true,
      suite,
      options.background,
    );
  },
);

/** Run the frontend production build. */
export const frontendBuild = frontendLocked(
  "HA Frontend Build",
  ["pnpm", "build"],
  false,
);

/** Run the frontend e2e tests, which build their suites first. */
export const frontendTestE2e = Effect.fn("HomeAssistant.frontendTestE2e")(
  function* (suite: string | undefined) {
    return yield* frontendLocked(
      "HA Frontend E2E Tests",
      ["pnpm", suite ? `test:e2e:${suite}` : "test:e2e"],
      false,
    );
  },
);

/**
 * Start Core and the frontend build in their own Herdr tabs, or with
 * `background`, in panes split off the calling one: Core to the right and
 * the frontend below it.
 */
export const homeAssistantDev = Effect.fn("HomeAssistant.dev")(
  function* (options: { readonly background: boolean }) {
    const { worktree } = yield* loadCheckout;

    // A worktree's dev instance starts its build through depends
    if (isAgent() || worktree) {
      yield* coreDev({ latest: false, background: true });

      return;
    }

    if (envString(ENV.HC_TERMINAL_ID) === undefined)
      return yield* fail("dot homeassistant dev requires Herdr");

    const corePane = yield* coreDev({
      latest: true,
      background: options.background,
      noFocus: true,
    });

    return yield* frontendDev({
      background: options.background,
      attach: true,
      split: corePane ? { from: corePane, direction: "down" } : undefined,
    });
  },
);

/** A daemon or suite that `status`, `stop` and `logs` act on. */
type Target =
  | { readonly kind: "daemon"; readonly name: string; readonly url?: string }
  | { readonly kind: "suite"; readonly suite: FrontendSuite };

const allTargets = (config: HomeAssistantConfig) => {
  const targets = new Map<string, Target>([
    [
      "core",
      { kind: "daemon", name: config.core.daemon, url: config.core.url },
    ],
    [
      "build",
      { kind: "daemon", name: config.frontend.build, url: config.core.url },
    ],
    [
      "serve",
      {
        kind: "daemon",
        name: config.frontend.serve.daemon,
        url: config.frontend.serve.url,
      },
    ],
  ]);

  for (const [name, target] of Object.entries(config.frontend.serve.targets))
    if (target.daemon !== undefined)
      targets.set(name, {
        kind: "daemon",
        name: target.daemon,
        url: target.url,
      });

  for (const suite of SUITE_NAMES) targets.set(suite, { kind: "suite", suite });

  return targets;
};

const selectTargets = Effect.fn("HomeAssistant.selectTargets")(function* (
  names: readonly string[],
) {
  const { base, worktree, config } = yield* loadCheckout;
  const targets = allTargets(config);

  if (names.length === 0)
    return { base, worktree, config, selected: [...targets.values()] };

  const selected: Target[] = [];

  for (const name of names) {
    const target = targets.get(name);

    if (target === undefined)
      return yield* fail(
        `Unknown target ${name}. Use one of: ${[...targets.keys()].join(", ")}`,
      );

    selected.push(target);
  }

  return { base, worktree, config, selected };
});

const suiteCommand = (suite: FrontendSuite, flag: string) => [
  FRONTEND_SUITES[suite].script,
  flag,
];

const printDaemonStatus = Effect.fn("HomeAssistant.printDaemonStatus")(
  function* (name: string, url: string | undefined) {
    const status = yield* daemonStatus(name);

    yield* Console.log(`${name}  ${status}${url ? `  ${url}` : ""}`);
  },
);

/**
 * Show the state of the Home Assistant daemons and frontend suites. With no
 * names, list the main checkout's and every frontend worktree's.
 */
export const homeAssistantStatus = Effect.fn("HomeAssistant.status")(function* (
  names: readonly string[],
) {
  const executor = yield* CommandExecutor;
  const selection = yield* selectTargets(names);
  const all = names.length === 0;
  const config = all ? selection.base : selection.config;
  const selected = all ? [...allTargets(config).values()] : selection.selected;

  for (const target of selected) {
    if (target.kind === "daemon") {
      yield* printDaemonStatus(target.name, target.url);
      continue;
    }

    yield* executor.inherit("pnpm", suiteCommand(target.suite, "--status"), {
      cwd: selection.base.frontend.directory,
    });
  }

  if (!all) return;

  for (const worktree of yield* frontendWorktrees(config)) {
    const view = worktreeConfig(config, worktree);

    yield* Console.log(`\n${worktree.directory}`);

    for (const name of ["core", "build", "serve"]) {
      const target = allTargets(view).get(name);

      if (target?.kind === "daemon")
        yield* printDaemonStatus(target.name, target.url);
    }
  }
});

/**
 * Stop Home Assistant daemons and frontend suites; with no names or `all`,
 * all of the current checkout's. A worktree leaves the shared serve target
 * daemons alone. Agents must name the targets or pass `all`.
 */
export const homeAssistantStop = Effect.fn("HomeAssistant.stop")(function* (
  requested: readonly string[],
) {
  if (requested.length === 0 && isAgent())
    return yield* fail(
      "Name the dev servers to stop, or all to stop every one this checkout owns.",
    );

  if (requested.includes("all") && requested.length > 1)
    return yield* fail(
      "all stops every dev server; don't name others with it.",
    );

  const names = requested.includes("all") ? [] : requested;
  const executor = yield* CommandExecutor;
  const { base, worktree, config, selected } = yield* selectTargets(names);
  const all = worktree === undefined || names.length > 0;

  const daemons = selected.flatMap((target) =>
    target.kind === "daemon" &&
    (all || target.name.startsWith(`${worktree.namespace}/`))
      ? [target.name]
      : [],
  );

  if (daemons.length > 0)
    yield* executor.inherit("pitchfork", ["stop", ...daemons], {
      cwd: config.frontend.directory,
    });

  // Suites only run from the main checkout
  if (all)
    for (const target of selected)
      if (target.kind === "suite")
        yield* executor.inherit("pnpm", suiteCommand(target.suite, "--stop"), {
          cwd: base.frontend.directory,
        });
});

/** Print or follow a daemon's or suite's logs. */
export const homeAssistantLogs = Effect.fn("HomeAssistant.logs")(function* (
  name: string,
  options: { readonly follow: boolean; readonly lines: number },
) {
  const executor = yield* CommandExecutor;
  const { base, selected } = yield* selectTargets([name]);
  const [target] = selected;

  if (options.follow && isAgent())
    return yield* fail(
      "--follow never returns. Read recent lines with --lines instead.",
    );

  if (target.kind === "daemon")
    return yield* executor.inherit("pitchfork", [
      "logs",
      "--no-pager",
      ...(options.follow ? ["--tail"] : ["-n", String(options.lines)]),
      target.name,
    ]);

  const args = suiteCommand(target.suite, "--logs");

  if (options.follow)
    return yield* executor.inherit("pnpm", [...args, "--follow"], {
      cwd: base.frontend.directory,
    });

  // The frontend prints the whole log file, so keep only the last lines.
  const output = yield* executor.run("pnpm", args, {
    cwd: base.frontend.directory,
    mergeStderr: true,
  });

  yield* Console.log(
    output.trimEnd().split("\n").slice(-options.lines).join("\n"),
  );

  return 0;
});

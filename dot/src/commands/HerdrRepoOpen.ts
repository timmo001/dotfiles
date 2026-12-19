import { Cause, Effect, FileSystem, Schedule, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { join, resolve } from "path";
import {
  HcError,
  hcGet,
  hcRunBackground,
  hcSend,
  hcWait,
  herdrAppDo,
  herdrAppList,
  herdrAppReady,
  openCodeSessionFromRecords,
  type HcTerminalDetail,
} from "../lib/hc.js";
import { CACHE_DIR, HOME_DIR } from "../lib/paths.js";
import { formatCause } from "../lib/schema.js";
import { CommandError, CommandExecutor } from "../services/CommandExecutor.js";
import { installedHerdrAgents } from "./HerdrAgents.js";
import { SESSION_ID_PATTERN } from "./SessionStatus.js";
import {
  createHerdrModelSession,
  HerdrModelError,
  paneRunsOpenCode,
  resolveOpenCodeExecutable,
  switchHerdrModel,
} from "./HerdrModel.js";

const READINESS_SCHEDULE = Schedule.recurs(49).pipe(
  Schedule.addDelay(() => Effect.succeed("100 millis")),
);

// Qt::KeyboardModifier values passed unchanged by desktop click/key events.
const SHIFT_MODIFIER = 0x02000000;

const CONTROL_MODIFIER = 0x04000000;

const ALT_MODIFIER = 0x08000000;

const PickerCacheSchema = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    path: Schema.String,
    herdrAfter: Schema.optionalKey(Schema.String),
  }),
);

/** Parsed repository-opening options. */
export interface HerdrRepoOpenOptions {
  /** Placement override; auto reuses an idle shell pane or splits right. */
  readonly layout?: "auto" | "vertical" | "horizontal" | "tab";
  /** Qt keyboard modifiers, resolved with Ctrl, Alt, then Shift precedence. */
  readonly modifiers?: number;
  /** Requested Herdr space label. */
  readonly label: string;
  /** Repository working directory. */
  readonly directory: string;
  /** Label for the selected command tab or new pane. */
  readonly tabLabel?: string;
  /** Optional command to run in the selected repository. */
  readonly command?: string;
  /** Expected agent kind for an explicit command. */
  readonly agentKind?: string;
  /** Installed launcher identity from dot herdr agents. */
  readonly agent?: string;
  /** OpenCode 2 model name or unique match, selected before launch. */
  readonly model?: string;
  /** Explicit model variant, mutually exclusive with a #variant suffix. */
  readonly variant?: string;
  /** Unique name assigned to the terminal before prompting. */
  readonly agentName?: string;
  /** Existing OpenCode 2 session to open; excludes model. */
  readonly sessionId?: string;
  /** Initial prompt delivered through `hc send` after the selected agent is ready. */
  readonly prompt?: string;
  /** File whose contents are sent as the initial prompt; excludes prompt. */
  readonly promptFile?: string;
  /** Place a new space after the last one whose label starts with this prefix. */
  readonly afterPrefix?: string;
  /** Leave the current view focused and do not launch the Herdr window. */
  readonly noFocus?: boolean;
  /** Print the selected resources and launch outcome as JSON. */
  readonly json?: boolean;
  /** Repository picker cache used to resolve the canonical label. */
  readonly pickerCache?: string;
}

/** Runtime controls used to test Herdr client readiness deterministically. */
export interface HerdrRepoOpenRuntime {
  /** Retry schedule for waiting on the foreground Herdr app window. */
  readonly readinessSchedule?: Schedule.Schedule<number>;
  /** Probe that reports whether `herdr-app` is reachable. */
  readonly foregroundClientReady?: Effect.Effect<boolean>;
  /** Start the Herdr desktop app without waiting for it to exit. */
  readonly launchTerminal?: Effect.Effect<void, HerdrRepoOpenError>;
}

/** Domain error raised by the Herdr repository opener. */
export class HerdrRepoOpenError extends Schema.TaggedError<HerdrRepoOpenError>()(
  "HerdrRepoOpenError",
  {
    message: Schema.String,
    exitCode: Schema.Union([Schema.Literal(1), Schema.Literal(2)]),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

class TerminalNotReady extends Schema.TaggedError<TerminalNotReady>()(
  "TerminalNotReady",
  {},
) {}

function fail(message: string, exitCode: 1 | 2 = 1): never {
  throw new HerdrRepoOpenError({ message, exitCode });
}

const readPromptFile = Effect.fn("herdrRepoOpen.readPromptFile")(function* (
  path: string,
) {
  const fs = yield* FileSystem.FileSystem;

  const text = yield* fs.readFileString(path).pipe(
    Effect.catch((error) =>
      fs.exists(path).pipe(
        Effect.orElseSucceed(() => false),
        Effect.map((present) =>
          fail(
            present
              ? `Could not read prompt file ${path}: ${formatCause(error)}`
              : `Prompt file ${path} does not exist`,
            2,
          ),
        ),
      ),
    ),
  );

  if (!text.trim()) return fail(`Prompt file ${path} is empty`, 2);

  return text.trimEnd();
});

const readPickerCache = Effect.fn("herdrRepoOpen.readPickerCache")(function* (
  options: HerdrRepoOpenOptions,
) {
  const fs = yield* FileSystem.FileSystem;

  const path =
    options.pickerCache ?? join(CACHE_DIR, "dot", "repo-picker.json");

  if (!(yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false))))
    return [];

  return yield* fs.readFileString(path).pipe(
    Effect.map((text) =>
      Schema.decodeUnknownSync(PickerCacheSchema)(JSON.parse(text)),
    ),
    Effect.catchCause(() => Effect.succeed([])),
  );
});

const commandToArgv = (
  command: string,
  executable: string | undefined,
  sessionId: string | undefined,
): readonly string[] => {
  if (executable) {
    return sessionId ? [executable, "--session", sessionId] : [executable];
  }

  return ["zsh", "-lic", command];
};

const waitForAgentDetail = Effect.fn("herdrRepoOpen.waitForAgent")(function* (
  terminal: string,
  expectedKind: string,
  expectedExecutable: string | undefined,
) {
  yield* hcWait(terminal, 30).pipe(Effect.ignore);

  const detail = yield* hcGet(terminal).pipe(
    Effect.filterOrFail(
      (info) =>
        info.status?.app === expectedKind ||
        info.foreground?.name !== undefined,
      () => new TerminalNotReady(),
    ),
    Effect.retry(
      Schedule.recurs(30).pipe(
        Schedule.addDelay(() => Effect.succeed("500 millis")),
      ),
    ),
    Effect.timeout("20 seconds"),
    Effect.catch(() => hcGet(terminal)),
  );

  if (
    expectedExecutable &&
    !(yield* paneRunsOpenCode(terminal, expectedExecutable))
  )
    return fail("OpenCode 2 did not start through the expected runtime");

  return detail;
});

/** Open or focus a repository space in `herdr-app` (or run headless in `hc` with `--no-focus`). */
export const openHerdrRepo = Effect.fn("herdrRepoOpen")(function* (
  options: HerdrRepoOpenOptions,
  runtime: HerdrRepoOpenRuntime = {},
) {
  const executor = yield* CommandExecutor;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const pickerEntries = yield* readPickerCache(options);

  const label =
    pickerEntries.find((entry) => entry.path === options.directory)?.name ??
    options.label;

  const directory = resolve(options.directory);

  if (options.layout !== undefined && options.modifiers !== undefined)
    return fail("Use only one of --layout or --modifiers", 2);

  if (options.prompt !== undefined && options.promptFile !== undefined)
    return fail("Use only one of --prompt or --prompt-file", 2);

  const prompt =
    options.promptFile === undefined
      ? options.prompt
      : yield* readPromptFile(options.promptFile);

  const modifiers = options.modifiers ?? 0;

  const layout =
    options.layout ??
    (modifiers & CONTROL_MODIFIER
      ? "tab"
      : modifiers & ALT_MODIFIER
        ? "horizontal"
        : modifiers & SHIFT_MODIFIER
          ? "vertical"
          : "auto");

  if (
    options.agent !== undefined &&
    (options.command !== undefined || options.agentKind !== undefined)
  )
    return fail("Use --agent or a command with --agent-kind, not both", 2);

  const launcher =
    options.agent === undefined
      ? undefined
      : (yield* installedHerdrAgents).find(
          (target) => target.command === options.agent,
        );

  if (options.agent !== undefined && !launcher)
    return fail(
      `Agent ${options.agent} is not available in dot herdr agents`,
      2,
    );

  if (options.model !== undefined && options.agent !== "opencode2")
    return fail("--model requires --agent opencode2", 2);

  if (options.variant !== undefined && options.model === undefined)
    return fail("--variant requires --model", 2);

  if (options.sessionId !== undefined && options.model !== undefined)
    return fail("Open an existing session or choose a model, not both", 2);

  if (options.sessionId !== undefined && options.agent !== "opencode2")
    return fail("An existing session requires --agent opencode2", 2);

  if (
    options.sessionId !== undefined &&
    !SESSION_ID_PATTERN.test(options.sessionId)
  )
    return fail(`Invalid OpenCode session ID ${options.sessionId}`, 2);

  const command = launcher?.executable ?? options.command;
  const runnableCommand = command?.trim() ? command : undefined;
  const agentKind = launcher?.kind ?? options.agentKind;
  const tabLabel = options.tabLabel ?? launcher?.label ?? "Shell";

  if (
    (prompt !== undefined || options.agentName !== undefined) &&
    (!runnableCommand || !agentKind)
  )
    return fail(
      "A prompt or agent name requires --agent or a command with --agent-kind",
      2,
    );

  if (agentKind && !runnableCommand)
    return fail("--agent-kind requires a command", 2);

  if (
    options.agentName !== undefined &&
    !/^[a-z][a-z0-9_-]{0,31}$/.test(options.agentName)
  )
    return fail(
      "Agent names must start with a lowercase letter and contain only lowercase letters, digits, '-' or '_' (1-32 characters)",
      2,
    );

  let expectedExecutable: string | undefined;

  if (agentKind && command === join(HOME_DIR, ".local", "bin", "opencode2")) {
    yield* executor.run("test", ["-x", command]);
    expectedExecutable = yield* resolveOpenCodeExecutable(options.directory);
  }

  const selected =
    options.model === undefined
      ? undefined
      : yield* createHerdrModelSession(
          options.model,
          directory,
          options.variant,
        );

  const sessionId = selected?.sessionId ?? options.sessionId;

  const argv =
    runnableCommand !== undefined
      ? commandToArgv(runnableCommand, launcher?.executable, sessionId)
      : undefined;

  const clientReady = runtime.foregroundClientReady ?? herdrAppReady;

  const launchTerminal =
    runtime.launchTerminal ??
    spawner
      .spawn(
        ChildProcess.make("uwsm", ["app", "--", "herdr-app"], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
          detached: true,
        }),
      )
      .pipe(
        Effect.flatMap((child) => child.unref),
        Effect.asVoid,
        Effect.scoped,
        Effect.mapError(
          (error) =>
            new HerdrRepoOpenError({
              message: `Could not launch herdr-app: ${formatCause(error)}`,
              exitCode: 1,
            }),
        ),
      );

  const appReachable = yield* clientReady;

  if (!options.noFocus && !appReachable) {
    yield* launchTerminal;

    yield* clientReady.pipe(
      Effect.filterOrFail(
        (ready) => ready,
        () => new TerminalNotReady(),
      ),
      Effect.retry(runtime.readinessSchedule ?? READINESS_SCHEDULE),
      Effect.mapError(
        (cause) =>
          new HerdrRepoOpenError({
            message: "herdr-app did not become ready",
            exitCode: 1,
            cause,
          }),
      ),
    );
  }

  // Headless background launch when noFocus is set and herdr-app isn't open.
  if (options.noFocus && !appReachable && command !== undefined) {
    const started = yield* hcRunBackground({
      cwd: directory,
      argv: argv ?? [],
      name: options.agentName,
      noParent: true,
      noNotify: true,
    });

    let detail: HcTerminalDetail | undefined;

    if (agentKind) {
      detail = yield* waitForAgentDetail(
        started.address,
        agentKind,
        expectedExecutable,
      );

      if (prompt !== undefined) yield* hcSend(started.address, prompt);
    }

    return {
      workspaceId: "",
      tabId: null,
      paneId: started.address,
      directory,
      created: { workspace: false, tab: false, pane: true },
      agent: detail
        ? {
            kind: detail.status?.app ?? agentKind ?? null,
            name: detail.name ?? options.agentName ?? null,
            status: detail.status?.state ?? detail.state,
            session: openCodeSessionFromRecords(detail.records) ?? null,
          }
        : null,
      promptSent: prompt !== undefined && detail !== undefined,
      model: selected?.model ?? null,
      sessionId: sessionId ?? null,
    };
  }

  const { spaces } = yield* herdrAppList();
  const localSpaces = spaces.filter((space) => !space.machine);

  const existing =
    localSpaces.find((space) => space.name === label) ??
    localSpaces.find((space) => space.folder === directory);

  let workspaceId = existing?.id;
  let tabId: string | undefined;
  let terminalAddress: string | undefined;
  const created = { workspace: false, tab: false, pane: false };
  const focus = !options.noFocus;

  if (!workspaceId) {
    const opened = yield* herdrAppDo("space.new", {
      name: label,
      folder: directory,
      machine: "",
      focus,
      tab: command !== undefined ? tabLabel : undefined,
      argv,
    });

    workspaceId = opened.space;
    tabId = opened.tab;
    terminalAddress = opened.terminal;
    created.workspace = true;
    created.tab = true;
    created.pane = true;

    // Position the new space beside its configured predecessor or group.
    if (workspaceId) {
      const afterPrefix =
        options.afterPrefix ??
        /^\[[^\]]+\]/.exec(label)?.[0] ??
        localSpaces
          .map((space) => space.name)
          .filter(
            (name) =>
              name &&
              label.length > name.length &&
              label.startsWith(name) &&
              /[\s_-]/.test(label.charAt(name.length)),
          )
          .toSorted((left, right) => left.length - right.length)[0];

      const herdrAfter = new Map(
        pickerEntries.flatMap((entry) =>
          entry.herdrAfter ? [[entry.name, entry.herdrAfter] as const] : [],
        ),
      );

      const predecessors = (start: string) => {
        const chain: string[] = [];

        for (
          let current = herdrAfter.get(start);
          current !== undefined &&
          current !== start &&
          !chain.includes(current);
          current = herdrAfter.get(current)
        )
          chain.push(current);

        return chain;
      };

      const anchor =
        predecessors(label)
          .map((name) => localSpaces.findIndex((space) => space.name === name))
          .find((index) => index >= 0) ?? -1;

      const follower = localSpaces.findIndex((space) =>
        predecessors(space.name).includes(label),
      );

      const groupEnd = afterPrefix
        ? localSpaces.findLastIndex((space) =>
            space.name.startsWith(afterPrefix),
          )
        : -1;

      const insertIndex =
        anchor >= 0
          ? anchor + 1
          : follower >= 0
            ? follower
            : groupEnd >= 0
              ? groupEnd + 1
              : -1;

      if (insertIndex >= 0 && insertIndex < localSpaces.length) {
        yield* herdrAppDo("space.move", {
          id: workspaceId,
          index: insertIndex + 1,
        }).pipe(Effect.ignore);
      }
    }
  } else if (command !== undefined) {
    if (layout === "vertical" || layout === "horizontal") {
      const activeTab =
        existing?.tabs.find((tab) => tab.active) ?? existing?.tabs[0];

      const targetPane = activeTab?.terminals[0]?.pane;

      if (targetPane) {
        const opened = yield* herdrAppDo("pane.split", {
          direction: layout === "horizontal" ? "down" : "right",
          pane: targetPane,
          argv,
        });

        tabId = activeTab?.id;
        terminalAddress = opened.terminal;
        created.pane = true;
      }
    }

    if (!terminalAddress) {
      const opened = yield* herdrAppDo("tab.new", {
        space: workspaceId,
        name: tabLabel,
        folder: directory,
        focus,
        argv,
      });

      tabId = opened.tab;
      terminalAddress = opened.terminal;
      created.tab = true;
      created.pane = true;
    }
  } else if (focus) {
    yield* herdrAppDo("space.select", { id: workspaceId });
  }

  if (!workspaceId)
    return fail(`herdr-app did not return a space ID for ${label}`);

  let detail: HcTerminalDetail | undefined;

  if (agentKind && terminalAddress) {
    detail = yield* waitForAgentDetail(
      terminalAddress,
      agentKind,
      expectedExecutable,
    );

    if (prompt !== undefined) yield* hcSend(terminalAddress, prompt);
  }

  if (focus && terminalAddress) {
    yield* herdrAppDo("agent.focus", { terminal: terminalAddress }).pipe(
      Effect.ignore,
    );
  }

  return {
    workspaceId,
    tabId: tabId ?? existing?.tabs.find((tab) => tab.active)?.id ?? null,
    paneId: terminalAddress ?? null,
    directory,
    created,
    agent: detail
      ? {
          kind: detail.status?.app ?? agentKind ?? null,
          name: detail.name ?? options.agentName ?? null,
          status: detail.status?.state ?? detail.state,
          session: openCodeSessionFromRecords(detail.records) ?? null,
        }
      : null,
    promptSent: prompt !== undefined && detail !== undefined,
    model: selected?.model ?? null,
    sessionId: sessionId ?? null,
  };
});

/** Open or focus a repository space in the Herdr app. */
export const herdrRepoOpen = (options: HerdrRepoOpenOptions) =>
  openHerdrRepo(options).pipe(
    Effect.tap((result) =>
      Effect.sync(() => {
        if (options.json) process.stdout.write(`${JSON.stringify(result)}\n`);
      }),
    ),
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause);

      const failure =
        error instanceof HerdrRepoOpenError
          ? error
          : new HerdrRepoOpenError({
              message:
                error instanceof CommandError
                  ? error.stderr || `Herdr command failed: ${error.command}`
                  : error instanceof HerdrModelError || error instanceof HcError
                    ? error.message
                    : formatCause(error),
              exitCode: error instanceof HerdrModelError ? 2 : 1,
            });

      return Effect.sync(() => {
        process.stderr.write(`${failure.message}\n`);
        process.exitCode = failure.exitCode;
      });
    }),
    Effect.asVoid,
  );

/** Switch the model of a named or terminal-targeted `herdr-core` OpenCode 2 agent. */
export const herdrModel = (options: {
  readonly target: string;
  readonly model: string;
  readonly variant?: string;
  readonly json: boolean;
}) =>
  Effect.gen(function* () {
    const detail = yield* hcGet(options.target);
    const directory = detail.foreground?.cwd ?? detail.cwd;

    if (!directory)
      return fail(
        "herdr-core has not reported a working directory for this terminal",
      );

    const result = yield* switchHerdrModel(
      detail,
      directory,
      options.model,
      options.variant,
    );

    process.stdout.write(
      options.json
        ? `${JSON.stringify(result)}\n`
        : `Switched ${options.target} to ${result.model}\n`,
    );
  }).pipe(
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause);

      return Effect.sync(() => {
        process.stderr.write(
          `${error instanceof Error ? error.message : formatCause(error)}\n`,
        );
        process.exitCode = error instanceof HerdrModelError ? 2 : 1;
      });
    }),
    Effect.asVoid,
  );

import { Effect, FileSystem, Option, Schema } from "effect";
import { hostname } from "os";
import { dirname, join } from "path";
import { pushBranch } from "../git/committer.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { OutputLog } from "../services/OutputLog.js";
import {
  APP_WRITTEN_VOLATILE_FILE,
  describeSettingsChange,
  diffSettings,
  normaliseSettings,
  parseVolatileList,
} from "./appWrittenSettings.js";
import { readTextOrNull } from "./fsProbe.js";
import {
  gitExitCode,
  gitOutput,
  gitRemoteOutput,
  markedAppWrittenFiles,
} from "./git.js";
import { currentOmarchyHost } from "./omarchyHost.js";
import { DOT_BIN, STATE_DIR } from "./paths.js";
import { formatCause } from "./schema.js";

/**
 * Where a push that didn't finish is remembered, per repository: what it
 * carried, so the Inbox line can still be written once it lands, and the
 * conflict already asked about, so each one is asked about once.
 */
const PENDING_FILE = join(STATE_DIR, "dot", "app-written-pending.json");

/** A push left waiting, as stored in {@link PENDING_FILE}. */
interface PendingPush {
  /** One `<file>: <what changed>` entry per committed change. */
  readonly lines: readonly string[];
  /** `<local head>@<upstream head>` of the conflict asked about, if any. */
  readonly asked: string | null;
}

/** The machine's name as the Inbox line says it, such as `Station` or `Desktop`. */
function machineName(): string {
  const raw =
    currentOmarchyHost() ?? hostname().split(".")[0] ?? "this machine";

  const name = raw.replace(/^arch-/, "");

  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Write one message in this machine's standing Inbox thread; skipped quietly without Plannotator. */
const tellInbox = (repoPath: string, body: string) =>
  Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    yield* executor.run("plannotator", [
      "inbox",
      "call",
      "send_message",
      JSON.stringify({
        body,
        thread: `Settings pushed from ${machineName()}`,
        project_path: repoPath,
      }),
    ]);
  }).pipe(Effect.ignore);

/** Every repository's waiting push, as stored in {@link PENDING_FILE}. */
const PendingStore = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      lines: Schema.Array(Schema.String),
      asked: Schema.NullOr(Schema.String),
    }),
  ),
);

const decodePending = Schema.decodeUnknownOption(PendingStore);

const readPendingStore = Effect.fn("AppWritten.readPendingStore")(function* () {
  const text = yield* readTextOrNull(PENDING_FILE);

  return text === null
    ? {}
    : Option.getOrElse(
        decodePending(text),
        (): Record<string, PendingPush> => ({}),
      );
});

const writePending = Effect.fn("AppWritten.writePending")(function* (
  repoPath: string,
  pending: PendingPush | null,
) {
  const fs = yield* FileSystem.FileSystem;
  const { [repoPath]: _dropped, ...rest } = yield* readPendingStore();

  yield* fs.makeDirectory(dirname(PENDING_FILE), { recursive: true });
  yield* fs.writeFileString(
    PENDING_FILE,
    `${JSON.stringify(pending === null ? rest : { ...rest, [repoPath]: pending })}\n`,
  );
});

/** The commit subject for one file's change, kept to one short line. */
function commitSubject(file: string, summary: string): string {
  const name = file.includes("/") ? (file.split("/")[0] ?? file) : file;
  const subject = `Save ${machineName()}'s ${name} changes: ${summary}`;

  return subject.length > 100 ? `${subject.slice(0, 97)}...` : subject;
}

/** The one question a conflicting push may ask: both sides are kept until it's answered. */
function conflictQuestion(lines: readonly string[]): string {
  const machine = machineName();

  return [
    ":::question",
    `${machine}'s saved settings clash with a newer push from another machine. Which should win?`,
    "",
    `${machine}'s change is kept as an unpushed commit there and the other machine's is on the remote, so nothing is lost until one is dropped. ${machine}'s change: ${lines.join("; ")}.`,
    "",
    "Stakes: the side that loses is gone unless merged by hand.",
    "",
    `- [ ] Merge both by hand — each side's settings are kept`,
    `- [ ] ${machine}'s version wins — the other machine's change to the file is replaced`,
    `- [ ] The other machine's version wins — ${machine}'s change is dropped`,
    "",
    "Recommended: Merge both by hand",
    "Why: it is the only choice that loses nothing.",
    ":::",
  ].join("\n");
}

/**
 * Commit and push real settings changes in the app-written files a repository
 * lists in {@link APP_WRITTEN_VOLATILE_FILE}. A file counts as changed when its
 * working copy differs from HEAD after sorting keys and removing its volatile
 * fields (see {@link normaliseSettings}); a file that only differs in volatile
 * fields is never committed. The whole file is committed through
 * `dot git commit` with only its path, then the branch is fetched, rebased and
 * pushed. One line per push goes to this machine's standing Inbox thread. A
 * rebase conflict is the one case that asks, once per conflict, and keeps the
 * local commit. Failures are logged and left for the next run, never raised,
 * so a pull that calls this carries on.
 */
export const pushAppWrittenChanges = Effect.fn("AppWritten.push")(
  function* (repoPath: string) {
    const log = yield* OutputLog;
    const executor = yield* CommandExecutor;
    const opts = { cwd: repoPath };

    const listText = yield* readTextOrNull(
      join(repoPath, APP_WRITTEN_VOLATILE_FILE),
    );

    if (listText === null) return;

    const list = parseVolatileList(listText);

    if (list === null) {
      yield* log.warn(
        `${APP_WRITTEN_VOLATILE_FILE} isn't valid; not pushing settings`,
      );

      return;
    }

    const lines: string[] = [];

    for (const file of yield* markedAppWrittenFiles(
      repoPath,
      Object.keys(list),
    )) {
      if (
        (yield* gitExitCode(["diff", "--quiet", "HEAD", "--", file], opts)) ===
        0
      )
        continue;

      const working = yield* readTextOrNull(join(repoPath, file));

      const committed = yield* gitOutput(["show", `HEAD:${file}`], opts).pipe(
        Effect.orElseSucceed((): string | null => null),
      );

      if (working === null || committed === null) continue;

      const volatile = list[file] ?? [];
      const after = normaliseSettings(working, volatile);
      const before = normaliseSettings(committed, volatile);

      if (after === null || before === null) {
        yield* log.warn(
          `${file}: not JSON, so its changes can't be told apart; not pushing`,
        );

        continue;
      }

      if (after === before) continue;

      const summary = describeSettingsChange(diffSettings(before, after));

      const saved = yield* executor
        .run(
          DOT_BIN,
          [
            "git",
            "commit",
            "--message",
            commitSubject(file, summary),
            "--path",
            file,
          ],
          opts,
        )
        .pipe(
          Effect.as(true),
          Effect.catch((error) =>
            log
              .warn(
                `${file}: couldn't commit this machine's change: ${error.stderr || error.stdout || "unknown"}`,
              )
              .pipe(Effect.as(false)),
          ),
        );

      if (saved) lines.push(`${file}: ${summary}`);
    }

    const pending = (yield* readPendingStore())[repoPath] ?? null;

    if (lines.length === 0 && pending === null) return;

    const carried = [...(pending?.lines ?? []), ...lines];

    const fetched = yield* gitRemoteOutput(["fetch", "--quiet"], opts).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        log
          .warn(`Settings not pushed yet: ${error.message}`)
          .pipe(Effect.as(false)),
      ),
    );

    const pushed = fetched
      ? yield* pushBranch({ cwd: repoPath, io: "capture" })
      : null;

    if (pushed?.ok) {
      yield* writePending(repoPath, null);
      yield* log.success(
        `Pushed this machine's settings: ${carried.join("; ")}`,
      );
      yield* tellInbox(repoPath, `${machineName()}: ${carried.join("; ")}`);

      return;
    }

    if (pushed === null) {
      yield* writePending(repoPath, {
        lines: carried,
        asked: pending?.asked ?? null,
      });

      return;
    }

    yield* log.warn(pushed.error ?? "Settings push failed");

    const head = yield* gitOutput(["rev-parse", "HEAD"], opts).pipe(
      Effect.orElseSucceed(() => ""),
    );

    const upstream = yield* gitOutput(["rev-parse", "@{u}"], opts).pipe(
      Effect.orElseSucceed(() => ""),
    );

    const conflict = `${head.trim()}@${upstream.trim()}`;

    const ask = pushed.rebaseFailed === true && conflict !== pending?.asked;

    yield* writePending(repoPath, {
      lines: carried,
      asked: ask ? conflict : (pending?.asked ?? null),
    });

    if (ask) yield* tellInbox(repoPath, conflictQuestion(carried));
  },
  Effect.catch((error) =>
    Effect.gen(function* () {
      const log = yield* OutputLog;

      yield* log.warn(`Settings push skipped: ${formatCause(error)}`);
    }),
  ),
);

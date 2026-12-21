import { Effect, FileSystem, Option, Schema } from "effect";
import { hostname } from "os";
import { dirname, join } from "path";
import { pushBranch } from "../git/committer.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { normalizeGitHubSlug } from "../services/GitConfig.js";
import { OutputLog } from "../services/OutputLog.js";
import {
  APP_WRITTEN_VOLATILE_FILE,
  countSettingsChange,
  describeSettingsChange,
  diffSettings,
  normaliseSettings,
  parseVolatileList,
  type SettingsChange,
} from "./appWrittenSettings.js";
import { settleRebaseConflicts } from "./appWrittenResolve.js";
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

interface PendingLine {
  /** `<file>: <what changed>`, as the Inbox line says it. */
  readonly text: string;
  /** The file it changed, to tell whether the change reached upstream. */
  readonly file: string;
}

/** A push left waiting, as stored in {@link PENDING_FILE}. */
interface PendingPush {
  /** One entry per committed real change. */
  readonly lines: readonly PendingLine[];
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

/**
 * Write one message in this machine's standing Inbox thread; skipped quietly
 * without Plannotator, or when DOT_APP_WRITTEN_INBOX is 0 (for tests and reviews).
 */
const tellInbox = (repoPath: string, body: string) =>
  Effect.gen(function* () {
    if (process.env.DOT_APP_WRITTEN_INBOX === "0") return;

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
      lines: Schema.Array(
        Schema.Struct({ text: Schema.String, file: Schema.String }),
      ),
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

/** The name of the app a file belongs to: its top-level directory, without a machine suffix such as `--desktop`. */
const appName = (file: string) =>
  (file.includes("/") ? (file.split("/")[0] ?? file) : file).replace(
    /--.*$/,
    "",
  );

/** Where a subject should stay under, as dot git commit warns above it. */
const SUBJECT_AIM = 60;

/**
 * The commit subject for one file's change: its summary when that fits, else
 * how many settings changed, and never ending in a full stop (the gateway
 * refuses one). The full list goes in the Inbox line.
 */
function commitSubject(file: string, change: SettingsChange): string {
  const head = `Save ${machineName()}'s ${appName(file)}: `;
  const summary = describeSettingsChange(change).replace(/[.\s]+$/, "");
  const count = countSettingsChange(change);

  return head.length + summary.length <= SUBJECT_AIM
    ? `${head}${summary}`
    : `${head}${count} ${count === 1 ? "setting" : "settings"} changed`;
}

/**
 * The commit subject for a file that only changed in its volatile fields.
 * GitHub skips CI for a whole push when the newest commit says `[skip ci]`.
 */
const churnSubject = (file: string) =>
  `Save ${machineName()}'s ${appName(file)} sync state [skip ci]`;

/** The one question a conflicting push may ask: both sides are kept until it's answered. */
function conflictQuestion(lines: readonly PendingLine[]): string {
  const machine = machineName();
  const text = lines.map((line) => line.text).join("; ");

  return [
    ":::question",
    `${machine}'s saved settings clash with a newer push from another machine. Which should win?`,
    "",
    `${machine}'s change is kept as an unpushed commit there and the other machine's is on the remote, so nothing is lost until one is dropped. ${machine}'s change: ${text}.`,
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

/** Two real changes to the same settings, as {@link holdDecision} puts them. */
interface SettingsClash {
  readonly head: string;
  readonly upstream: string;
  /** This machine's changes, one per committed real change. */
  readonly ours: readonly PendingLine[];
  /** What upstream changed in the same files since the two sides parted. */
  readonly theirs: readonly string[];
}

/**
 * What upstream changed in each of `files` since this machine's commits left
 * it, by settings (see {@link diffSettings}), as `<file>: <what changed>`.
 */
const upstreamChanges = Effect.fn("AppWritten.upstreamChanges")(function* (
  repoPath: string,
  files: readonly string[],
  list: Readonly<Record<string, readonly string[]>>,
) {
  const opts = { cwd: repoPath };

  const base = yield* gitOutput(["merge-base", "HEAD", "@{u}"], opts).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );

  if (base === "") return [];

  const changes: string[] = [];

  for (const file of files) {
    const volatile = list[file] ?? [];

    const settings = (revision: string) =>
      gitOutput(["show", `${revision}:${file}`], opts).pipe(
        Effect.map((text) => normaliseSettings(text, volatile, file)),
        Effect.orElseSucceed((): string | null => null),
      );

    const [before, after] = [yield* settings(base), yield* settings("@{u}")];

    if (before !== null && after !== null && before !== after)
      changes.push(
        `${file}: ${describeSettingsChange(diffSettings(before, after))}`,
      );
  }

  return changes;
});

/** What `upkeep held hold` prints for the item it holds. */
const decodeHeld = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ id: Schema.NonEmptyString })),
);

/** What a held item is about, as `upkeep held hold` takes it. */
interface HeldAbout {
  repo?: string;
  /** A newer open item about the same subject replaces an older one. */
  readonly subject: string;
}

/**
 * Hold a settings clash for the user in Upkeep's Decisions, for the machines
 * coordinator to carry out once answered. The key names the clash, so a retry
 * gets the item already held; the subject names the machine, so a newer clash
 * there replaces an older one still open. False when the upkeep CLI is missing
 * or the server refuses it, so the caller asks in the Inbox instead.
 */
const holdDecision = Effect.fn("AppWritten.holdDecision")(
  function* (repoPath: string, clash: SettingsClash) {
    const executor = yield* CommandExecutor;
    const machine = machineName();
    const id = machine.toLowerCase();
    const files = [...new Set(clash.ours.map((line) => line.file))];

    const repo = normalizeGitHubSlug(
      yield* gitOutput(["config", "--get", "remote.origin.url"], {
        cwd: repoPath,
      }).pipe(Effect.orElseSucceed(() => "")),
    );

    const theirs = clash.theirs.join("; ") || "the same settings, changed";

    const summary = [
      `${machine}'s saved settings in ${files.join(", ")} clash with a newer push from another machine.`,
      `${machine}'s change: ${clash.ours.map((line) => line.text).join("; ")}.`,
      `The other machine's change: ${theirs}.`,
      `${machine}'s commit is kept unpushed there (local head ${clash.head}) and the other machine's is upstream (${clash.upstream}), so nothing is lost until one side is dropped.`,
    ].join("\n\n");

    const about: HeldAbout = { subject: `app-written:${id}` };

    if (repo !== null) about.repo = repo;

    const output = yield* executor.run("upkeep", [
      "held",
      "hold",
      "--json",
      JSON.stringify({
        key: `app-written:${id}:${clash.head}@${clash.upstream}`,
        kind: "decision",
        coordinator: "machines",
        title: `${machine}'s settings clash in ${repo?.split("/")[1] ?? "dotfiles-private"}`,
        summary,
        recommendation: "merge-by-hand",
        choices: [
          {
            id: "merge-by-hand",
            label: "Merge both by hand",
            detail: "Each side's settings are kept.",
          },
          {
            id: "local-wins",
            label: `${machine}'s version wins`,
            detail: "The other machine's change to the file is replaced.",
          },
          {
            id: "remote-wins",
            label: "The other machine's version wins",
            detail: `${machine}'s change is dropped.`,
          },
        ],
        about,
      }),
    ]);

    return Option.isSome(decodeHeld(output));
  },
  Effect.orElseSucceed(() => false),
);

/**
 * Commit and push the changes in the app-written files a repository lists in
 * {@link APP_WRITTEN_VOLATILE_FILE}. A file's change is real when its working
 * copy differs from HEAD after sorting keys and removing its volatile fields
 * (see {@link normaliseSettings}); one that only differs in volatile fields is
 * churn. Both are committed whole through `dot git commit` with only the
 * file's path, so the repository stops showing as changed: churn with a
 * `[skip ci]` subject and committed first, so a real change is the head of a
 * push that has one. The branch is then fetched, rebased and pushed. One line
 * per push with a real change goes to this machine's standing Inbox thread,
 * none for churn. A rejected push replays the commits onto upstream, taking
 * upstream's values for volatile fields (see {@link settleRebaseConflicts});
 * only two real changes to the same setting ask, once per conflict, and keep
 * the local commit: as a decision held in Upkeep's Decisions (see
 * {@link holdDecision}), else an Inbox question. A push that carries no real
 * change never asks. Failures
 * are logged and left for the next run, never raised, so a pull that calls
 * this carries on. Gives back the upstream head it fetched
 * before pushing, or an empty string when it didn't get as far as a fetch, so a
 * caller can tell whether the push took in commits made elsewhere.
 */
export const pushAppWrittenChanges = Effect.fn("AppWritten.push")(
  function* (repoPath: string) {
    const log = yield* OutputLog;
    const executor = yield* CommandExecutor;
    const opts = { cwd: repoPath };

    const listText = yield* readTextOrNull(
      join(repoPath, APP_WRITTEN_VOLATILE_FILE),
    );

    if (listText === null) return "";

    const list = parseVolatileList(listText);

    if (list === null) {
      yield* log.warn(
        `${APP_WRITTEN_VOLATILE_FILE} isn't valid; not pushing settings`,
      );

      return "";
    }

    const lines: PendingLine[] = [];

    const changes: {
      readonly file: string;
      readonly subject: string;
      readonly summary: string | null;
    }[] = [];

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
      const after = normaliseSettings(working, volatile, file);
      const before = normaliseSettings(committed, volatile, file);

      if (after === null || before === null) {
        yield* log.warn(
          `${file}: not valid, so its changes can't be told apart; not pushing`,
        );

        continue;
      }

      if (after === before) {
        changes.push({ file, subject: churnSubject(file), summary: null });

        continue;
      }

      const change = diffSettings(before, after);
      const summary = describeSettingsChange(change);

      changes.push({ file, subject: commitSubject(file, change), summary });
    }

    // Churn goes first: a push whose last commit says [skip ci] skips CI for
    // the whole push, so a real change has to be the head of one that mixes both
    changes.sort(
      (first, second) =>
        Number(first.summary !== null) - Number(second.summary !== null),
    );

    let committedAny = false;

    for (const { file, subject, summary } of changes) {
      const saved = yield* executor
        .run(
          DOT_BIN,
          ["git", "commit", "--message", subject, "--path", file],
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

      if (!saved) continue;

      committedAny = true;

      if (summary !== null) lines.push({ text: `${file}: ${summary}`, file });
    }

    const pending = (yield* readPendingStore())[repoPath] ?? null;

    if (!committedAny && pending === null) return "";

    const carried = [...(pending?.lines ?? []), ...lines];

    const fetched = yield* gitRemoteOutput(["fetch", "--quiet"], opts).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        log
          .warn(`Settings not pushed yet: ${error.message}`)
          .pipe(Effect.as(false)),
      ),
    );

    const upstreamBefore = fetched
      ? yield* gitOutput(["rev-parse", "@{u}"], opts).pipe(
          Effect.map((output) => output.trim()),
          Effect.orElseSucceed(() => ""),
        )
      : "";

    let pushed = fetched
      ? yield* pushBranch({ cwd: repoPath, io: "capture" })
      : null;

    // A pull that stopped on a conflict is settled by settings; only that can
    // tell two real changes clashing from a rebase that couldn't run
    const settlement =
      pushed?.rebaseFailed === true
        ? yield* settleRebaseConflicts(repoPath, list)
        : null;

    if (settlement === "settled")
      pushed = yield* pushBranch({ cwd: repoPath, io: "capture" });

    if (pushed?.ok) {
      yield* writePending(repoPath, null);

      if (carried.length === 0) {
        yield* log.success(
          "Pushed this machine's timestamp and counter changes",
        );

        return upstreamBefore;
      }

      // A conflict someone settled by dropping this machine's commit leaves a
      // pending line for a change that never went upstream, so only report the
      // files whose settings now differ from what upstream had before the push
      const reached: PendingLine[] = [];

      for (const line of carried) {
        const volatile = list[line.file] ?? [];

        const settings = (revision: string) =>
          gitOutput(["show", `${revision}:${line.file}`], opts).pipe(
            Effect.map((text) => normaliseSettings(text, volatile, line.file)),
            Effect.orElseSucceed((): string | null => null),
          );

        const [now, was] = [
          yield* settings("HEAD"),
          upstreamBefore === "" ? null : yield* settings(upstreamBefore),
        ];

        if (now === null || was === null || now !== was) reached.push(line);
      }

      if (reached.length === 0) {
        yield* log.info(
          "This machine's settings change was dropped, not pushed",
        );

        return upstreamBefore;
      }

      const text = reached.map((line) => line.text).join("; ");

      yield* log.success(`Pushed this machine's settings: ${text}`);
      yield* tellInbox(repoPath, `${machineName()}: ${text}`);

      return upstreamBefore;
    }

    // Not pushed, and nothing to ask: no clash (a dropped connection, a lock,
    // upstream moving again), or one with no real change of this machine's in
    // it, which a churn commit never makes; the next run tries again
    if (settlement !== "clash" || carried.length === 0) {
      if (pushed !== null)
        yield* log.warn(
          settlement === "failed" || settlement === "clash"
            ? "Settings not pushed yet: couldn't rebase onto the upstream; trying again next time"
            : (pushed.error ?? "Settings push failed"),
        );

      yield* writePending(repoPath, {
        lines: carried,
        asked: pending?.asked ?? null,
      });

      return upstreamBefore;
    }

    yield* log.warn(pushed?.error ?? "Settings push failed");

    const head = yield* gitOutput(["rev-parse", "HEAD"], opts).pipe(
      Effect.orElseSucceed(() => ""),
    );

    const upstream = yield* gitOutput(["rev-parse", "@{u}"], opts).pipe(
      Effect.orElseSucceed(() => ""),
    );

    const conflict = `${head.trim()}@${upstream.trim()}`;

    const ask = conflict !== pending?.asked;

    yield* writePending(repoPath, {
      lines: carried,
      asked: ask ? conflict : (pending?.asked ?? null),
    });

    if (!ask) return upstreamBefore;

    const held = yield* holdDecision(repoPath, {
      head: head.trim(),
      upstream: upstream.trim(),
      ours: carried,
      theirs: yield* upstreamChanges(
        repoPath,
        [...new Set(carried.map((line) => line.file))],
        list,
      ),
    });

    if (held) yield* log.info("Held the settings clash in Upkeep's Decisions");
    else yield* tellInbox(repoPath, conflictQuestion(carried));

    return upstreamBefore;
  },
  Effect.catch((error) =>
    Effect.gen(function* () {
      const log = yield* OutputLog;

      yield* log.warn(`Settings push skipped: ${formatCause(error)}`);

      return "";
    }),
  ),
);

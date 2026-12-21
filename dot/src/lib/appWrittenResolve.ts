import { Effect, FileSystem } from "effect";
import { join } from "path";
import {
  APP_WRITTEN_VOLATILE_FILE,
  mergeSettings,
  parseVolatileList,
} from "./appWrittenSettings.js";
import { gitExitCode, gitOutput, rebaseInProgress } from "./git.js";

/** Volatile fields per app-written file, as {@link parseVolatileList} reads them. */
export type VolatileList = Readonly<Record<string, readonly string[]>>;

const lines = (output: string) => output.split("\n").filter(Boolean);

/** The repository's volatile list, or null when it has none or it isn't valid. */
export const readVolatileList = Effect.fn("AppWritten.readVolatileList")(
  function* (repoPath: string) {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs
      .readFileString(join(repoPath, APP_WRITTEN_VOLATILE_FILE))
      .pipe(
        Effect.map(parseVolatileList),
        Effect.orElseSucceed((): VolatileList | null => null),
      );
  },
);

/** Files git left unmerged, relative to the repository's top. */
const unmergedFiles = (cwd: string) =>
  gitOutput(["diff", "--name-only", "--diff-filter=U"], { cwd }).pipe(
    Effect.map(lines),
    Effect.orElseSucceed((): string[] => []),
  );

/**
 * Settle one conflicted app-written file from the three copies git keeps in the
 * index (see {@link mergeSettings}: stage 2 is upstream's, stage 3 this
 * machine's) and stage the result. False when the settings themselves clash.
 */
const settleFile = Effect.fn("AppWritten.settleFile")(function* (
  repoPath: string,
  file: string,
  volatile: readonly string[],
) {
  const [base, ours, theirs] = yield* Effect.forEach([1, 2, 3], (stage) =>
    gitOutput(["show", `:${stage}:${file}`], { cwd: repoPath }).pipe(
      Effect.orElseSucceed((): string | null => null),
    ),
  );

  if (base === null || ours === null || theirs === null) return false;

  const merged = mergeSettings({ base, ours, theirs, volatile, file });

  if (merged === null) return false;

  const fs = yield* FileSystem.FileSystem;

  const written = yield* fs.writeFileString(join(repoPath, file), merged).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

  return (
    written &&
    (yield* gitExitCode(["add", "--", file], { cwd: repoPath })) === 0
  );
});

/** Commits to replay at most while settling a conflict, so a loop can't run on. */
const MAX_REPLAYED_COMMITS = 50;

/**
 * Replay this machine's unpushed commits onto the upstream when a push was
 * rejected because the upstream moved, settling conflicts in app-written files
 * by their settings alone (see {@link mergeSettings}): volatile fields take
 * upstream's values and this machine's real changes are kept. A commit that
 * ends up empty is dropped. When an app rewrote a file while the rebase ran,
 * its autostash is settled the same way (see {@link settleAutostashConflicts}).
 * Gives `settled` once the branch is on top of upstream, so the caller pushes
 * again; `clash`, with the rebase aborted and the commits as they were, when
 * two real changes to an app-written file clash, so the caller can ask; and
 * `failed` when the rebase couldn't run, stopped for anything but a conflict
 * (a lock or a hook, say) or stopped on a file that isn't app-written, so the
 * caller leaves it and tries again later. Either
 * way the working tree is left as it was, with no autostash kept (see
 * {@link restoreLeftAutostash}).
 */
export const settleRebaseConflicts = Effect.fn("AppWritten.settleRebase")(
  function* (repoPath: string, list: VolatileList) {
    const stashBefore = yield* stashHead(repoPath);
    const settlement = yield* replayOntoUpstream(repoPath, list);

    // A rebase that didn't finish may have kept its autostash
    if (settlement !== "settled")
      yield* restoreLeftAutostash(repoPath, stashBefore);

    return settlement;
  },
);

/**
 * Rerere stays off while replaying: a resolution recorded for an earlier,
 * different conflict in the same lines would otherwise stage an old copy.
 */
const NO_RERERE = ["-c", "rerere.enabled=false"];

const replayOntoUpstream = Effect.fn("AppWritten.replayOntoUpstream")(
  function* (repoPath: string, list: VolatileList) {
    const opts = { cwd: repoPath };

    let code = yield* gitExitCode(
      [...NO_RERERE, "rebase", "--autostash", "--empty=drop", "@{u}"],
      opts,
    );

    // A non-zero exit with no rebase left running has finished or never
    // started; only a stopped rebase has conflicts to settle
    for (
      let replayed = 0;
      code !== 0 && (yield* rebaseInProgress(repoPath));
      replayed += 1
    ) {
      const unmerged = yield* unmergedFiles(repoPath);

      // Stopped with nothing unmerged (a hook or a lock), on and on, or on a
      // file that isn't app-written, which is the user's to settle
      if (
        unmerged.length === 0 ||
        replayed >= MAX_REPLAYED_COMMITS ||
        unmerged.some((file) => list[file] === undefined)
      ) {
        yield* gitExitCode(["rebase", "--abort"], opts);

        return "failed" as const;
      }

      let settled = true;

      for (const file of unmerged) {
        const volatile = list[file];

        settled =
          settled &&
          volatile !== undefined &&
          (yield* settleFile(repoPath, file, volatile));
      }

      if (!settled) {
        yield* gitExitCode(["rebase", "--abort"], opts);

        return "clash" as const;
      }

      code = yield* gitExitCode(
        [...NO_RERERE, "-c", "core.editor=true", "rebase", "--continue"],
        opts,
      );
    }

    if (
      (yield* gitExitCode(
        ["merge-base", "--is-ancestor", "@{u}", "HEAD"],
        opts,
      )) !== 0
    )
      return "failed" as const;

    // The rebase finished, but an autostash that didn't re-apply leaves the
    // file with conflict markers in it
    yield* settleAutostashConflicts(repoPath);

    return "settled" as const;
  },
);

/**
 * Tidy up after a pull whose autostash didn't re-apply cleanly: git leaves the
 * file with conflict markers and the index unmerged, which breaks the app that
 * reads it. A conflict in an app-written file is settled by its settings (see
 * {@link mergeSettings}), so volatile fields take upstream's values and a real
 * local change survives, and the stash is dropped once everything it held is
 * back. Two real changes that clash put the file back to upstream's copy and
 * keep the stash, so nothing of this machine's is lost.
 */
export const settleAutostashConflicts = Effect.fn("AppWritten.settleAutostash")(
  function* (cwd: string | undefined) {
    const top = yield* topLevel(cwd);

    if (top === "") return;

    const unmerged = yield* unmergedFiles(top);

    if (unmerged.length === 0) return;

    const list = yield* readVolatileList(top);

    if (list === null) return;

    let settled = true;

    for (const file of unmerged) {
      const volatile = list[file];

      if (volatile === undefined) {
        settled = false;

        continue;
      }

      if (yield* settleFile(top, file, volatile)) {
        yield* gitExitCode(["reset", "--quiet", "--", file], { cwd: top });
      } else {
        yield* gitExitCode(["checkout", "HEAD", "--", file], { cwd: top });
        settled = false;
      }
    }

    if (!settled) return;

    if (yield* newestStashIsAutostash(top))
      yield* gitExitCode(["stash", "drop", "--quiet"], { cwd: top });
  },
);

/** One git value, trimmed, or an empty string when git fails. */
const gitValue = (args: readonly string[], cwd: string | undefined) =>
  gitOutput(args, { cwd }).pipe(
    Effect.map((output) => output.trim()),
    Effect.orElseSucceed(() => ""),
  );

const topLevel = (cwd: string | undefined) =>
  gitValue(["rev-parse", "--show-toplevel"], cwd);

/** The newest stash commit, or an empty string when there's none. */
export const stashHead = (cwd: string | undefined) =>
  gitValue(["rev-parse", "--quiet", "--verify", "refs/stash"], cwd);

const newestStashIsAutostash = (top: string) =>
  gitValue(["stash", "list", "--format=%s", "-1"], top).pipe(
    Effect.map((subject) => /^(On .+: )?autostash$/.test(subject)),
  );

/**
 * Put back an autostash that a pull or rebase kept when it failed before it
 * started: git stashes the working tree, can't check out (an app wrote a
 * stashed file again in between, say), then can't re-apply the stash over that
 * newer write, so it keeps it. Only a new autostash (not `before`) made on the
 * current HEAD is touched. It pops when nothing in the way; otherwise each
 * file both sides changed must be app-written, and is merged by its settings
 * with the newer write as the side whose volatile fields win (see
 * {@link mergeSettings}). Anything else, or two real changes that clash, keeps
 * the stash and the working tree as they are, so nothing is lost.
 */
export const restoreLeftAutostash = Effect.fn(
  "AppWritten.restoreLeftAutostash",
)(function* (cwd: string | undefined, before: string) {
  const top = yield* topLevel(cwd);

  if (top === "" || (yield* rebaseInProgress(top))) return;

  const stash = yield* stashHead(top);

  if (
    stash === "" ||
    stash === before ||
    !(yield* newestStashIsAutostash(top)) ||
    (yield* gitValue(["rev-parse", "HEAD"], top)) !==
      (yield* gitValue(["rev-parse", `${stash}^1`], top))
  )
    return;

  const opts = { cwd: top };
  const pop = gitExitCode(["stash", "pop", "--quiet"], opts);

  if ((yield* pop) === 0) return;

  const stashed = yield* gitOutput(
    ["diff", "--name-only", `${stash}^1`, stash],
    opts,
  ).pipe(
    Effect.map(lines),
    Effect.orElseSucceed((): string[] => []),
  );

  const changed = new Set(
    yield* gitOutput(["diff", "--name-only", "HEAD"], opts).pipe(
      Effect.map(lines),
      Effect.orElseSucceed((): string[] => []),
    ),
  );

  const both = stashed.filter((file) => changed.has(file));
  const list = yield* readVolatileList(top);

  if (both.length === 0 || list === null) return;

  const fs = yield* FileSystem.FileSystem;
  const merged: { readonly file: string; readonly text: string }[] = [];

  for (const file of both) {
    const volatile = list[file];

    const [base, stashedCopy, working] = [
      yield* gitOutput(["show", `${stash}^1:${file}`], opts).pipe(
        Effect.orElseSucceed((): string | null => null),
      ),
      yield* gitOutput(["show", `${stash}:${file}`], opts).pipe(
        Effect.orElseSucceed((): string | null => null),
      ),
      yield* fs
        .readFileString(join(top, file))
        .pipe(Effect.orElseSucceed((): string | null => null)),
    ];

    if (
      volatile === undefined ||
      base === null ||
      stashedCopy === null ||
      working === null
    )
      return;

    const text = mergeSettings({
      base,
      ours: working,
      theirs: stashedCopy,
      volatile,
      file,
    });

    if (text === null) return;

    merged.push({ file, text });
  }

  // Clear the newer writes out of the stash's way, pop it, then put the
  // merged copies, which hold both, in their place
  yield* gitExitCode(
    ["checkout", "HEAD", "--", ...merged.map(({ file }) => file)],
    opts,
  );
  yield* pop;

  for (const { file, text } of merged)
    yield* fs.writeFileString(join(top, file), text).pipe(Effect.ignore);
});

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
 * anything else conflicts or two real changes clash, so the caller can ask;
 * and `failed` when the rebase couldn't run or stopped for anything but a
 * conflict (a lock or a hook, say), so the caller tries again later.
 */
export const settleRebaseConflicts = Effect.fn("AppWritten.settleRebase")(
  function* (repoPath: string, list: VolatileList) {
    const opts = { cwd: repoPath };

    let code = yield* gitExitCode(
      ["rebase", "--autostash", "--empty=drop", "@{u}"],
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

      // Stopped with nothing unmerged (a hook or a lock), or on and on
      if (unmerged.length === 0 || replayed >= MAX_REPLAYED_COMMITS) {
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
        ["-c", "core.editor=true", "rebase", "--continue"],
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
    const top = yield* gitOutput(["rev-parse", "--show-toplevel"], {
      cwd,
    }).pipe(
      Effect.map((output) => output.trim()),
      Effect.orElseSucceed(() => ""),
    );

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

    const newest = yield* gitOutput(["stash", "list", "--format=%s", "-1"], {
      cwd: top,
    }).pipe(Effect.orElseSucceed(() => ""));

    if (/^(On .+: )?autostash$/.test(newest.trim()))
      yield* gitExitCode(["stash", "drop", "--quiet"], { cwd: top });
  },
);

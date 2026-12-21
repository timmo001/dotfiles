import { Effect } from "effect";
import { gitOutput } from "../lib/git.js";

/**
 * Run `effect`, then put the index back as it was staged. A pull that
 * stashes and re-applies the working tree (`--autostash`) does so without
 * `--index`, which would unstage what the caller meant to commit next. The
 * staged tree is replayed on top of wherever HEAD ends up with a tree merge
 * from the old HEAD, so partial hunks come back exactly. The index is left
 * alone when the effect changed neither HEAD nor it. `restored` is false, with
 * the index as the effect left it, when the effect left unmerged entries
 * (`conflicted` names them: an autostash that conflicted on re-apply) or the
 * tree merge conflicted. `staged` is the tree that was staged and the HEAD it
 * was staged on, which git keeps until it next collects garbage. What a restore still loses is the index's stat cache;
 * intent-to-add, skip-worktree and assume-unchanged entries are put back.
 */
export function keepingIndex<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  cwd?: string,
) {
  const read = (args: readonly string[]) =>
    gitOutput(args, { cwd }).pipe(
      Effect.map((output) => output.trim()),
      Effect.orElseSucceed(() => ""),
    );

  const list = (args: readonly string[]) =>
    gitOutput(args, { cwd }).pipe(
      Effect.map((output) => [
        ...new Set(output.split("\0").filter((path) => path !== "")),
      ]),
      Effect.orElseSucceed((): string[] => []),
    );

  const flagged = Effect.gen(function* () {
    const entries = yield* list(["ls-files", "-v", "-z"]);

    const pathsWith = (tag: string) =>
      entries
        .filter((entry) => entry.startsWith(`${tag} `))
        .map((entry) => entry.slice(2));

    return {
      skipWorktree: pathsWith("S"),
      assumeUnchanged: pathsWith("h"),
      intentToAdd: yield* list([
        "diff",
        "--name-only",
        "--diff-filter=A",
        "-z",
      ]),
    };
  });

  const reflag = (flags: Effect.Success<typeof flagged>) =>
    Effect.gen(function* () {
      const apply = (args: readonly string[], paths: readonly string[]) =>
        Effect.forEach(paths, (path) =>
          gitOutput([...args, "--", path], { cwd }).pipe(Effect.ignore),
        );

      yield* apply(["update-index", "--skip-worktree"], flags.skipWorktree);
      yield* apply(
        ["update-index", "--assume-unchanged"],
        flags.assumeUnchanged,
      );
      yield* apply(["add", "--intent-to-add"], flags.intentToAdd);
    });

  return Effect.gen(function* () {
    const staged = yield* read(["write-tree"]);
    const base = yield* read(["rev-parse", "HEAD"]);
    const baseTree = yield* read(["rev-parse", "HEAD^{tree}"]);
    const restorable = staged !== "" && base !== "" && staged !== baseTree;
    const flags = restorable ? yield* flagged : null;
    const result = yield* effect;

    const conflicted = yield* list([
      "diff",
      "--name-only",
      "--diff-filter=U",
      "-z",
    ]);

    if (conflicted.length > 0)
      return {
        result,
        restored: false,
        conflicted,
        staged: { base, tree: staged },
      };

    if (!restorable)
      return {
        result,
        restored: true,
        conflicted,
        staged: { base, tree: staged },
      };

    const head = yield* read(["rev-parse", "HEAD"]);
    const tree = yield* read(["write-tree"]);

    if (head === base && tree === staged)
      return {
        result,
        restored: true,
        conflicted,
        staged: { base, tree: staged },
      };

    const merged = yield* read([
      "merge-tree",
      "--write-tree",
      `--merge-base=${base}`,
      "HEAD",
      staged,
    ]);

    const mergedTree = merged.split("\n")[0] ?? "";

    const restored =
      mergedTree !== "" &&
      (yield* gitOutput(["read-tree", mergedTree], { cwd }).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ));

    if (restored && flags !== null) yield* reflag(flags);

    return { result, restored, conflicted, staged: { base, tree: staged } };
  });
}

import { Effect } from "effect";
import { gitOutput } from "../lib/git.js";

/**
 * Run `effect`, then put the index back as it was staged. A pull that
 * stashes and re-applies the working tree (`--autostash`) does so without
 * `--index`, which would unstage what the caller meant to commit next. The
 * staged tree is replayed on top of wherever HEAD ends up with a tree merge
 * from the old HEAD, so partial hunks come back exactly. `restored` is false
 * when that merge conflicted, which leaves the index as the effect left it.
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

  return Effect.gen(function* () {
    const staged = yield* read(["write-tree"]);
    const base = yield* read(["rev-parse", "HEAD"]);
    const baseTree = yield* read(["rev-parse", "HEAD^{tree}"]);
    const result = yield* effect;

    if (staged === "" || base === "" || staged === baseTree)
      return { result, restored: true };

    const merged = yield* read([
      "merge-tree",
      "--write-tree",
      `--merge-base=${base}`,
      "HEAD",
      staged,
    ]);

    const tree = merged.split("\n")[0] ?? "";

    const restored =
      tree !== "" &&
      (yield* gitOutput(["read-tree", tree], { cwd }).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ));

    return { result, restored };
  });
}

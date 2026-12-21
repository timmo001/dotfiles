/**
 * Regression test for keepingIndex (dot/src/git/keepIndex.ts): a pull that
 * stashes and re-applies the working tree must not unstage what was staged for
 * the next commit, partial hunks included, even when upstream moved.
 */
import { expect, test } from "bun:test";
import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Layer } from "effect";
import { join } from "node:path";
import { keepingIndex } from "../src/git/keepIndex.js";
import { gitOutput } from "../src/lib/git.js";
import { CommandExecutor } from "../src/services/CommandExecutor.js";

const layer = Layer.merge(
  NodeServices.layer,
  CommandExecutor.layer.pipe(Layer.provide(NodeServices.layer)),
);

const run = <A, E>(
  effect: Effect.Effect<A, E, CommandExecutor | FileSystem.FileSystem>,
) => Effect.runPromise(effect.pipe(Effect.provide(layer)));

const git = (cwd: string, ...args: string[]) => run(gitOutput(args, { cwd }));

const write = (path: string, text: string) =>
  run(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(path, text);
    }),
  );

const read = (path: string) =>
  run(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      return yield* fs.readFileString(path);
    }),
  );

const lines = (changes: Readonly<Record<number, string>>) =>
  `${Array.from({ length: 30 }, (_, index) => changes[index + 1] ?? `line ${index + 1}`).join("\n")}\n`;

const identity = ["-c", "user.name=t", "-c", "user.email=t@t"];

/** A clone whose upstream moved on a line of f.txt, with the first of two hunks staged. */
async function setup(
  upstream: Readonly<Record<number, string>> = { 10: "theirs 10" },
) {
  const root = await run(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      return yield* fs.makeTempDirectory({ prefix: "keep-index-" });
    }),
  );

  const [remote, mine, theirs] = ["remote.git", "mine", "theirs"].map((name) =>
    join(root, name),
  );

  await git(root, "init", "--bare", "--initial-branch=master", remote);
  await git(root, "clone", remote, mine);
  await write(join(mine, "f.txt"), lines({}));
  await write(join(mine, "app.json"), "{}\n");
  await git(mine, "add", ".");
  await git(mine, ...identity, "commit", "-m", "Seed");
  await git(mine, "push", "origin", "HEAD:master");
  await git(mine, "branch", "--set-upstream-to=origin/master");
  await git(root, "clone", remote, theirs);

  await write(join(theirs, "f.txt"), lines(upstream));
  await git(theirs, ...identity, "commit", "-am", "Move upstream");
  await git(theirs, "push", "origin", "HEAD:master");

  await write(join(mine, "f.txt"), lines({ 1: "mine 1" }));
  await git(mine, "add", "f.txt");
  await write(join(mine, "f.txt"), lines({ 1: "mine 1", 20: "mine 20" }));
  await write(join(mine, "app.json"), '{"a":1}\n');

  return {
    mine,
    pull: gitOutput(["pull", "--rebase=merges", "--autostash", "--no-edit"], {
      cwd: mine,
    }),
  };
}

test("a pull that auto-stashes unstages the edit, as keepingIndex has to undo", async () => {
  const { mine, pull } = await setup();

  await run(pull);

  expect(await git(mine, "diff", "--cached", "--name-only")).toBe("");
}, 30_000);

test("keepingIndex puts the partly staged edit back after the pull", async () => {
  const { mine, pull } = await setup();
  const { restored } = await run(keepingIndex(pull, mine));

  expect(restored).toBe(true);

  const staged = await git(mine, "diff", "--cached", "-U0", "f.txt");
  expect(staged).toContain("+mine 1");
  expect(staged).not.toContain("mine 20");
  expect(staged).not.toContain("theirs 10");

  const unstaged = await git(mine, "diff", "-U0");
  expect(unstaged).toContain("+mine 20");
  expect(unstaged).toContain('"a":1');

  expect(await read(join(mine, "f.txt"))).toContain("theirs 10");
}, 30_000);

test("keepingIndex leaves a conflicted autostash alone and says which files", async () => {
  const { mine, pull } = await setup({ 20: "theirs 20" });
  const out = await run(keepingIndex(pull.pipe(Effect.ignore), mine));

  expect(out.restored).toBe(false);
  expect(out.conflicted).toEqual(["f.txt"]);
  expect(await git(mine, "ls-files", "--unmerged")).not.toBe("");
  expect(await git(mine, "stash", "list")).toContain("autostash");
  expect(await read(join(mine, "f.txt"))).toContain("<<<<<<<");
}, 30_000);

/** The partly staged clone with an intent-to-add file and a skip-worktree one. */
async function flagged() {
  const set = await setup();

  await write(join(set.mine, "new.txt"), "new\n");
  await git(set.mine, "add", "--intent-to-add", "new.txt");
  await git(set.mine, "update-index", "--skip-worktree", "app.json");

  return set;
}

const markers = async (mine: string) => ({
  status: await git(mine, "status", "--short", "new.txt"),
  flags: await git(mine, "ls-files", "-v", "app.json"),
});

test("keepingIndex doesn't touch the index when the effect did nothing", async () => {
  const { mine } = await flagged();
  const before = await markers(mine);
  const { restored } = await run(keepingIndex(Effect.void, mine));

  expect(restored).toBe(true);
  expect(before.status).toStartWith(" A");
  expect(before.flags).toStartWith("S");
  expect(await markers(mine)).toEqual(before);
  expect(await git(mine, "diff", "--cached", "-U0", "f.txt")).toContain(
    "+mine 1",
  );
}, 30_000);

test("keepingIndex keeps intent-to-add and skip-worktree entries when HEAD moves", async () => {
  const { mine } = await flagged();
  const before = await markers(mine);

  const { restored } = await run(
    keepingIndex(
      Effect.gen(function* () {
        const moved = yield* gitOutput(
          [
            ...identity,
            "commit-tree",
            "HEAD^{tree}",
            "-p",
            "HEAD",
            "-m",
            "Move",
          ],
          { cwd: mine },
        );

        yield* gitOutput(["update-ref", "HEAD", moved.trim()], { cwd: mine });
      }),
      mine,
    ),
  );

  expect(restored).toBe(true);
  expect(await markers(mine)).toEqual(before);
  expect(await git(mine, "diff", "--cached", "-U0", "f.txt")).toContain(
    "+mine 1",
  );
}, 30_000);

test("keepingIndex keeps skip-worktree entries across a pull", async () => {
  const { mine, pull } = await setup();

  await git(mine, "update-index", "--skip-worktree", "app.json");

  const { restored } = await run(keepingIndex(pull, mine));

  expect(restored).toBe(true);
  expect(await git(mine, "ls-files", "-v", "app.json")).toStartWith("S");
}, 30_000);

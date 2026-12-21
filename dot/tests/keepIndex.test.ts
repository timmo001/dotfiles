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
async function setup() {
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

  await write(join(theirs, "f.txt"), lines({ 10: "theirs 10" }));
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

/**
 * Regression tests for settling a settings clash (dot/src/lib/appWrittenResolve.ts):
 * replaying one save at a time must not ask about a clash when this machine's
 * final copies settle with upstream's, and must still ask when they don't. What
 * is then committed and reported (dot/src/lib/appWrittenPush.ts) names only
 * what is really pushed.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Layer } from "effect";
import { join } from "node:path";
import { pushBranch } from "../src/git/committer.js";
import { pushedChanges } from "../src/lib/appWrittenPush.js";
import { settleRebaseConflicts } from "../src/lib/appWrittenResolve.js";
import { machineName } from "../src/lib/appWrittenSubjects.js";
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

// No signing or global hooks in the temporary repositories
const globalConfig = process.env["GIT_CONFIG_GLOBAL"];

beforeAll(() => {
  process.env["GIT_CONFIG_GLOBAL"] = "/dev/null";
});

afterAll(() => {
  if (globalConfig === undefined) delete process.env["GIT_CONFIG_GLOBAL"];
  else process.env["GIT_CONFIG_GLOBAL"] = globalConfig;
});

const settings = (rules: string, theme = "dark", stamp = 0) =>
  `${JSON.stringify({ rules, theme, stamp }, null, 2)}\n`;

const save = async (
  repo: string,
  file: string,
  text: string,
  subject: string,
) => {
  await write(join(repo, file), text);
  await git(repo, "add", file);
  await git(repo, "commit", "-m", subject);
};

const list = { "app.json": ["stamp"], "other.json": ["stamp"] };

/**
 * Two clones of one remote, where upstream already holds the two rules this
 * machine saved one at a time.
 */
async function setup(upstream = settings("a\nb\nc", "dark", 1)) {
  const root = await run(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;

      return yield* fs.makeTempDirectory({ prefix: "settings-clash-" });
    }),
  );

  const [remote, mine, theirs] = ["remote.git", "mine", "theirs"].map((name) =>
    join(root, name),
  );

  const identify = async (repo: string) => {
    await git(repo, "config", "user.name", "t");
    await git(repo, "config", "user.email", "t@t");
  };

  await git(root, "init", "--bare", "--initial-branch=master", remote);
  await git(root, "clone", remote, mine);
  await identify(mine);
  await write(join(mine, "app.json"), settings("a"));
  await write(join(mine, "other.json"), settings("a"));
  await write(join(mine, "notes.txt"), "notes\n");
  await write(
    join(mine, ".dot-app-written.yml"),
    Object.entries(list)
      .map(
        ([file, volatile]) =>
          `${file}:\n  volatile:\n    - ${volatile.join("\n    - ")}\n`,
      )
      .join(""),
  );
  await git(mine, "add", ".");
  await git(mine, "commit", "-m", "Seed");
  await git(mine, "push", "origin", "HEAD:master");
  await git(mine, "branch", "--set-upstream-to=origin/master");
  await git(root, "clone", remote, theirs);
  await identify(theirs);

  await save(theirs, "app.json", upstream, "Save theirs");
  await git(theirs, "push", "origin", "HEAD:master");

  await save(mine, "app.json", settings("a\nb"), "Save rule b");
  await save(mine, "app.json", settings("a\nb\nc"), "Save rule c");
  await git(mine, "fetch");

  return mine;
}

const state = async (repo: string) => ({
  head: await git(repo, "rev-parse", "HEAD"),
  status: await git(repo, "status", "--porcelain"),
  stashes: await git(repo, "stash", "list"),
  app: await read(join(repo, "app.json")),
});

const settle = (repo: string) => run(settleRebaseConflicts(repo, list));

test("two saves upstream already holds settle without asking", async () => {
  const mine = await setup();

  expect(await settle(mine)).toBe("settled");
  expect(await git(mine, "rev-parse", "HEAD")).toBe(
    await git(mine, "rev-parse", "@{u}"),
  );
  expect(await read(join(mine, "app.json"))).toBe(
    settings("a\nb\nc", "dark", 1),
  );
  expect(await git(mine, "status", "--porcelain")).toBe("");
}, 30_000);

test("another real change is kept and pushed, with uncommitted edits", async () => {
  const mine = await setup();

  await save(
    mine,
    "app.json",
    settings("a\nb\nc", "light"),
    "Save theme light",
  );
  await save(
    mine,
    "other.json",
    settings("a", "dark", 5),
    "Save sync state [skip ci]",
  );
  await write(join(mine, "notes.txt"), "edited\n");
  await write(join(mine, "app.json"), settings("a\nb\nc", "solar", 9));

  expect(await settle(mine)).toBe("settled");
  expect(await git(mine, "log", "--format=%s", "@{u}..HEAD")).toBe(
    `Save ${machineName()}'s app.json: theme +1 line -1 line\n` +
      `Save ${machineName()}'s other.json sync state [skip ci]\n`,
  );
  expect(await git(mine, "show", "HEAD:app.json")).toBe(
    settings("a\nb\nc", "light", 1),
  );
  expect(await git(mine, "show", "HEAD:other.json")).toBe(
    settings("a", "dark", 5),
  );
  expect(await read(join(mine, "notes.txt"))).toBe("edited\n");
  // The uncommitted setting survives; volatile fields take the new commit's
  expect(await read(join(mine, "app.json"))).toBe(
    settings("a\nb\nc", "solar", 1),
  );
  expect(await git(mine, "stash", "list")).toBe("");

  await git(mine, "push", "origin", "HEAD:master");

  expect(await git(mine, "show", "origin/master:app.json")).toBe(
    settings("a\nb\nc", "light", 1),
  );
}, 30_000);

test("final copies that clash still ask, leaving everything as it was", async () => {
  const mine = await setup(settings("a\nd"));

  await write(join(mine, "notes.txt"), "edited\n");

  const before = await state(mine);

  expect(await settle(mine)).toBe("clash");
  expect(await state(mine)).toEqual(before);
}, 30_000);

test("a waiting commit with another file still asks", async () => {
  const mine = await setup();

  await save(mine, "notes.txt", "more notes\n", "Keep notes");

  const before = await state(mine);

  expect(await settle(mine)).toBe("clash");
  expect(await state(mine)).toEqual(before);
}, 30_000);

test("a signing failure fails without asking, to be tried again", async () => {
  const mine = await setup();

  await save(
    mine,
    "app.json",
    settings("a\nb\nc", "light"),
    "Save theme light",
  );
  await write(join(mine, "notes.txt"), "edited\n");
  await git(mine, "config", "commit.gpgsign", "true");
  await git(mine, "config", "gpg.format", "openpgp");
  await git(mine, "config", "gpg.openpgp.program", "false");

  const before = await state(mine);

  expect(await settle(mine)).toBe("failed");
  expect(await state(mine)).toEqual(before);

  await git(mine, "config", "commit.gpgsign", "false");

  expect(await settle(mine)).toBe("settled");
}, 30_000);

test("the subject names what is pushed, not a newer save upstream holds", async () => {
  const mine = await setup();

  await git(mine, "reset", "--hard", "HEAD~2");
  await save(mine, "app.json", settings("a", "light"), "Save theme light");
  await save(mine, "app.json", settings("a\nb", "light"), "Save rule b");
  await save(mine, "app.json", settings("a\nb\nc", "light"), "Save rule c");

  expect(await settle(mine)).toBe("settled");
  expect(await git(mine, "log", "--format=%s", "@{u}..HEAD")).toBe(
    `Save ${machineName()}'s app.json: theme +1 line -1 line\n`,
  );
}, 30_000);

const line = (file: string, change: string) => ({
  file,
  text: `${file}: ${change}`,
});

const push = async (repo: string) => {
  const outcome = await run(pushBranch({ cwd: repo, io: "capture" }));

  expect(outcome.ok).toBe(true);

  return outcome.onto ?? "";
};

test("one save pushed with no clash is reported as it was saved", async () => {
  const mine = await setup();

  await git(mine, "reset", "--hard", "@{u}");
  await save(
    mine,
    "app.json",
    settings("a\nb\nc", "light", 1),
    "Save theme light",
  );

  const saved = line("app.json", "theme +1 line -1 line");

  expect(
    await run(pushedChanges(mine, list, [saved], await push(mine))),
  ).toEqual([saved.text]);
}, 30_000);

test("the report names only what this push changed", async () => {
  const mine = await setup();

  await save(
    mine,
    "app.json",
    settings("a\nb\nc", "light"),
    "Save theme light",
  );

  expect(await settle(mine)).toBe("settled");

  // Another machine pushes again between this machine's fetch and its push
  const theirs = join(mine, "..", "theirs");

  await save(theirs, "other.json", settings("a", "blue"), "Save theirs again");
  await git(theirs, "push", "origin", "HEAD:master");

  const carried = [
    line("app.json", "rules +1 line"),
    line("app.json", "rules +1 line"),
    line("app.json", "theme +1 line -1 line"),
    line("other.json", "theme +1 line -1 line"),
  ];

  expect(
    await run(pushedChanges(mine, list, carried, await push(mine))),
  ).toEqual(["app.json: theme +1 line -1 line"]);
}, 30_000);

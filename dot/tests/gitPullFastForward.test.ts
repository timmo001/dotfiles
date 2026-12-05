/** A failed fast-forward must not leave an app-written file reverted. */
import { join } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Layer } from "effect";
import { expect, test } from "bun:test";
import { gitPullFastForward } from "../src/lib/git.js";
import { CommandExecutor } from "../src/services/CommandExecutor.js";
import { Launcher } from "../src/services/Launcher.js";
import { OutputLog } from "../src/services/OutputLog.js";

const silentLog = Layer.succeed(OutputLog, {
  logFile: "",
  info: () => Effect.void,
  success: () => Effect.void,
  warn: () => Effect.void,
  error: () => Effect.void,
  section: () => Effect.void,
  withSpinner: (_label, effect) => effect,
  updateSpinner: () => Effect.void,
  withSpinnerPaused: (effect) => effect,
});

const runtime = Launcher.layer.pipe(
  Layer.provideMerge(CommandExecutor.layer),
  Layer.provideMerge(silentLog),
  Layer.provideMerge(NodeServices.layer),
);

const git = (cwd: string, args: readonly string[]) =>
  Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    return (yield* executor.run("git", args, { cwd })).trimEnd();
  });

/** A repo whose upstream has moved, with `settings.json` marked app-written. */
const repoBehindUpstream = Effect.fn("gitPullFastForward.test.repo")(function* (
  changeNotes: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "dot-pull-" });
  const bare = join(root, "bare.git");
  const repo = join(root, "repo");

  yield* git(root, ["init", "--bare", "-b", "main", bare]);
  yield* git(root, ["init", "-b", "main", repo]);
  yield* git(repo, ["config", "user.email", "test@example.com"]);
  yield* git(repo, ["config", "user.name", "Test"]);
  yield* git(repo, ["config", "commit.gpgsign", "false"]);
  yield* fs.writeFileString(
    join(repo, ".gitattributes"),
    "settings.json dot-app-written\n",
  );
  yield* fs.writeFileString(join(repo, "settings.json"), "base\n");
  yield* fs.writeFileString(join(repo, "notes.txt"), "base-notes\n");
  yield* git(repo, ["add", "."]);
  yield* git(repo, ["commit", "-m", "base"]);
  yield* git(repo, ["remote", "add", "origin", bare]);
  yield* git(repo, ["push", "-u", "origin", "main"]);
  yield* fs.writeFileString(join(repo, "settings.json"), "upstream\n");

  if (changeNotes)
    yield* fs.writeFileString(join(repo, "notes.txt"), "upstream-notes\n");

  yield* git(repo, ["commit", "-am", "upstream"]);
  yield* git(repo, ["push", "origin", "main"]);
  yield* git(repo, ["reset", "--hard", "HEAD~1"]);

  return repo;
});

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect);

test("a blocked fast-forward puts a differing app-written file back", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const repo = yield* repoBehindUpstream(true);
        const fs = yield* FileSystem.FileSystem;

        yield* fs.writeFileString(
          join(repo, "settings.json"),
          "local-settings\n",
        );
        yield* fs.writeFileString(join(repo, "notes.txt"), "local-notes\n");

        expect(yield* gitPullFastForward(repo)).toBe(false);
        expect(yield* git(repo, ["status", "--porcelain"])).toBe(
          " M notes.txt\n M settings.json",
        );
        expect(yield* git(repo, ["stash", "list"])).toBe("");
      }),
    ).pipe(Effect.provide(runtime)),
  ));

test("a blocked fast-forward keeps an app-written file that already matches upstream", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const repo = yield* repoBehindUpstream(true);
        const fs = yield* FileSystem.FileSystem;

        yield* fs.writeFileString(join(repo, "settings.json"), "upstream\n");
        yield* fs.writeFileString(join(repo, "notes.txt"), "local-notes\n");

        expect(yield* gitPullFastForward(repo)).toBe(false);
        expect(yield* git(repo, ["show", "HEAD:settings.json"])).toBe("base");
        expect(yield* git(repo, ["diff", "--", "settings.json"])).toContain(
          "+upstream",
        );
        expect(yield* git(repo, ["diff", "--", "notes.txt"])).toContain(
          "+local-notes",
        );
      }),
    ).pipe(Effect.provide(runtime)),
  ));

test("a fast-forward that lands stashes a differing app-written file", () =>
  run(
    Effect.scoped(
      Effect.gen(function* () {
        const repo = yield* repoBehindUpstream(false);
        const fs = yield* FileSystem.FileSystem;

        yield* fs.writeFileString(
          join(repo, "settings.json"),
          "local-settings\n",
        );

        expect(yield* gitPullFastForward(repo)).toBe(true);
        expect(yield* git(repo, ["show", "HEAD:settings.json"])).toBe(
          "upstream",
        );
        expect(yield* git(repo, ["stash", "list"])).toContain(
          "settings.json as this machine's app wrote it",
        );
        expect(yield* git(repo, ["status", "--porcelain"])).toBe("");
      }),
    ).pipe(Effect.provide(runtime)),
  ));

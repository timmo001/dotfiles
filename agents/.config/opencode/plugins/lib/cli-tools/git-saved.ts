/**
 * Copies of work a git tool is about to throw away, kept under refs/dot/saved/ for 30 days. An
 * ordinary push leaves these refs behind, and git's garbage collection keeps what they point at.
 * Making a copy reads the index and working tree without writing them, and runs no hooks.
 */
import { basename, join, resolve } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Tool } from "@opencode/schema/tool";
import { Effect, FileSystem, Option } from "effect";
import { isBuildOutput } from "./build-output";
import { runCliText, toToolError } from "./tool";

const PREFIX = "refs/dot/saved/";
const KEEP_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

/** Above either of these a file isn't copied, and removing it asks. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_COPY_BYTES = 200 * 1024 * 1024;

/** What became of a call's work: the copy made, and what no copy holds. */
export interface Copy {
  /** What would be gone for good. Anything here asks first. */
  readonly lost: readonly string[];
  /** The work as copied, so a change since then stops the removal. */
  readonly state: string;
  /** The copy's ref, when something needed one. */
  readonly ref?: string;
  /** The command that brings the copy back. */
  readonly recover?: string;
  /** Commits no branch, tag or remote held, which the copy now does. */
  readonly commits?: readonly string[];
}

const git = (
  dir: string,
  args: readonly string[],
  options: { readonly env?: Record<string, string>; readonly stdin?: string; readonly exitCodes?: readonly number[] } = {},
) => runCliText("git", ["--no-pager", "--no-optional-locks", "-c", "core.hooksPath=/dev/null", ...args], { cwd: dir, ...options });

const fail = (message: string) => Effect.fail(new Tool.Error({ message }));

/** Git's output is read as UTF-8, so a name that isn't can't be found again, let alone copied. */
const readable = (text: string) =>
  text.includes("\ufffd") ? fail("a file name or link target isn't valid UTF-8") : Effect.succeed(text);

/** Entries of `-z` output. */
const entries = (dir: string, args: readonly string[], env?: Record<string, string>) =>
  Effect.map(Effect.flatMap(git(dir, args, { env }), readable), (text) =>
    text.split("\0").filter((entry) => entry !== ""),
  );

/** What is at a path, without following a link, or undefined when there is nothing. */
const look = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const link = yield* Effect.option(fs.readLink(path));

    if (Option.isSome(link)) return { link: link.value, directory: false, size: link.value.length, mode: 0 };

    const info = yield* Effect.option(fs.stat(path));

    if (Option.isNone(info)) return undefined;

    return { link: undefined, directory: info.value.type === "Directory", size: Number(info.value.size), mode: info.value.mode };
  });

const quote = (value: string) => (/^[\w/.:@^=-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`);

const command = (dir: string, args: readonly string[]) => ["git", "-C", dir, ...args].map(quote).join(" ");

/**
 * Options that write a copy's files back byte for byte, past line ending and filter settings. The
 * repository's info/attributes and the system's attributes file still apply.
 */
const rawCheckout = (dir: string) =>
  Effect.map(git(dir, ["hash-object", "-t", "tree", "--stdin"], { stdin: "" }), (empty) => [
    `--attr-source=${empty}`,
    "-c",
    "core.attributesFile=/dev/null",
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.eol=lf",
  ]);

/** The main worktree, which is still there when a linked one is gone. */
export const worktrees = (dir: string) =>
  Effect.map(git(dir, ["worktree", "list", "--porcelain"]), (text) =>
    text.split("\n\n").flatMap((block) => {
      const fields = block.trim().split("\n");
      const path = fields.find((field) => field.startsWith("worktree "))?.slice("worktree ".length);

      if (path === undefined) return [];

      return [{ path, branch: fields.find((field) => field.startsWith("branch refs/heads/"))?.slice(18) }];
    }),
  );

const mainWorktree = (dir: string) => Effect.map(worktrees(dir), (list) => list[0]?.path ?? dir);

/** Remove copies older than 30 days, going by the time in their names. */
const prune = (dir: string) =>
  Effect.gen(function* () {
    const refs = yield* git(dir, ["for-each-ref", "--format=%(refname)", PREFIX]);
    const oldest = new Date(Date.now() - KEEP_DAYS * DAY).toISOString().replaceAll(/[-:.]/g, "");

    for (const ref of refs.split("\n")) {
      const time = ref.slice(PREFIX.length).split("-")[0] ?? "";

      // One that can't go, such as one another call is removing, leaves the rest to go.
      if (/^\d{8}T\d{9}Z$/.test(time) && time < oldest)
        yield* git(dir, ["update-ref", "-d", ref]).pipe(Effect.ignore);
    }
  }).pipe(Effect.ignore);

/** Point a new ref at a commit, removing expired ones on the way. */
export const keep = (dir: string, kind: string, name: string, sha: string) =>
  Effect.gen(function* () {
    yield* prune(dir);
    const time = new Date().toISOString().replaceAll(/[-:.]/g, "");
    const slug = name.replaceAll(/[^A-Za-z0-9_-]+/g, "-").slice(0, 60);
    const ref = `${PREFIX}${time}-${kind}-${slug}-${crypto.randomUUID().slice(0, 8)}`;

    yield* git(dir, ["update-ref", ref, sha, ""]);

    return ref;
  });

export const keptUntil = () => new Date(Date.now() + KEEP_DAYS * DAY).toISOString().slice(0, 10);

/** Keep a branch's commit. */
export const saveBranch = (dir: string, branch: string, save: boolean) =>
  Effect.gen(function* () {
    const sha = yield* git(dir, ["rev-parse", "--verify", `refs/heads/${branch}^{commit}`]);

    if (!save) return { lost: [], state: sha } satisfies Copy;

    const ref = yield* keep(dir, "branch", branch, sha);
    const recover = command(yield* mainWorktree(dir), ["branch", branch, ref]);

    return { lost: [], state: sha, ref, recover } satisfies Copy;
  });

/** Keep a stash, which can go back on the stash list as it was. */
export const saveStash = (dir: string, stash: string, save: boolean) =>
  Effect.gen(function* () {
    const sha = yield* git(dir, ["rev-parse", "--verify", `${stash}^{commit}`]);

    if (!save) return { lost: [], state: sha } satisfies Copy;

    const subject = yield* git(dir, ["log", "-1", "--format=%s", sha]);
    const ref = yield* keep(dir, "stash", stash, sha);
    const recover = command(yield* mainWorktree(dir), ["stash", "store", "-m", subject, ref]);

    return { lost: [], state: sha, ref, recover } satisfies Copy;
  });

/** Run `use` with paths for throwaway indexes, so the real one is never written. */
const withScratch = <A, E, R>(use: (directory: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* use(yield* fs.makeTempDirectoryScoped({ prefix: "git-saved-" }));
  }).pipe(Effect.scoped, Effect.mapError(toToolError), Effect.provide(NodeServices.layer));

export interface Discard {
  /** Restoring paths, or with no restore, removing the whole worktree. */
  readonly restore?: {
    readonly paths: readonly string[];
    readonly staged?: boolean;
    readonly both?: boolean;
    readonly source?: string;
  };
}

/** Copy the work in the worktree at `dir` that removing it, or restoring paths in it, would throw away. */
export const saveWork = (dir: string, discard: Discard, save: boolean) =>
  withScratch((scratch) =>
    Effect.gen(function* () {
      const { restore } = discard;
      const fs = yield* FileSystem.FileSystem;

      const [top = dir, gitDir = "", index = ""] = (yield* git(dir, [
        "rev-parse",
        "--path-format=absolute",
        "--show-toplevel",
        "--absolute-git-dir",
        "--git-path",
        "index",
      ])).split("\n");

      if ((yield* look(join(gitDir, "index.lock"))) !== undefined)
        return yield* fail("another git command holds the index, such as a checkout in progress");

      const head = yield* git(top, ["rev-parse", "-q", "--verify", "HEAD"], { exitCodes: [0, 1] });

      if (head === "") return yield* fail("the repository has no commits yet");

      const paths = restore?.paths ?? [":/"];
      const from = restore === undefined ? top : dir;
      const scoped = (args: readonly string[]) => entries(from, [...args, "--", ...paths]);
      // Status, unlike diff, never writes the index. Each entry is two columns, index then working tree.
      const status = yield* scoped(["status", "--porcelain", "-z", "--no-renames", "--untracked-files=no", "--ignore-submodules=all"]);

      /** The tree of an index after adding these files, and first dropping these paths. */
      const tree = (name: string, drop: readonly string[], add: readonly { path: string; mode: string; sha: string }[], base: boolean) =>
        Effect.gen(function* () {
          const env = { GIT_INDEX_FILE: join(scratch, name) };

          if (base && (yield* look(index)) !== undefined) yield* fs.copyFile(index, env.GIT_INDEX_FILE);

          const zero = "0".repeat(head.length);

          const info = [
            ...drop.map((path) => `0 ${zero}\t${path}\0`),
            ...add.map((file) => `${file.mode} ${file.sha}\t${file.path}\0`),
          ].join("");

          if (info !== "") yield* git(top, ["update-index", "-z", "--index-info"], { env, stdin: info });

          return yield* git(top, ["write-tree"], { env });
        });

      // Each side of a conflict is its own entry in the index: 1 is the common version, 2 ours and 3 theirs.
      const conflicts = (yield* entries(top, ["ls-files", "-u", "-z"])).map((entry) => {
        const tab = entry.indexOf("\t");
        const [mode = "", sha = "", stage = ""] = entry.slice(0, tab).split(" ");

        return { path: entry.slice(tab + 1), mode, sha, stage };
      });

      const unmerged = new Set(conflicts.map((entry) => entry.path));

      const ours = new Set(conflicts.filter((entry) => entry.stage === "2").map((entry) => entry.path));

      // A tree holds one version of each file, so a file in conflict is staged as ours, or theirs where ours is deleted.
      const stagedTree = () =>
        tree(
          "staged",
          [...unmerged],
          conflicts.filter((entry) => entry.stage === (ours.has(entry.path) ? "2" : "3")),
          true,
        );

      // Restoring the index settles its conflicts, so every side is kept too, as <stage>/<path>.
      const sidesTree = () =>
        tree(
          "sides",
          [],
          conflicts.map((entry) => ({ ...entry, path: `${entry.stage}/${entry.path}` })),
          false,
        );

      const identity = {
        GIT_AUTHOR_NAME: "dot",
        GIT_AUTHOR_EMAIL: "dot@localhost",
        GIT_COMMITTER_NAME: "dot",
        GIT_COMMITTER_EMAIL: "dot@localhost",
      };

      const commit = (content: string, parents: readonly string[]) =>
        git(top, ["commit-tree", content, ...parents.flatMap((parent) => ["-p", parent]), "-m", `Saved from ${top}`], {
          env: identity,
        });

      // Unstaging leaves the working tree alone, so only a staged version it doesn't also hold goes, or a conflict.
      if (restore?.staged && !restore.both) {
        const hidden = new Set(
          (yield* scoped(["ls-files", "-v", "-z", "--full-name"]))
            .filter((entry) => /^(?:[a-z]|S) /.test(entry))
            .map((entry) => entry.slice(2)),
        );

        const only = status.filter(
          (entry) => /^[MTA][MTD]/.test(entry) || (/^[MTA] /.test(entry) && hidden.has(entry.slice(3))),
        );

        const resolves = status.some((entry) => unmerged.has(entry.slice(3)));

        if (only.length === 0 && !resolves) return { lost: [], state: head } satisfies Copy;

        const staged = yield* stagedTree();
        const sides = resolves ? yield* sidesTree() : undefined;
        const state = JSON.stringify([head, staged, sides, only]);

        if (!save) return { lost: [], state } satisfies Copy;

        const parents = sides === undefined ? [head] : [head, yield* commit(sides, [])];
        const ref = yield* keep(top, "restore", basename(top), yield* commit(staged, parents));
        const recover = command(dir, ["restore", `--source=${ref}`, "--staged", "--", ...paths]);

        return { lost: [], state, ref, recover } satisfies Copy;
      }

      const stagedToo = restore?.both === true || restore?.source !== undefined;
      const changed = new Set(status.filter((entry) => stagedToo || entry[1] !== " ").map((entry) => entry.slice(3)));

      // Git never reports changes to files marked assume-unchanged or skip-worktree.
      for (const entry of yield* scoped(["ls-files", "-v", "-z", "--full-name"]))
        if (/^(?:[a-z]|S) /.test(entry) && (yield* look(join(top, entry.slice(2)))) !== undefined) changed.add(entry.slice(2));

      const listOthers = (extra: readonly string[], pathspecs: readonly string[]) =>
        entries(top, ["ls-files", "-o", "--exclude-standard", "-z", "--full-name", ...extra, "--", ...pathspecs]);

      // Which untracked and ignored paths this call overwrites: all of them when the worktree goes.
      let overwrites = (_path: string) => true;
      let reaches = (_directory: string) => true;

      if (restore !== undefined) {
        const env = restore.source === undefined ? undefined : { GIT_INDEX_FILE: join(scratch, "source") };

        if (env !== undefined) yield* git(top, ["read-tree", restore.source ?? "HEAD"], { env });

        const targets = new Set(yield* entries(dir, ["ls-files", "-z", "--full-name", "--", ...paths], env));

        const parents = (path: string) => {
          const parts = path.split("/");

          return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"));
        };

        const directories = new Set([...targets].flatMap(parents));

        overwrites = (path) => targets.has(path) || directories.has(path) || parents(path).some((parent) => targets.has(parent));
        reaches = (directory) => overwrites(directory.slice(0, -1)) || directories.has(directory.slice(0, -1));
      }

      // A set, as git can list an ignored file both by itself and inside its directory.
      const lost = new Set<string>();
      const untracked: string[] = [];

      for (const path of yield* listOthers([], [":/"])) {
        // Only a repository inside this one is listed as a directory.
        if (path.endsWith("/")) {
          if (reaches(path)) lost.add(path);
        } else if (overwrites(path)) untracked.push(path);
      }

      const directoriesToList: string[] = [];

      for (const path of yield* listOthers(["-i", "--directory"], [":/"])) {
        if (isBuildOutput(path)) continue;

        if (!path.endsWith("/")) {
          if (overwrites(path)) lost.add(path);
          continue;
        }

        if (reaches(path)) directoriesToList.push(`:(top,literal)${path}`);
      }

      // Many at once, as a repository can have a thousand of them.
      for (let start = 0; start < directoriesToList.length; start += 500)
        for (const file of yield* listOthers(["-i"], directoriesToList.slice(start, start + 500)))
          if (!isBuildOutput(file) && (file.endsWith("/") ? reaches(file) : overwrites(file))) lost.add(file);

      if (restore === undefined) {
        const underWay = [
          ["MERGE_HEAD", "merge"],
          ["rebase-merge", "rebase"],
          ["rebase-apply", "rebase"],
          ["CHERRY_PICK_HEAD", "cherry-pick"],
          ["REVERT_HEAD", "revert"],
          ["sequencer", "cherry-pick or revert"],
          ["BISECT_LOG", "bisect"],
        ] as const;

        for (const [file, name] of underWay)
          if ((yield* look(join(gitDir, file))) !== undefined) lost.add(`the ${name} in progress`);

        if (unmerged.size > 0) lost.add("unresolved conflicts");

        // A submodule's repository lives inside the worktree's, with any commits it never pushed.
        const submodules = (yield* entries(top, ["ls-files", "-s", "-z"]))
          .filter((entry) => entry.startsWith("160000 "))
          .map((entry) => entry.slice(entry.indexOf("\t") + 1));

        let initialised = (yield* look(join(gitDir, "modules"))) !== undefined;

        for (const path of submodules)
          if ((yield* look(join(top, path, ".git"))) !== undefined) initialised = true;

        if (initialised) lost.add("submodule repositories");
      }

      const sized: { path: string; size: number; link: string | undefined; mode: number }[] = [];
      const removed: string[] = [];

      for (const path of [...changed, ...untracked]) {
        const found = yield* look(join(top, path));

        if (found === undefined || found.directory) removed.push(path);
        else sized.push({ path, ...found });
      }

      sized.sort((a, b) => a.size - b.size || a.path.localeCompare(b.path));

      const files: { path: string; mode: string; sha: string }[] = [];
      const regular: { path: string; mode: string }[] = [];
      let total = 0;

      for (const { path, size, link, mode } of sized) {
        if (size > MAX_FILE_BYTES || total + size > MAX_COPY_BYTES) {
          lost.add(`${path} (${Math.ceil(size / 1024 / 1024)} MB, too large to copy)`);
          continue;
        }

        total += size;

        if (link !== undefined) {
          const sha = yield* git(top, ["hash-object", "-w", "--stdin"], { stdin: yield* readable(link) });

          files.push({ path, mode: "120000", sha });
        } else regular.push({ path, mode: mode & 0o100 ? "100755" : "100644" });
      }

      for (let start = 0; start < regular.length; start += 200) {
        const chunk = regular.slice(start, start + 200);
        const shas = (yield* git(top, ["hash-object", "-w", "--no-filters", "--", ...chunk.map((file) => file.path)])).split("\n");

        files.push(...chunk.map((file, i) => ({ ...file, sha: shas[i] ?? "" })));
      }

      // A removed worktree is copied whole; a restore only needs the files it overwrites.
      const work =
        restore === undefined
          ? yield* tree("work", [...removed, ...unmerged], files, true)
          : yield* tree("work", [], files, false);

      const resolves = unmerged.size > 0 && restore?.both === true;
      const staged = unmerged.size > 0 && !resolves ? undefined : yield* stagedTree();
      const sides = resolves ? yield* sidesTree() : undefined;

      const gone = [...lost];
      const headTree = yield* git(top, ["rev-parse", "HEAD^{tree}"]);

      // Removing a worktree takes its HEAD and reflog, and with them any commit nothing else names.
      const loose: string[] = [];

      if (restore === undefined) {
        const reflog = yield* git(top, ["log", "-g", "-n", "1000", "--format=%H", "HEAD", "--"]).pipe(
          Effect.orElseSucceed(() => ""),
        );

        const unheld = yield* git(top, [
          "rev-list",
          head,
          ...new Set(reflog.split("\n").filter((sha) => sha !== "")),
          "--not",
          "--branches",
          "--tags",
          "--remotes",
        ]);

        if (unheld !== "")
          loose.push(...(yield* git(top, ["merge-base", "--independent", ...unheld.split("\n").slice(0, 1000)])).split("\n"));
      }

      const needed =
        restore === undefined
          ? work !== headTree || (staged !== undefined && staged !== headTree) || loose.length > 0
          : files.length > 0 || resolves || (restore.both === true && staged !== headTree);

      const state = JSON.stringify([head, work, staged, sides, gone, loose]);

      if (!needed || !save) return { lost: gone, state } satisfies Copy;

      const stagedCommit = staged === undefined ? undefined : yield* commit(staged, [head]);
      const sidesCommit = sides === undefined ? undefined : yield* commit(sides, []);
      const parents = [head, stagedCommit, sidesCommit].filter((parent) => parent !== undefined);
      const sha = yield* commit(work, [...parents, ...loose.filter((tip) => tip !== head)]);
      const ref = yield* keep(top, restore === undefined ? "worktree" : "restore", basename(top), sha);
      const raw = yield* rawCheckout(top);

      if (restore === undefined) {
        const list = yield* worktrees(top);
        const real = yield* fs.realPath(top);
        const branch = list.find((worktree) => resolve(worktree.path) === real)?.branch;
        const main = list[0]?.path ?? top;

        const detached = command(main, ["worktree", "add", "--detach", top, `${ref}^1`]);

        // The branch comes back unless it's gone or checked out elsewhere. Looking for it first stops
        // git making a new one from a remote's branch of the same name.
        const add =
          branch === undefined
            ? detached
            : [
                command(main, ["show-ref", "-q", "--verify", `refs/heads/${branch}`]),
                `&& ${command(main, ["worktree", "add", top, branch])}`,
                `|| ${detached}`,
              ].join(" ");

        // What's staged goes back first, with the repository's line endings and filters. Only files that differ
        // from it were copied byte for byte, so only they are written raw: the rest would lose both.
        const base = staged === undefined ? `${ref}^1` : `${ref}^2`;

        // A filter that fails or is missing leaves staged files raw, rather than stopping here. The braces stop
        // that fallback running when an earlier step failed, such as adding the worktree.
        const orRaw = (args: readonly string[], rawArgs = args) =>
          `{ ${command(top, args)} || ${command(top, [...raw, ...rawArgs])}; }`;

        // A sparse checkout leaves a staged file outside it unwritten, so name the ones that were on disk.
        const onDisk: string[] = [];

        if (staged !== undefined && (yield* git(top, ["config", "--bool", "core.sparseCheckout"], { exitCodes: [0, 1] })) === "true")
          for (const entry of status) {
            const path = entry.slice(3);

            if (/^[^D] /.test(entry) && !changed.has(path) && (yield* look(join(top, path))) !== undefined)
              onDisk.push(`:(top,literal)${path}`);
          }

        const recover = [
          add,
          // The fallback names HEAD to leave the unchanged files alone.
          orRaw(["read-tree", "--reset", "-u", base], ["read-tree", "--reset", "-u", "HEAD", base]),
          command(top, [...raw, "read-tree", "--no-sparse-checkout", "--reset", "-u", base, ref]),
          command(top, ["read-tree", "--reset", base]),
          ...(onDisk.length === 0 ? [] : [orRaw(["restore", "--ignore-skip-worktree-bits", "--worktree", "--", ...onDisk])]),
        ].join(" && ");

        return { lost: gone, state, ref, recover, commits: loose } satisfies Copy;
      }

      const recover = [
        ...(files.length === 0
          ? []
          : [command(top, [...raw, "restore", `--source=${ref}`, "--overlay", "--worktree", "--", ":/"])]),
        ...(restore.both ? [command(dir, ["restore", `--source=${ref}^2`, "--staged", "--", ...restore.paths])] : []),
      ].join(" && ");

      return { lost: gone, state, ref, recover } satisfies Copy;
    }),
  );

/**
 * Whether a plain `git worktree remove` of the worktree at `dir` would take something no copy could hold. Git
 * itself refuses one with changes.
 */
export const removalLoses = (dir: string) =>
  Effect.runPromise(
    git(dir, ["--no-optional-locks", "status", "--porcelain", "--ignore-submodules=none"]).pipe(
      Effect.flatMap((status) =>
        status !== ""
          ? Effect.succeed(false)
          : saveWork(dir, {}, false).pipe(Effect.map((copy) => copy.lost.length > 0)),
      ),
      // One that can't be looked at might.
      Effect.orElseSucceed(() => true),
      Effect.provide(NodeServices.layer),
    ),
  );

/** A name as a permission resource shows it, with control characters escaped and no wildcards. */
export const clean = (name: string) => (/\p{Cc}/u.test(name) ? JSON.stringify(name) : name).replaceAll(/[*?]/g, "_");

/** The losses as a permission resource shows them. */
export const describeLost = (lost: readonly string[]) => {
  const names = lost.slice(0, 10).map(clean);
  const more = lost.length - names.length;

  return `would lose ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};

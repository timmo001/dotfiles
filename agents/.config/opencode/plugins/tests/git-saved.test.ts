// oxlint-disable timmo-effect/prefer-platform-services -- these drive real git repositories and files directly
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { markAgentMade } from "../lib/cli-tools/agent-worktrees";
import { gitNamespace } from "../lib/cli-tools/git";

let root: string;
let repo: string;

const sh = (command: string, cwd = repo) => {
  const run = Bun.spawnSync(["sh", "-c", command], { cwd, env: process.env });

  if (run.exitCode !== 0) throw new Error(`${command}\n${run.stderr.toString()}`);

  return run.stdout.toString().trim();
};

const call = async (name: string, input: Record<string, string | boolean | string[]>) => {
  const tool = gitNamespace.tools.find((entry) => entry.name === name);

  if (tool === undefined) throw new Error(name);

  return Effect.runPromise(tool.prepare(input, { directory: repo, sessionID: "test" }));
};

/** Run a call and the command its result gives, after git has collected all the garbage it can. */
/** The message `promise` rejects with. Bun types `.rejects` here as nothing to await. */
const refusal = (promise: Promise<unknown>) =>
  promise.then(
    () => "",
    (error: Error) => error.message,
  );

const discardAndRecover = async (name: string, input: Record<string, string | boolean | string[]>) => {
  const prepared = await call(name, input);

  expect(prepared.permission).toBeUndefined();

  const output = String(await Effect.runPromise(prepared.run));
  const recover = /Get it back until \S+ with: (.+)/.exec(output)?.[1];

  expect(recover).toBeDefined();
  sh("git reflog expire --expire=now --all && git gc --quiet --prune=now");

  return () => sh(recover ?? "false", root);
};

const bytes = (path: string) => readFile(path);

const identity = [
  "GIT_CONFIG_GLOBAL",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
] as const;

const saved = identity.map((name) => [name, process.env[name]] as const);

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "git-saved-test-"));
  repo = join(root, "repo");
  await mkdir(repo);
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@localhost",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@localhost",
  });
  sh("git init --quiet --initial-branch=main");
  await writeFile(join(repo, ".gitignore"), ".env\n*.db\nnode_modules/\n");
  await writeFile(join(repo, ".gitattributes"), "*.txt text eol=crlf\n");
  await writeFile(join(repo, "file.txt"), "one\n");
  await writeFile(join(repo, "gone.md"), "gone\n");
  sh("git add . && git commit --quiet -m first");
});

afterEach(async () => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  await rm(root, { recursive: true, force: true });
});

test("a removed worktree comes back byte for byte", async () => {
  const tree = join(root, "a tree");
  sh(`git worktree add --quiet -b work '${tree}'`);
  markAgentMade(tree);
  await writeFile(join(tree, "file.txt"), "staged\n");
  sh("git add file.txt", tree);
  await writeFile(join(tree, "file.txt"), "changed\nmixed\r\n");
  await writeFile(join(tree, "new.bin"), new Uint8Array([0, 13, 10, 255, 10]));
  sh("rm gone.md && ln -s new.bin link", tree);
  await mkdir(join(tree, "node_modules"));
  await writeFile(join(tree, "node_modules", "x.db"), "cache");
  const hook = join(repo, ".git", "hooks", "reference-transaction");
  await writeFile(hook, `#!/bin/sh\ntouch '${join(root, "hooked")}'\n`, { mode: 0o755 });
  const before = sh("git status --porcelain", tree);
  const index = sh("git rev-parse --path-format=absolute --git-path index", tree);
  const untouched = await bytes(index);
  const prepared = await call("worktree_remove", { path: tree, force: true });

  expect(prepared.resource).toBe(`agent ${tree}`);
  expect(await bytes(index)).toEqual(untouched);
  expect(sh("git status --porcelain", tree)).toBe(before);
  expect(await Bun.file(join(root, "hooked")).exists()).toBe(false);
  await rm(hook);

  const recover = await discardAndRecover("worktree_remove", { path: tree, force: true });

  expect(await Bun.file(join(tree, "file.txt")).exists()).toBe(false);
  recover();

  expect(await bytes(join(tree, "file.txt"))).toEqual(Buffer.from("changed\nmixed\r\n"));
  expect(await bytes(join(tree, "new.bin"))).toEqual(Buffer.from([0, 13, 10, 255, 10]));
  expect(sh("readlink link", tree)).toBe("new.bin");
  expect(sh("git status --porcelain", tree)).toBe(before);
  expect(sh("git show :file.txt", tree)).toBe("staged");
  expect(sh("git branch --show-current", tree)).toBe("work");
});

test("a force deleted branch comes back", async () => {
  sh("git switch --quiet -c side && echo side > side.md && git add side.md && git commit --quiet -m side");
  const sha = sh("git rev-parse HEAD");
  sh("git switch --quiet main");

  const recover = await discardAndRecover("branch_delete", { branch: "side", force: true });

  recover();
  expect(sh("git rev-parse side")).toBe(sha);
});

test("a dropped stash goes back on the list", async () => {
  await writeFile(join(repo, "file.txt"), "stashed\r\n");
  sh("git stash push --quiet -m 'keep me'");
  const sha = sh("git rev-parse stash@{0}");

  const recover = await discardAndRecover("stash_drop", {});

  expect(sh("git stash list")).toBe("");
  recover();
  expect(sh("git rev-parse stash@{0}")).toBe(sha);
  expect(sh("git stash list")).toContain("keep me");
});

test("restored files come back byte for byte", async () => {
  await writeFile(join(repo, "file.txt"), "staged\n");
  sh("git add file.txt");
  await writeFile(join(repo, "file.txt"), "changed\n");
  await writeFile(join(repo, "gone.md"), "edited\n");

  const recover = await discardAndRecover("restore", { paths: ["."], both: true });

  expect(await bytes(join(repo, "gone.md"))).toEqual(Buffer.from("gone\n"));
  recover();
  expect(await bytes(join(repo, "file.txt"))).toEqual(Buffer.from("changed\n"));
  expect(await bytes(join(repo, "gone.md"))).toEqual(Buffer.from("edited\n"));
  expect(sh("git show :file.txt")).toBe("staged");
});

test("restoring from a revision copies the untracked file it overwrites", async () => {
  sh("git rm --quiet gone.md && git commit --quiet -m removed");
  await writeFile(join(repo, "gone.md"), "untracked\n");

  const recover = await discardAndRecover("restore", { paths: ["gone.md"], source: "HEAD~1" });

  recover();
  expect(await bytes(join(repo, "gone.md"))).toEqual(Buffer.from("untracked\n"));
});

test("ignored files that aren't build output, and large files, ask", async () => {
  const tree = join(root, "tree");
  sh(`git worktree add --quiet --detach '${tree}'`);
  await mkdir(join(tree, "config", "node_modules"), { recursive: true });
  await writeFile(join(tree, "config", ".env"), "secret");
  await writeFile(join(tree, "config", "node_modules", "a.db"), "cache");
  await writeFile(join(tree, "app.db"), "data");
  await writeFile(join(tree, "big"), "");
  await truncate(join(tree, "big"), 60 * 1024 * 1024);

  const input = { path: tree, force: true };

  expect(await refusal(call("worktree_remove", input))).toContain('["app.db","config/.env","big"]');
  expect(await refusal(call("worktree_remove", { ...input, lose: ["app.db", "config/.env"] }))).toContain("Nothing was removed");

  const lose = ["app.db", "config/.env", "big"];
  const prepared = await call("worktree_remove", { ...input, lose });

  expect(prepared.permission).toEqual({ namespace: "git", tool: "discard", alwaysAsk: true });
  expect(prepared.resource).toBe(`worktree_remove other ${tree} would lose app.db, config/.env, big (60 MB, too large to copy)`);
  expect((await stat(join(tree, "app.db"))).isFile()).toBe(true);

  await writeFile(join(tree, "new.db"), "since");
  expect(await refusal(call("worktree_remove", { ...input, lose }))).toContain("new.db");
  expect(await refusal(Effect.runPromise(prepared.run))).toContain("changed after it was checked");
});

test("work changed after the copy is left alone", async () => {
  await writeFile(join(repo, "file.txt"), "first\n");
  const prepared = await call("restore", { paths: ["file.txt"] });
  await writeFile(join(repo, "file.txt"), "second\n");

  const stale = await Effect.runPromise(prepared.run).catch(String);

  expect(stale).toContain("changed after it was checked");
  expect(await bytes(join(repo, "file.txt"))).toEqual(Buffer.from("second\n"));
});

test("copies older than 30 days go, and newer ones stay", async () => {
  sh("git update-ref refs/dot/saved/20000101T000000000Z-branch-old HEAD");
  sh("git branch side");
  await Effect.runPromise((await call("branch_delete", { branch: "side", force: true })).run);

  expect(sh("git for-each-ref --format='%(refname)' refs/dot")).toMatch(/^refs\/dot\/saved\/\d+T\d+Z-branch-side-\w+$/);
});

test("restoring before the first commit asks", async () => {
  const empty = join(root, "empty");
  sh(`git init --quiet '${empty}' && echo staged > '${empty}/f' && git -C '${empty}' add f && echo edited > '${empty}/f'`);

  const prepared = await call("restore", { directory: empty, paths: ["f"] });

  expect(prepared.resource).toContain("would lose uncommitted work");
});

test("a file name that isn't UTF-8 asks", async () => {
  const tree = join(root, "tree");
  sh(`git worktree add --quiet --detach '${tree}'`);
  sh(`echo data > "$(printf 'bad\\377name')"`, tree);
  await writeFile(join(tree, "file.txt"), "changed\n");

  const prepared = await call("worktree_remove", { path: tree, force: true });

  expect(prepared.resource).toContain("isn't valid UTF-8");
});

test("removing without force copies an unreferenced commit, stops at ignored files and refuses changes", async () => {
  const tree = join(root, "tree");
  sh(`git worktree add --quiet --detach '${tree}'`);
  markAgentMade(tree);
  sh("echo side > side.md && git add side.md && git commit --quiet -m side", tree);
  const sha = sh("git rev-parse HEAD", tree);
  await mkdir(join(tree, "build", "nested"), { recursive: true });
  await writeFile(join(tree, "build", ".env"), "secret");
  await writeFile(join(tree, "build", "out.js"), "built");
  sh("git init --quiet build/nested", tree);
  await writeFile(join(repo, ".git", "info", "exclude"), "build/\n");

  expect(await refusal(call("worktree_remove", { path: tree }))).toContain('["build/.env","build/nested/"]');

  const asked = await call("worktree_remove", { path: tree, lose: ["build/.env", "build/nested/"] });

  // The repository in `build/` isn't the agents', so losing it is judged like anything of the user's.
  expect(asked.permission).toEqual({ namespace: "git", tool: "discard", alwaysAsk: true });
  expect(asked.resource).toBe(`worktree_remove other ${tree} would lose build/.env, build/nested/`);
  await rm(join(tree, "build"), { recursive: true });
  await writeFile(join(tree, "file.txt"), "changed\n");
  expect(await refusal(call("worktree_remove", { path: tree }))).toContain("modified");
  sh("git checkout --quiet file.txt", tree);

  const recover = await discardAndRecover("worktree_remove", { path: tree });

  recover();
  expect(sh("git rev-parse HEAD", tree)).toBe(sha);
});

test("a removed worktree comes back with its renames, without its branch", async () => {
  const tree = join(root, "tree");
  sh(`git worktree add --quiet -b work '${tree}'`);
  markAgentMade(tree);
  sh("git mv gone.md moved.md && echo more >> moved.md", tree);
  const before = sh("git status --porcelain", tree);

  const recover = await discardAndRecover("worktree_remove", { path: tree, force: true });

  sh("git branch -D work");
  recover();
  expect(sh("git status --porcelain", tree)).toBe(before);
  expect(await bytes(join(tree, "moved.md"))).toEqual(Buffer.from("gone\nmore\n"));
  expect(await bytes(join(tree, "file.txt"))).toEqual(Buffer.from("one\r\n"));
});

test("a removed worktree's unchanged and staged files come back with their line endings and filters", async () => {
  const tree = join(root, "tree");
  sh("git config filter.upper.clean 'tr A-Z a-z' && git config filter.upper.smudge 'tr a-z A-Z'");
  await writeFile(join(repo, ".gitattributes"), "*.txt text eol=crlf\n*.up filter=upper\n");
  await writeFile(join(repo, "kept.up"), "KEPT\n");
  sh("git add . && git commit --quiet -m filters");
  sh(`git worktree add --quiet -b work '${tree}'`);
  markAgentMade(tree);
  await writeFile(join(tree, "staged.txt"), "staged\r\n");
  await writeFile(join(tree, "staged.up"), "STAGED\n");
  sh("git add .", tree);

  const files = ["file.txt", "kept.up", "staged.txt", "staged.up"];
  const contents = () => Promise.all(files.map((file) => readFile(join(tree, file), "utf8")));
  const before = sh("git status --porcelain", tree);

  // Nothing but staged work, then the same with files only the working tree holds, one named like a pattern.
  (await discardAndRecover("worktree_remove", { path: tree, force: true }))();
  expect(await contents()).toEqual(["one\r\n", "KEPT\n", "staged\r\n", "STAGED\n"]);
  expect(sh("git status --porcelain", tree)).toBe(before);

  await writeFile(join(tree, "*.txt"), "raw\nmixed\r\n");
  await rm(join(tree, "gone.md"));
  const mixed = sh("git status --porcelain", tree);

  (await discardAndRecover("worktree_remove", { path: tree, force: true }))();
  expect(await contents()).toEqual(["one\r\n", "KEPT\n", "staged\r\n", "STAGED\n"]);
  expect(await bytes(join(tree, "*.txt"))).toEqual(Buffer.from("raw\nmixed\r\n"));
  expect(sh("git status --porcelain", tree)).toBe(mixed);
});

test("a removed worktree comes back with its files outside a sparse checkout", async () => {
  const tree = join(root, "tree");
  await mkdir(join(repo, "out"));
  await writeFile(join(repo, "out", "kept.md"), "kept\n");
  await writeFile(join(repo, "out", "unused.md"), "unused\n");
  sh("git add . && git commit --quiet -m out && git sparse-checkout set --no-cone '/*' '!/out/'");
  sh(`git worktree add --quiet -b work '${tree}'`);
  markAgentMade(tree);
  await mkdir(join(tree, "out"));
  await writeFile(join(tree, "out", "kept.md"), "changed\n");
  await writeFile(join(tree, "out", "new.md"), "new\n");
  await writeFile(join(tree, "out", "staged.md"), "staged\n");
  sh("git add --sparse out/staged.md", tree);
  const before = sh("git status --porcelain", tree);

  (await discardAndRecover("worktree_remove", { path: tree, force: true }))();
  expect(await bytes(join(tree, "out", "kept.md"))).toEqual(Buffer.from("changed\n"));
  expect(await bytes(join(tree, "out", "new.md"))).toEqual(Buffer.from("new\n"));
  expect(await bytes(join(tree, "out", "staged.md"))).toEqual(Buffer.from("staged\n"));
  expect(await refusal(stat(join(tree, "out", "unused.md")))).toContain("ENOENT");
  expect(sh("git status --porcelain", tree)).toBe(before);
});

test("a filter that fails doesn't stop a removed worktree coming back", async () => {
  const tree = join(root, "tree");
  sh("git config filter.f.clean cat && git config filter.f.smudge cat && git config filter.f.required true");
  await writeFile(join(repo, ".gitattributes"), "*.txt text eol=crlf\n*.f filter=f\n");
  sh("git add . && git commit --quiet -m filter");
  sh(`git worktree add --quiet -b work '${tree}'`);
  markAgentMade(tree);
  await writeFile(join(tree, "staged.f"), "staged\n");
  sh("git add staged.f", tree);
  await writeFile(join(tree, "loose.md"), "loose\n");
  const before = sh("git status --porcelain", tree);

  const recover = await discardAndRecover("worktree_remove", { path: tree, force: true });

  sh("git config filter.f.smudge false");
  recover();
  expect(await bytes(join(tree, "staged.f"))).toEqual(Buffer.from("staged\n"));
  expect(await bytes(join(tree, "loose.md"))).toEqual(Buffer.from("loose\n"));
  expect(await bytes(join(tree, "file.txt"))).toEqual(Buffer.from("one\r\n"));
  expect(sh("git status --porcelain", tree)).toBe(before);
});

test("unstaging keeps a staged version the file no longer holds", async () => {
  await writeFile(join(repo, "gone.md"), "staged\n");
  sh("git add gone.md");
  await writeFile(join(repo, "gone.md"), "later\n");

  const recover = await discardAndRecover("restore", { paths: ["gone.md"], staged: true });

  recover();
  expect(sh("git show :gone.md")).toBe("staged");
  expect(await bytes(join(repo, "gone.md"))).toEqual(Buffer.from("later\n"));
});

test("a file restored mid rebase comes back with its conflict, and every side is kept", async () => {
  sh("git checkout --quiet -b work && echo theirs > gone.md && git commit --quiet -am theirs");
  sh("git checkout --quiet main && echo ours > gone.md && git commit --quiet -am ours && git checkout --quiet work");
  sh("git rebase main >/dev/null 2>&1 || true");

  const conflict = await bytes(join(repo, "gone.md"));
  const recover = await discardAndRecover("restore", { paths: ["gone.md"], both: true });

  expect(String(await bytes(join(repo, "gone.md")))).toBe("ours\n");
  expect(sh("git status --porcelain")).toBe("");
  recover();
  expect(String(conflict)).toContain("<<<<<<<");
  expect(await bytes(join(repo, "gone.md"))).toEqual(conflict);
  expect(sh("git status --porcelain")).toBe("M gone.md");

  const ref = sh("git for-each-ref --format='%(refname)' refs/dot/saved/");

  expect(["1", "2", "3"].map((stage) => sh(`git show '${ref}^3:${stage}/gone.md'`))).toEqual(["gone", "ours", "theirs"]);
});

test("unstaging a file in conflict keeps every side, also one we deleted", async () => {
  sh("git checkout --quiet -b work && echo theirs > gone.md && echo theirs > file.txt && git commit --quiet -am theirs");
  sh("git checkout --quiet main && git rm --quiet gone.md && echo ours > file.txt && git commit --quiet -am ours");
  sh("git merge work >/dev/null 2>&1 || true");

  const recover = await discardAndRecover("restore", { paths: ["gone.md", "file.txt"], staged: true, source: "HEAD~1" });

  expect(sh("git ls-files -u")).toBe("");
  recover();
  expect(sh("git show :file.txt")).toBe("ours");
  expect(sh("git show :gone.md")).toBe("theirs");

  const ref = sh("git for-each-ref --format='%(refname)' refs/dot/saved/");

  expect(sh(`git ls-tree -r --name-only '${ref}^2'`).split("\n")).toEqual([
    "1/file.txt",
    "1/gone.md",
    "2/file.txt",
    "3/file.txt",
    "3/gone.md",
  ]);
});

test("a worktree mid merge asks", async () => {
  const tree = join(root, "tree");
  sh(`git worktree add --quiet -b work '${tree}'`);
  sh("echo theirs > gone.md && git commit --quiet -am theirs");
  sh("echo ours > gone.md && git commit --quiet -am ours", tree);
  sh("git merge main >/dev/null 2>&1 || true", tree);

  const lose = ["the merge in progress", "unresolved conflicts"];
  const prepared = await call("worktree_remove", { path: "tree", force: true, lose });

  expect(prepared.resource).toContain("would lose the merge in progress, unresolved conflicts");
});

// oxlint-disable timmo-effect/prefer-platform-services -- these drive real git repositories and files directly
import { afterEach, beforeEach, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { agentMade, markAgentMade, markMovedAsTheirs, newWorktrees, worktreeChange } from "../lib/cli-tools/agent-worktrees";
import { gitNamespace } from "../lib/cli-tools/git";
import { removalLoses } from "../lib/cli-tools/git-saved";
import { judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

let root: string;
let repo: string;
let theirs: string;
let scratch: string;

const sh = (command: string, cwd = repo) => {
  const run = Bun.spawnSync(["sh", "-c", command], { cwd, env: process.env });

  if (run.exitCode !== 0) throw new Error(`${command}\n${run.stderr.toString()}`);

  return run.stdout.toString().trim();
};

const call = (name: string, input: Record<string, string | boolean | string[]>) => {
  const tool = gitNamespace.tools.find((entry) => entry.name === name);

  if (tool === undefined) throw new Error(name);

  return Effect.runPromise(tool.prepare(input, { directory: repo, sessionID: "test" }));
};

const variables = [
  "HOME",
  "GIT_CONFIG_GLOBAL",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
] as const;

const saved = variables.map((name) => [name, process.env[name]] as const);

/** A worktree on a new branch, outside the folders agents work in unless `path` says otherwise. */
const add = (path: string) => {
  sh(`git worktree add --quiet -b 'b-${crypto.randomUUID()}' '${path}'`);

  return path;
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "agent-worktrees-test-")));
  repo = join(root, "repo");
  scratch = join(root, ".cache", "agent-scratch");
  await mkdir(repo);
  await mkdir(scratch, { recursive: true });
  Object.assign(process.env, {
    HOME: root,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_AUTHOR_NAME: "test",
    GIT_AUTHOR_EMAIL: "test@localhost",
    GIT_COMMITTER_NAME: "test",
    GIT_COMMITTER_EMAIL: "test@localhost",
  });
  sh("git init --quiet --initial-branch=main");
  await writeFile(join(repo, "file.txt"), "one\n");
  sh("git add . && git commit --quiet -m first");
  theirs = add(join(root, "theirs"));
});

afterEach(async () => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  await rm(root, { recursive: true, force: true });
});

test("a folder or a mark makes a worktree an agent's, and nothing that only looks like one does", async () => {
  const inside = add(join(scratch, "inside"));
  const marked = add(join(root, "marked"));
  markAgentMade(marked);

  expect(agentMade(inside)).toBe(true);
  expect(agentMade(marked)).toBe(true);
  expect(agentMade(theirs)).toBe(false);
  expect(agentMade(repo)).toBe(false);
  expect(agentMade(add(join(root, ".cache", "agent-scratch-not", "x")))).toBe(false);

  await symlink(theirs, join(scratch, "link"));
  expect(agentMade(join(scratch, "link"))).toBe(false);
  expect(agentMade(`${scratch}/../../theirs/`)).toBe(false);

  await cp(join(repo, ".git", "worktrees", "marked", "made-by-agent"), join(repo, ".git", "worktrees", "theirs", "made-by-agent"));
  expect(agentMade(theirs)).toBe(false);

  // One agents didn't make inside one they did would go with it.
  add(join(inside, "nested-own"));
  expect(agentMade(inside)).toBe(true);
  add(join(root, "outer"));
  markAgentMade(join(root, "outer"));
  add(join(root, "outer", "nested"));
  expect(agentMade(join(root, "outer"))).toBe(false);
});

const change = (line: string) => worktreeChange(line, repo, removalLoses);
const nothing = { losing: [], moved: [] };

test("a shell line is read for which removals lose something", async () => {
  const inside = add(join(scratch, "inside"));
  await writeFile(join(repo, ".git", "info", "exclude"), "*.db\n");
  await writeFile(join(inside, "a.db"), "data");

  // Nothing of an agent's counts, and nothing that git keeps or refuses.
  for (const line of [
    `git worktree remove '${inside}'`,
    `cd ${scratch} && git -C ${repo} worktree remove ${inside}/ 2>&1`,
    "git worktree remove inside",
    `git worktree remove ${theirs}`,
    `git worktree remove ${repo}`,
    "git worktree remove /nowhere",
  ])
    expect(await change(line)).toEqual(nothing);

  await writeFile(join(theirs, "file.txt"), "changed\n");
  expect(await change(`git worktree remove ${theirs}`)).toEqual(nothing);
  sh("git checkout --quiet file.txt", theirs);

  await writeFile(join(theirs, "a.db"), "data");
  expect(await change(`git worktree remove ${inside}; git worktree remove -- ${theirs}`)).toEqual({ losing: [theirs], moved: [] });

  for (const line of [
    `git worktree remove --force ${inside}`,
    `git worktree remove -ff ${inside}`,
    `git worktree remove --forc ${inside}`,
    `d=${inside} && git worktree remove "$d"`,
    `git worktree remove ${scratch}/../../theirs`,
    `git worktree remove ${inside} ${theirs}`,
    `bash -c 'git worktree remove ${inside}'`,
    `GIT_DIR=x git worktree remove ${inside}`,
  ])
    expect(await change(line)).toHaveProperty("refusal");
});

test("a worktree moved among the agents' stays judged as before", async () => {
  const other = add(join(root, "other"));

  await markMovedAsTheirs(`git worktree move ${theirs} ${scratch}/moved`, repo);
  sh(`git worktree move '${theirs}' '${scratch}/moved'`);
  expect(agentMade(join(scratch, "moved"))).toBe(false);

  sh(`mv '${other}' '${scratch}/by-hand'`);
  await markMovedAsTheirs(`git worktree repair ${scratch}/by-hand`, repo);
  sh(`git worktree repair '${scratch}/by-hand'`);
  expect(agentMade(join(scratch, "by-hand"))).toBe(false);
});

test("a shell removal only asks when something would be lost", async () => {
  await writeFile(join(repo, ".git", "info", "exclude"), "*.db\n");

  const judge = async (line: string) =>
    (
      await judgeShell({
        resources: [line],
        line,
        directory: repo,
        incoming: "allow",
        rules: [{ action: "shell", resource: "*", effect: "allow" }],
        loses: removalLoses,
        parser: loadParser(),
      })
    ).effect;

  expect(await judge(`git worktree remove ${theirs}`)).toBe("allow");
  expect(await judge(`ssh host git worktree remove -f ${theirs}`)).toBe("allow");
  expect(await judge(`ssh host true && git worktree remove -f ${theirs}`)).toBe("deny");

  await writeFile(join(theirs, "a.db"), "data");
  expect(await judge(`git worktree remove ${theirs}`)).toBe("ask");
});

test("commits only the worktree names are kept by the tool and refused in the shell", async () => {
  const tree = join(scratch, "detached");
  sh(`git worktree add --quiet --detach '${tree}'`);
  sh("echo a > a && git add a && git commit --quiet -m passed-over", tree);
  const passed = sh("git rev-parse HEAD", tree);
  sh("git reset --quiet --hard HEAD~1", tree);

  expect(await change(`git worktree remove ${tree}`)).toHaveProperty("refusal");

  const prepared = await call("worktree_remove", { path: tree });

  expect(prepared.permission).toBeUndefined();
  expect(String(await Effect.runPromise(prepared.run))).toContain(passed);
  sh("git reflog expire --expire=now --all && git gc --quiet --prune=now");
  expect(sh(`git cat-file -t ${passed}`)).toBe("commit");
});

test("the tool asks only when a worktree agents didn't make would lose something", async () => {
  const clean = await call("worktree_remove", { path: theirs });

  expect(clean.permission).toBeUndefined();
  expect(clean.resource).toBe(`other ${theirs}`);

  await writeFile(join(repo, ".git", "info", "exclude"), "*.db\n");
  await writeFile(join(theirs, "a.db"), "data");
  const asked = await call("worktree_remove", { path: theirs, lose: ["a.db"] });

  expect(asked.permission).toEqual({ namespace: "git", tool: "discard", alwaysAsk: true });
  expect(asked.resource).toBe(`worktree_remove other ${theirs} would lose a.db`);
});

test("the tool marks the worktrees it adds", async () => {
  const made = join(root, "made");
  const adding = await call("worktree_add", { path: made, detach: true });
  await Effect.runPromise(adding.run);

  expect((await call("worktree_remove", { path: made })).resource).toBe(`agent ${made}`);
});

test("only the worktrees a line is about to make are picked out", () => {
  expect(newWorktrees(`git worktree add ${root}/new -b new && ls`, repo)).toEqual([join(root, "new")]);
  expect(newWorktrees("cd .. && git -C repo worktree add --detach ../up 2>&1 | tail", repo)).toEqual([join(root, "up")]);
  expect(newWorktrees(`git worktree add ${theirs}`, repo)).toEqual([]);
});

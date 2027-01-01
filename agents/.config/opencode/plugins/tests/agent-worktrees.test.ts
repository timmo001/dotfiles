// oxlint-disable timmo-effect/prefer-platform-services -- these drive real git repositories and files directly
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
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
  "PATH",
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
  // A here-document is the remote command's input, unless what is in it runs here.
  expect(await judge("ssh host 'bash -s' <<'EOF'\ncd ~/repo\ngit worktree remove ~/wt\nEOF")).toBe("allow");
  expect(await judge("ssh host 'bash -s' <<EOF\n$(git worktree remove -f ~/wt)\nEOF")).toBe("deny");

  await writeFile(join(theirs, "a.db"), "data");
  expect(await judge(`git worktree remove ${theirs}`)).toBe("deny");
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

  // Past the values options take, and past `--`.
  for (const before of ["-fb new", "-qB new", "--reas why --lock", "-f --", "'--end-of-options'"])
    expect(newWorktrees(`git worktree add ${before} ${root}/new main`, repo)).toEqual([join(root, "new")]);
});

/** `<root>/link` leads to `<root>/deep/er`, so `link/..` is `<root>/deep` and not `<root>`. */
const linkDown = async () => {
  await mkdir(join(root, "deep", "er"), { recursive: true });
  await symlink(join(root, "deep", "er"), join(root, "link"));
};

test("a move is judged by where the worktree ends up", async () => {
  await linkDown();
  await symlink(scratch, join(root, "to-scratch"));
  await mkdir(join(repo, "sub"));
  await symlink(join(root, ".cache"), join(root, "deep", "cache"));

  for (const [name, line] of [
    ["into-folder", (from: string) => `git worktree move ${from} ${scratch}`],
    ["through-link", (from: string) => `git worktree move ${from} ${root}/to-scratch/`],
    ["up-from-link", (from: string) => `git worktree move ${from} ${root}/link/../cache/agent-scratch`],
    ["from-c", (from: string) => `git -C ${root}/link/../../repo worktree move ${from} ../.cache/agent-scratch`],
    ["from-sub", (from: string) => `git -C sub worktree move ${from} ../../.cache/agent-scratch`],
    ["up-source", (from: string) => `git worktree move ../${from.slice(root.length + 1)} ${scratch}`],
  ] as const) {
    const from = add(join(root, name));

    await markMovedAsTheirs(line(from), repo);
    sh(line(from));
    expect(sh("git worktree list")).toContain(`${scratch}/${name} `);
    expect(agentMade(join(scratch, name))).toBe(false);
  }

  // Under a name of its own, in a folder that's already there but isn't an agents' one.
  const elsewhere = add(join(root, "elsewhere"));
  expect(await change(`git worktree move ${elsewhere} ${root}/deep`)).toEqual(nothing);
});

test("a line that moves a worktree does nothing else to worktrees after it", async () => {
  for (const line of [
    `git worktree move ${theirs} ${root}/next && git worktree remove ${root}/next`,
    `git worktree move ${theirs} ${root}/next && git worktree move ${root}/next ${scratch}`,
    `git worktree move ${theirs} ${root}/next; git worktree add ${root}/next`,
    `git worktree add ${root}/next && git worktree move ${root}/next ${scratch}`,
  ])
    expect(await change(line)).toHaveProperty("refusal");
});

test("a path after `--` is a path, even one spelt like an option before it", async () => {
  const pad = add(join(scratch, "pad"));
  await writeFile(join(repo, ".git", "info", "exclude"), "*.db\n");
  await writeFile(join(theirs, "a.db"), "data");

  const line = `git -C ${pad} worktree move -f -- ${theirs} -f`;
  await markMovedAsTheirs(line, repo);
  sh(line);

  expect(agentMade(join(pad, "-f"))).toBe(false);
  expect(await change(`git worktree remove ${pad}/-f`)).toEqual({ losing: [join(pad, "-f")], moved: [] });
});

test("a move whose paths can't be worked out is refused", async () => {
  for (const line of [
    `git worktree move ${theirs}`,
    `git worktree move -f -- ${theirs}`,
    `git worktree move ${theirs} ~nobody/here`,
    `git worktree move ~nobody/theirs ${scratch}`,
  ])
    expect(await change(line)).toHaveProperty("refusal");
});

test("a repair is refused where only git can tell where the worktree was", async () => {
  sh(`mv '${theirs}' '${scratch}/by-hand'`);
  await writeFile(join(scratch, "by-hand", ".git"), `gitdir: ${root}/gone/.git/worktrees/theirs\n`);
  const line = `git worktree repair ${scratch}/by-hand`;

  expect(await change(line)).toHaveProperty("refusal");

  sh(line);
  expect(sh("git worktree list")).toContain(`${scratch}/by-hand `);
});

test("a repair from below a worktree's top is for the whole worktree", async () => {
  sh(`mv '${theirs}' '${scratch}/by-hand'`);
  await mkdir(join(scratch, "by-hand", "sub"));

  const line = `git -C ${scratch}/by-hand/sub worktree repair`;
  await markMovedAsTheirs(line, repo);
  sh(line);

  expect(agentMade(join(scratch, "by-hand"))).toBe(false);
});

/** A marked agents' worktree outside the folders agents work in, ignoring what each test puts inside. */
const markedOuter = async () => {
  const outer = add(join(root, "outer"));
  markAgentMade(outer);
  await writeFile(join(repo, ".git", "info", "exclude"), "held/\nnode_modules/\n");

  return outer;
};

/** A second repository, and a worktree of it at `path`. */
const otherWorktree = (path: string) => {
  const other = join(root, "other-repo");

  if (!existsSync(other))
    sh(`git init --quiet --initial-branch=main '${other}' && git -C '${other}' commit --quiet --allow-empty -m first`);

  sh(`git -C '${other}' worktree add --quiet -b 'b-${crypto.randomUUID()}' '${path}'`);
};

test("another repository inside an agents' worktree counts as something to lose", async () => {
  const outer = await markedOuter();
  const losing = { losing: [outer], moved: [] };

  for (const [name, make] of [
    ["held/a/b/worktree", otherWorktree],
    ["held/a/clone", (path: string) => sh(`git init --quiet '${path}'`)],
    ["held/a/bare.git", (path: string) => sh(`git init --quiet --bare '${path}'`)],
    ["untracked/clone", (path: string) => sh(`git init --quiet '${path}'`)],
    ["held/build/clone", (path: string) => sh(`git init --quiet '${path}'`)],
  ] as const) {
    make(join(outer, name));

    expect(await change(`git worktree remove ${outer}`)).toEqual(losing);

    // An untracked one has git refuse, so only forced is there anything to lose. A bare one's files are each named.
    const refused = await call("worktree_remove", { path: outer, force: true }).then(
      () => "",
      (error: Error) => error.message,
    );

    const lose: string[] = JSON.parse(refused.slice(refused.indexOf("exactly these: ") + "exactly these: ".length));
    expect(lose).toContain(`${name}/`);

    const asked = await call("worktree_remove", { path: outer, force: true, lose });

    expect(asked.permission).toEqual({ namespace: "git", tool: "discard", alwaysAsk: true });
    expect(asked.resource).toContain(`worktree_remove other ${outer} would lose `);

    await rm(join(outer, name.split("/")[0] ?? ""), { recursive: true });
  }

  otherWorktree(join(outer, "held", "inner"));
  expect(await call("worktree_remove", { path: outer }).then(String, (error: Error) => error.message)).toContain('["held/inner/"]');
});

test("repositories in build output and agents' own don't make a removal ask", async () => {
  const outer = await markedOuter();
  sh(`git init --quiet '${join(outer, "node_modules", "dependency")}'`);

  expect(await change(`git worktree remove ${outer}`)).toEqual(nothing);
  expect((await call("worktree_remove", { path: outer })).resource).toBe(`agent ${outer}`);

  // Inside a folder agents work in, what's inside is theirs too, unless it was moved there.
  const inside = add(join(scratch, "inside"));
  sh(`git init --quiet '${join(inside, "held", "clone")}'`);
  otherWorktree(join(inside, "held", "worktree"));

  expect(await change(`git worktree remove ${inside}`)).toEqual(nothing);

  await markMovedAsTheirs(`git worktree move ${theirs} ${inside}/held`, repo);
  sh(`git worktree move '${theirs}' '${inside}/held'`);

  expect(await change(`git worktree remove ${inside}`)).toEqual({ losing: [inside], moved: [] });
});

test("what an agents' worktree holds still counts once it's moved among the agents'", async () => {
  const outer = await markedOuter();
  sh(`git init --quiet '${join(outer, "held", "clone")}'`);

  const line = `git worktree move ${outer} ${scratch}`;
  await markMovedAsTheirs(line, repo);
  sh(line);

  const at = join(scratch, "outer");

  expect(await change(`git worktree remove ${at}`)).toEqual({ losing: [at], moved: [] });
});

/** A `git` first on the path that does `instead` when asked `question`, and is git for everything else. */
const gitThatFails = async (question: string, instead: string) => {
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(
    join(bin, "git"),
    `#!/bin/sh\ncase "$*" in *'${question}'*) ${instead} ;; esac\nPATH='${process.env.PATH}' exec git "$@"\n`,
    { mode: 0o755 },
  );
  process.env.PATH = `${bin}:${process.env.PATH}`;
};

const untrust = async (line: string, directory: string) => {
  const ask = (action: string) => ({ action, resource: "mise trust *", effect: "ask" }) as const;

  const verdict = await judgeShell({
    resources: [line],
    line,
    directory,
    incoming: "ask",
    rules: [{ action: "*", resource: "*", effect: "allow" }, ask("shell"), ask("shell.listed")],
    parser: loadParser(),
  });

  return verdict.effect === "ask" || verdict.listed.length > 0 ? "asks" : "runs";
};

test("reads an untrust's worktree, its marker and its own settings", async () => {
  const marked = add(join(scratch, "marked"));
  const bare = add(join(scratch, "bare"));
  await writeFile(join(marked, "mise.toml"), "");
  await writeFile(join(theirs, "mise.toml"), "");

  expect(await untrust("mise trust --untrust", marked)).toBe("runs");
  expect(await untrust("mise trust --untrust", bare)).toBe("asks");
  expect(await untrust("mise trust --untrust", theirs)).toBe("asks");
  expect(await untrust(`mise trust --untrust ${theirs}`, marked)).toBe("asks");
  expect(await untrust(`MISE_CD=${theirs} mise trust --untrust`, marked)).toBe("asks");
});

const judgeRemoval = async (line: string) =>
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

/** Runs `checks` with every wait a twentieth as long, so one that waits git out doesn't take the full 30 seconds. */
const hurried = async (checks: () => Promise<void>) => {
  const wait = globalThis.setTimeout;
  const sooner = (run: () => void, ms = 0) => wait(run, ms / 20);

  const spy = spyOn(globalThis, "setTimeout").mockImplementation(Object.assign(sooner, wait));

  try {
    await checks();
  } finally {
    spy.mockRestore();
  }
};

for (const [how, instead] of [
  ["fails", "exit 1"],
  ["is too slow", "exec sleep 3"],
] as const) {
  // Each check waits git out, which is slow on purpose.
  test(`a removal or move by short name is refused when git's list of worktrees ${how}`, async () => {
    await gitThatFails("worktree list", instead);

    await hurried(async () => {
      expect(await change("git worktree remove theirs")).toHaveProperty("refusal");
      expect(await change(`git worktree move theirs ${scratch}/x`)).toHaveProperty("refusal");
      expect(await judgeRemoval("git worktree remove theirs")).toBe("deny");
    });
  }, 20_000);

  test(`a removal asks when git's answer about its commits ${how}`, async () => {
    await gitThatFails("log -g", instead);

    await hurried(async () => {
      expect(await change(`git worktree remove ${theirs}`)).toEqual({ ...nothing, unjudged: true });
      expect(await judgeRemoval(`git worktree remove ${theirs}`)).toBe("deny");
    });
  }, 20_000);
}

test("a move is still marked when git is slow", async () => {
  await gitThatFails("worktree list", "sleep 2");

  await markMovedAsTheirs(`git worktree move theirs ${scratch}/moved`, repo);
  sh(`git worktree move '${theirs}' '${scratch}/moved'`);

  expect(agentMade(join(scratch, "moved"))).toBe(false);
}, 20_000);

test("the tool marks what it adds where git puts it", async () => {
  await linkDown();
  const lexical = add(join(root, "up"));
  const adding = await call("worktree_add", { path: `${root}/link/../up`, detach: true });
  await Effect.runPromise(adding.run);

  expect(agentMade(join(root, "deep", "up"))).toBe(true);
  expect(agentMade(lexical)).toBe(false);
});

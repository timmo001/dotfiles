// oxlint-disable timmo-effect/prefer-platform-services -- these drive real git repositories and files directly
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateRules, type PermissionRule, strictest } from "../lib/cli-tools/permission-policy";
import { trustResource } from "../lib/cli-tools/own-trust";
import { judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const listedForms = ["mise trust *", "mise -C * trust *", "mise --cd * trust *", "mise -y trust *", "mise --yes trust *"];

const rules: PermissionRule[] = [
  { action: "*", resource: "*", effect: "allow" },
  ...["shell", "shell.listed"].flatMap((action): PermissionRule[] => [
    ...listedForms.map((resource): PermissionRule => ({ action, resource, effect: "ask" })),
    { action, resource: "mise trust --show*", effect: "allow" },
    { action, resource: "ha core restart*", effect: "ask" },
  ]),
];

const parser = loadParser();
const saved = { HOME: process.env.HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL };
let root = "";

const git = (directory: string, ...args: string[]) => {
  const result = Bun.spawnSync(["git", "-C", directory, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args]);

  if (!result.success) throw new Error(result.stderr.toString());
};

const at = (path: string) => join(root, path);

const repository = async (name: string, remotes: Record<string, string>) => {
  await mkdir(at(name), { recursive: true });
  git(at(name), "init", "--quiet");

  for (const [remote, url] of Object.entries(remotes)) git(at(name), "remote", "add", remote, url);

  await writeFile(at(`${name}/mise.toml`), "");

  return at(name);
};

const mine = "https://github.com/me/project.git";
const theirs = "git@github.com:them/project.git";

const owners = "[dot]\n\towner = Me\n\tfork = me/listed\n";

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "own-trust-")));
  process.env.HOME = at("home");
  process.env.GIT_CONFIG_GLOBAL = at("home/.gitconfig");
  await mkdir(at("home"));
  await writeFile(at("home/.gitconfig"), owners);

  await repository("own", { origin: mine });
  git(at("own"), "add", "mise.toml");
  git(at("own"), "commit", "--quiet", "-m", "x");
  git(at("own"), "worktree", "add", "--quiet", at("worktree"));
  await repository("fork", { origin: mine, upstream: theirs });
  await repository("theirs", { origin: theirs });
  await repository("elsewhere", { origin: "https://example.com/me/project" });
  await repository("local", { origin: at("own") });
  await repository("second", { origin: mine, other: theirs });
  await repository("unpublished", {});
  await mkdir(at("plain"));
  await writeFile(at("plain/mise.toml"), "");

  // Someone else's repository inside an own one, holding the settings.
  await repository("nested", { origin: mine });
  await rm(at("nested/mise.toml"));
  await repository("nested/.mise", { origin: theirs });
  await writeFile(at("nested/.mise/config.toml"), "");
  await repository("linked", { origin: mine });
  await symlink(at("theirs/mise.toml"), at("linked/mise.local.toml"));
  await symlink(at("theirs"), at("own-link-to-theirs"));
  await symlink(at("own"), at("theirs/link-to-own"));
  await repository("theirs/inner", { origin: mine });

  await mkdir(at("below"));
  await writeFile(at("below/mise.toml"), "");
  await repository("below/own", { origin: mine });

  // Folders named mise above a repository: mise's download cache, and ones that hold settings or tasks.
  for (const [name, inside] of [["cache", "bun/1.0"], ["set", ""], ["drop-in", "conf.d"], ["tasked", "tasks"]] as const) {
    await mkdir(at(`${name}/mise/${inside}`), { recursive: true });
    await repository(`${name}/own`, { origin: mine });
  }

  await writeFile(at("cache/mise/bun/1.0/config.toml"), "");
  await symlink(at("missing.toml"), at("set/mise/config.toml"));
  await writeFile(at("drop-in/mise/conf.d/a.toml"), "");

  await repository("listed", { origin: "git@github.com:Me/Listed.git" });
  await repository("mirrored", { origin: mine, mirror: "https://gitlab.com/them/project.git" });
  await repository("rewritten", { origin: theirs });
  git(at("rewritten"), "config", "url.https://github.com/me/.insteadOf", "git@github.com:them/");
  await repository("their repo", { origin: theirs });

  // As `gh pr checkout` leaves a branch: the author's address, or the pull request's ref.
  for (const [name, from, merge] of [
    ["pulled", theirs, "refs/heads/fix"],
    ["pulled-ref", "origin", "refs/pull/7/head"],
    ["own-branch", "origin", "refs/heads/fix"],
  ] as const) {
    await repository(name, { origin: mine });
    git(at(name), "checkout", "--quiet", "-b", "fix");
    git(at(name), "config", "branch.fix.remote", from);
    git(at(name), "config", "branch.fix.merge", merge);
  }

  await mkdir(at("theirs/tasks"));
  await repository("task-folder", { origin: mine });
  await symlink(at("theirs/tasks"), at("task-folder/mise-tasks"));
  await repository("config-tasks", { origin: mine });
  await mkdir(at("config-tasks/.mise"));
  await symlink(at("theirs/tasks"), at("config-tasks/.mise/tasks"));
  await repository("task-link", { origin: mine });
  await mkdir(at("task-link/mise-tasks/group"), { recursive: true });
  await symlink(at("theirs/mise.toml"), at("task-link/mise-tasks/group/build"));
});

afterAll(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  await rm(root, { recursive: true, force: true });
});

/** What a line comes to in a folder, as core would ask about it: whether it prompts, and for what. */
const judge = async (line: string, directory: string, extra: PermissionRule[] = []) => {
  const all = [...rules, ...extra];
  const resources = line.split(/\s*&&\s*|\s*;\s*/);

  const verdict = await judgeShell({
    resources,
    line,
    directory,
    incoming: strictest(resources.map((resource) => evaluateRules(all, "shell", resource))),
    rules: all,
    parser,
  });

  return verdict.effect === "ask" || verdict.listed.length > 0 ? `asks ${verdict.listed.join(", ")}`.trim() : "runs";
};

describe("mise trust in the user's own repositories", () => {
  test.each([
    "mise trust",
    "mise trust -q",
    "mise trust --quiet",
    "mise -q trust",
    "mise -y trust",
    "mise trust mise.toml",
    "mise trust .",
    "mise trust 2>&1",
    "mise trust -q >/dev/null 2>&1",
    "mise trust -q && mise ls",
    "mise -qy trust",
  ])("runs: %s", async (line) => {
    expect(await judge(line, at("own"))).toBe("runs");
  });

  test.each([["worktree"], ["own-branch"]])("runs in %s", async (folder) => {
    expect(await judge("mise trust", at(folder))).toBe("runs");
  });

  test("runs beside a folder named mise only when that holds no settings", async () => {
    expect(await judge("mise trust", at("cache/own"))).toBe("runs");
    expect(await trustResource(at("cache/own"))).toStartWith("own ");

    for (const folder of ["set/own", "drop-in/own", "tasked/own"]) {
      expect(await judge("mise trust", at(folder))).toStartWith("asks");
      expect(await trustResource(at(folder))).toStartWith("other ");
    }
  });

  test("runs for a path or --cd written out, from anywhere", async () => {
    for (const line of [
      `mise trust ${at("own")}`,
      `mise trust '${at("own/mise.toml")}'`,
      `mise -C ${at("own")} trust`,
      `mise --cd ${at("worktree")} trust -q`,
      `mise --cd=${at("own")} trust`,
      `mise -qC ${at("own")} trust`,
      `mise -C${at("own")} trust`,
    ])
      expect(await judge(line, at("theirs"))).toBe("runs");
  });

  test("still asks for the rest of the line", async () => {
    expect(await judge("mise trust -q && ha core restart", at("own"))).toBe("asks ha core restart");
  });

  test.each([
    "mise trust --all",
    "mise trust -a",
    "mise trust --untrust",
    "mise trust --ignore",
    "mise trust --worktrees",
    "mise trust $DIR",
    "mise trust ~+",
    "mise trust *.toml",
    "mise trust ../theirs",
    "mise trust missing",
    "mise trust mise.toml mise.toml",
    "mise -E prod trust",
    "D=x mise trust",
    "mise trust > mise.toml",
    "mise trust | cat",
    "mise trust &",
    "cd ../theirs && mise trust",
    "mise trust && cd ../theirs && mise trust",
    "mise trust; cd ../theirs; mise trust -q",
    "env mise trust",
    "bash -c 'mise trust'",
  ])("asks: %s", async (line) => {
    expect(await judge(line, at("own"))).toStartWith("asks");
  });

  test.each([
    ["someone else's repository", "theirs"],
    ["a fork with an upstream", "fork"],
    ["an origin outside GitHub", "elsewhere"],
    ["a clone of a local checkout", "local"],
    ["another GitHub remote of someone else's", "second"],
    ["a repository with no origin", "unpublished"],
    ["no repository", "plain"],
    ["settings in someone else's nested checkout", "nested"],
    ["settings linked into someone else's", "linked"],
    ["a link to someone else's", "own-link-to-theirs"],
    ["a link held by someone else's", "theirs/link-to-own"],
    ["settings above that aren't in a repository", "below/own"],
    ["a listed fork", "listed"],
    ["a remote outside GitHub beside an own origin", "mirrored"],
    ["a repository that rewrites its own addresses", "rewritten"],
    ["a pull request checked out from the author's address", "pulled"],
    ["a pull request checked out by its ref", "pulled-ref"],
    ["a task folder linked into someone else's", "task-folder"],
    ["a settings folder's tasks linked into someone else's", "config-tasks"],
    ["a task linked into someone else's", "task-link"],
  ])("asks in %s", async (_, folder) => {
    expect(await judge("mise trust", at(folder))).toStartWith("asks");
    expect(await judge(`mise trust ${folder.startsWith("below") ? at("below") : at(folder)}`, at("own"))).toStartWith("asks");
  });

  test.each([
    (other: string) => `mise -qC ${other} trust`,
    (other: string) => `mise -yC ${other} trust`,
    (other: string) => `mise -C${other} trust`,
    (other: string) => `mise -E= trust ${other}`,
    (other: string) => `mise -qE= trust ${other}`,
    (other: string) => `mise -C= trust ${other}`,
    (other: string) => `mise -j= trust ${other}`,
    (other: string) => `./mise trust ${other}`,
    (other: string) => `bin/mise -q trust ${other}`,
    (other: string) => `mise -q --cd "${other}" trust`,
    (other: string) => `mise -q -E "a b" -C "${other}" trust`,
    (other: string) => `mise --unheard-of -C "${other}" trust`,
    (other: string) => `mise -C "$PWD/x" -q trust "${other}"`,
    (other: string) => `mise trust && cd "${other}" && mise -qC . trust`,
  ])("asks however the options before trust are written: %#", async (line) => {
    expect(await judge(line(at("theirs")), at("own"))).toStartWith("asks");
  });

  test("asks for a quoted folder with a space in it", async () => {
    expect(await judge(`mise -q --cd "${at("their repo")}" trust`, at("own"))).toStartWith("asks");
  });

  test.each(["mise -q ls", "mise -C \"$PWD\" ls", "mise -q run trust-me", "mise -qC trust ls"])(
    "leaves a command that isn't a trust: %s",
    async (line) => {
      expect(await judge(line, at("theirs"))).toBe("runs");
    },
  );

  test("gives the Code Mode tool the shell's answer", async () => {
    for (const folder of ["own", "worktree", "own-branch", "listed", "fork", "pulled", "theirs", "plain", "below/own"]) {
      const shell = await judge("mise trust", at(folder));

      expect([folder, await trustResource(at(folder))]).toEqual([
        folder,
        `${shell === "runs" ? "own" : "other"} ${at(folder)}`,
      ]);
    }

    expect(await trustResource(at("theirs"), at("own/mise.toml"))).toBe(`own ${at("own/mise.toml")}`);
    expect(await trustResource(at("own"), "../theirs")).toBe(`other ${at("theirs")}`);
    expect(await trustResource(at("own"), "--all")).toBe(`other ${at("own/--all")}`);
  });

  test("asks when git is slow, without holding anything up", async () => {
    const path = process.env.PATH;
    await mkdir(at("slow"));
    await writeFile(at("slow/git"), "#!/bin/sh\nsleep 20\n", { mode: 0o755 });
    process.env.PATH = `${at("slow")}:${path}`;

    let ticks = 0;
    const clock = setInterval(() => (ticks += 1), 100);
    const began = Date.now();

    try {
      expect(await judge("mise trust", at("own"))).toStartWith("asks");
      expect(Date.now() - began).toBeLessThan(6500);
      expect(ticks).toBeGreaterThan(5);
    } finally {
      clearInterval(clock);
      process.env.PATH = path;
    }
  }, 10_000);

  test("runs for a path when only folders above have other settings", async () => {
    expect(await judge("mise trust mise.toml", at("below/own"))).toBe("runs");
    expect(await judge("mise trust", at("theirs/inner"))).toStartWith("asks");
  });

  test("asks for an option in front of trust, which the listed rules don't spell out", async () => {
    expect(await judge("mise -q trust", at("theirs"))).toBe("asks mise trust -q");
    expect(await judge("mise --silent trust --all", at("own"))).toBe("asks mise trust --all --silent");
    expect(await judge("mise -q trust --show", at("theirs"))).toBe("runs");
  });

  test("leaves an ask that isn't about mise trust", async () => {
    expect(await judge("mise trust", at("own"), [{ action: "shell", resource: "*", effect: "ask" }])).toStartWith("asks");
  });

  test("reads a help or a show, and keeps the answer under a redirect", async () => {
    expect(await judge("mise trust --help", at("theirs"))).toBe("runs");
    expect(await judge("mise trust --show 2>&1", at("theirs"))).toBe("runs");
    expect(await judge("mise trust 2>&1", at("own"))).toBe("runs");
    expect(await judge("mise trust -- --help", at("theirs"))).toStartWith("asks");
    expect(await judge("mise trust -C --help", at("theirs"))).toStartWith("asks");
    expect(await judge("mise trust 2>&1", at("theirs"))).toStartWith("asks");
  });

  test("asks with no owners set", async () => {
    await writeFile(at("home/.gitconfig"), "[dot]\n\towner =\n");
    expect(await judge("mise trust", at("own"))).toStartWith("asks");
    expect(await judge("mise trust", at("elsewhere"))).toStartWith("asks");
    await writeFile(at("home/.gitconfig"), owners);
  });
});

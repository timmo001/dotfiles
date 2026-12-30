// oxlint-disable timmo-effect/prefer-platform-services -- these drive real git repositories and files directly
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateRules, type PermissionRule, strictest } from "../lib/cli-tools/permission-policy";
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
const home = process.env.HOME;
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

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "own-trust-")));
  process.env.HOME = at("home");
  await mkdir(at("home"));
  await writeFile(at("home/.gitconfig"), "[dot]\n\towner = Me\n");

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
});

afterAll(async () => {
  process.env.HOME = home;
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
  ])("runs: %s", async (line) => {
    expect(await judge(line, at("own"))).toBe("runs");
  });

  test("runs in a worktree of one", async () => {
    expect(await judge("mise trust", at("worktree"))).toBe("runs");
  });

  test("runs for a path or --cd written out, from anywhere", async () => {
    for (const line of [
      `mise trust ${at("own")}`,
      `mise trust '${at("own/mise.toml")}'`,
      `mise -C ${at("own")} trust`,
      `mise --cd ${at("worktree")} trust -q`,
      `mise --cd=${at("own")} trust`,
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
  ])("asks in %s", async (_, folder) => {
    expect(await judge("mise trust", at(folder))).toStartWith("asks");
    expect(await judge(`mise trust ${folder.startsWith("below") ? at("below") : at(folder)}`, at("own"))).toStartWith("asks");
  });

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

  test("asks with no owners set", async () => {
    await writeFile(at("home/.gitconfig"), "");
    expect(await judge("mise trust", at("own"))).toStartWith("asks");
    await writeFile(at("home/.gitconfig"), "[dot]\n\towner = me\n");
  });
});

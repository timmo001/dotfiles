import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { judgeShell, loadParser } from "../lib/cli-tools/wrapped-commands";

const parser = loadParser();
const home = process.env.HOME;
let root: string;

/** A made-up home folder. Nothing judged here is run. */
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "whole-deletes-test-")));
  process.env.HOME = join(root, "home");

  const app = join(root, "home/work/app");

  for (const path of [
    "work/app/.git/worktrees/spare",
    "work/app/build",
    "work/spare",
    "work/holder/nested/.git",
    "projects",
    "repos/upkeep-worktrees/made",
    "work/app/.git/worktrees/made",
    ".cache/clone/.git",
  ]) {
    await mkdir(join(root, "home", path), { recursive: true });
  }

  for (const [name, at] of [
    ["spare", join(root, "home/work/spare")],
    ["made", join(root, "home/repos/upkeep-worktrees/made")],
  ] as const) {
    await writeFile(join(app, ".git/worktrees", name, "gitdir"), `${at}/.git\n`);
    await writeFile(join(at, ".git"), `gitdir: ${app}/.git/worktrees/${name}\n`);
  }

  await writeFile(join(root, "home/notes.txt"), "x");
  await symlink(app, join(root, "home/work/link"));
});

afterAll(async () => {
  if (home === undefined) delete process.env.HOME;
  else process.env.HOME = home;

  await rm(root, { recursive: true });
});

const judge = (line: string, from = "work") =>
  judgeShell({
    resources: [line],
    line,
    directory: join(root, "home", from),
    incoming: "allow",
    rules: [{ action: "*", resource: "*", effect: "allow" }],
    parser,
  });

const refused = async (line: string, from?: string) => {
  const verdict = await judge(line, from);

  return verdict.effect === "deny" && verdict.message?.startsWith("Refused:") === true;
};

const rules: readonly [rule: string, refuses: readonly string[], runs: readonly string[]][] = [
  [
    "the disk, the home folder and what holds it",
    ["rm -rf /", "rm -fr ~", 'rm -r "$HOME"/*', "rm --recursive ~/..", "ls; rm -v -R -- ${HOME}//"],
    ["rm -rf /srv/made-up", "rm -rf ~/work/app/build"],
  ],
  [
    "a folder directly in the home folder",
    ["rm -rf ~/projects", "rm -rf ~/projects/.*", "cd ~ && rm -rf {projects,nothing}", "rm -rf ../projects"],
    ["rm -f ~/projects/*", "rm -rf ~/notes.txt", "rm -rf ~/nothing", "rm -rf '~'", "rm -rf ~/proj*"],
  ],
  [
    "a repository and its .git",
    [
      "rm -rf ~/work/app",
      "rm -rf ~/work/app/.git",
      "cd app && rm -rf *",
      "cd ~/work/app || exit 1; rm -rf .",
      "HOME=/made-up bun test; rm -rf ~/work/app",
    ],
    [
      "rm -rf ~/work/app/build",
      "rm -rf ~/.cache/clone",
      'rm -rf "$DIR"',
      'cd "$DIR" && rm -rf *',
      "(cd app); rm -rf *.log",
      "export HOME=/made-up; rm -rf ~/work/app",
      "HOME=/made-up bash -c 'rm -rf ~/work/app'",
    ],
  ],
  [
    "a worktree no agent made, and a folder holding a repository",
    ["rm -rf ~/work/spare", "rm -rf ~/work/holder"],
    ["rm -rf ~/repos/upkeep-worktrees/made"],
  ],
  [
    "what a link leads to",
    ["rm -rf ~/work/link/", "rm -rf ~/work/link/*"],
    ["rm -rf ~/work/link", "rm -rf ~/work/link/build"],
  ],
  [
    "a find that deletes with nothing to narrow it",
    [
      "find ~/work/app -delete",
      "find app -mindepth 1 -type f -delete",
      "find ~/projects -exec rm -rf {} +",
      "find ~/projects -execdir sh -c 'rm -rf \"$1\"' _ {} \\;",
      "find ~/work/app -mindepth 1 -maxdepth 1 -exec rm -rf {} +",
      "find ~/work/app -maxdepth 2 -execdir rm -r {} \\;",
      "find ~/work/app ! -name .git -delete",
      "find ~/work/app -not -path './.git/*' -delete",
      "find ~/work/app -name .git -prune -o -type f -delete",
      "find ~/work/app \\( -name '*.log' -o -type f \\) -delete",
    ],
    [
      "find ~/work/app -name '*.log' -delete",
      "find ~/work/app -mtime +7 -delete",
      "find ~/work/app -maxdepth 1 -delete",
      "find ~/work/app -maxdepth 1 -exec rm -f {} +",
      "find ~/work/app \\( -name '*.log' -o -name '*.tmp' \\) -delete",
      "find ~/work/app -name build -prune -o -name '*.pyc' -delete",
      "find ~/work/app -type f -exec rm -f {} +",
      "find ~/work/app -type f",
    ],
  ],
  [
    "behind a wrapper, a shell or xargs",
    [
      "sudo -n timeout 5 rm -rf ~/projects",
      "nice -n 19 ionice -c 3 rm -rf ~/projects",
      "find ~/projects -exec ionice -c 3 rm -rf {} +",
      "env -C ~/work rm -rf app",
      "flock /tmp/l bash -c 'cd ~/work && rm -rf app'",
      "bash <<'EOF'\nrm -rf ~/projects\nEOF",
      "xargs -0 rm -rf ~/projects",
      "echo ~/projects | xargs rm -rf",
      "printf '%s\\n' ~/projects | xargs -I{} rm -rf {}",
    ],
    [
      "ls | xargs rm -rf",
      "sudo echo rm -rf ~",
      "echo 'rm -rf ~'",
      "sudo -i rm -rf *",
      "echo ~/projects | xargs rm -f",
      "ionice -p 1234 5678",
    ],
  ],
  [
    "over ssh, by the path alone",
    [
      "ssh box rm -rf /",
      "ssh box 'rm -rf ~/src'",
      "ssh box rm -rf /home/sam/src",
      "ssh box sudo rm -rf /root",
      "ssh box rm -rf /srv/app.git",
      "ssh box 'cd repos && rm -rf app'",
      "ssh box 'rm -rf .config/dotfiles/*'",
      "echo 'rm -rf *' | ssh box",
    ],
    [
      "ssh box rm -rf /srv/app",
      "ssh box 'rm -rf ~/repos/app/dist'",
      "ssh box 'rm -rf ~/.cache/app.git /tmp/app.git'",
      "ssh box 'cd \"$D\" && rm -rf *'",
      "ssh box echo 'rm -rf /'",
    ],
  ],
];

describe("a delete that takes too much is refused", () => {
  test.each(rules)("%s", async (_, refuses, runs) => {
    for (const line of refuses) expect([line, await refused(line)]).toEqual([line, true]);

    for (const line of runs) expect([line, (await judge(line)).effect]).toEqual([line, "allow"]);
  });
});

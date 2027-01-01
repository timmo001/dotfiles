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
  await mkdir(join(root, "home/work/piped"));
  Bun.spawnSync(["mkfifo", join(root, "home/work/piped/.git")]);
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
  [
    "each branch of an if or case from where its condition leaves off",
    ["if cd ~/work/app; then rm -rf *; fi", "cd app; if true; then cd build; else rm -rf *; fi"],
    [
      "cd app/build; if true; then cd ~/work/app; else rm -rf *; fi",
      "cd app/build; case a in a) cd ~/work/app ;; b) rm -rf * ;; esac",
      "cd app/build || cd ~/work/app; rm -rf .",
    ],
  ],
  [
    "what a find's -exec runs, and a find piped to xargs",
    [
      "find ~/projects -exec sh -c 'rm \"$1\" -rf' _ {} \\;",
      "find ~/projects -exec stdbuf -o L rm -rf ./{} +",
      "find -- ~/projects -delete",
      "sudo find ~/projects -delete",
      "find ~/projects -print0 | xargs -0 rm -rf",
    ],
    [
      "find ~/projects -exec sh -c 'echo rm -rf \"$1\"' _ {} \\;",
      "find ~/projects -exec sh -c 'rm -rf \"$1/build\"' _ {} \\;",
      "find ~/projects -exec sh -c 't=$(mktemp -d); rm -rf \"$t\"' _ {} \\;",
      "find ~/projects -name '*.log' | xargs rm -rf",
    ],
  ],
  [
    "HOME with a fallback, and a brace list of many words",
    ['rm -rf "${HOME:?}/projects"', 'rm -rf "${HOME%/}/projects"', "rm -rf ~/{projects,b,c,d}"],
    ['rm -rf "${HOME:?}/work/app/build"', "rm -rf ~/{projects,b,c,d}{,1,2,3}{,4,5,6,7}"],
  ],
  [
    "a variable or a for list written out on the line",
    [
      'd=~/projects; rm -rf "$d"',
      'export D="$HOME/work"; rm -rf "$D/app"',
      'for d in ~/nothing ~/projects; do rm -rf "$d"; done',
    ],
    [
      'd=~/projects; d=x; rm -rf "$d"',
      'true || d=~/projects; rm -rf "$d"',
      'd=~/projects; read -r d; rm -rf "$d"',
      'for d in build dist; do rm -rf ~/work/app/"$d"; done',
    ],
  ],
  [
    "root, split input and other globs for everything",
    [
      "rm -rf ~root",
      'echo "$HOME/projects /tmp/made-up" | xargs rm -rf',
      "rm -rf ~/work/app/?*",
      "rm -rf ~/work/app/[!.]*",
    ],
    ["rm -rf ~made-up-name", 'echo "~/projects /tmp/made-up" | xargs rm -rf', "rm -rf ~/work/app/?*.log"],
  ],
  ["a .git that is a pipe, which is not opened", [], ["rm -rf ~/work/piped"]],
];

describe("a delete that takes too much is refused", () => {
  test.each(rules)("%s", async (_, refuses, runs) => {
    for (const line of refuses) expect([line, await refused(line)]).toEqual([line, true]);

    for (const line of runs) expect([line, (await judge(line)).effect]).toEqual([line, "allow"]);
  });
});

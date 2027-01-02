// oxlint-disable timmo-effect/prefer-platform-services -- these drive real git repositories, databases and files directly
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { blockedFilePath, toProtectedFile } from "../env-protection";
import { gitNamespace } from "../lib/cli-tools/git";
import { miseNamespace } from "../lib/cli-tools/mise";
import { bunNamespace, pnpmNamespace } from "../lib/cli-tools/package-managers";
import { makeSqliteNamespace, readDenied } from "../lib/cli-tools/sqlite";
import { shellNudge, type CodeModeCatalogue, coveringTools } from "../lib/cli-tools/shell-nudge";
import { SECRETS_MESSAGE, shellSteer } from "../lib/cli-tools/shell-steer";
import { systemdNamespace } from "../lib/cli-tools/systemd";
import type { CliInput, ClientNamespace, ClientTool } from "../lib/cli-tools/tool";
import { serverForTool, worksAnywhere } from "../mcp-repo-gate";

let root = "";
let repo = "";

// Git and sqlite3 run for real, which a busy machine can slow well past bun's 5 seconds.
setDefaultTimeout(30_000);

// The machine's git config can add hooks, signing and rewrites these repositories shouldn't have.
const ownConfig = { global: process.env.GIT_CONFIG_GLOBAL, system: process.env.GIT_CONFIG_NOSYSTEM };

const protectedFiles = () => [toProtectedFile(join(root, "private", "token.db"))];
const sqliteNamespace = makeSqliteNamespace(Effect.sync(protectedFiles));

const find = (namespace: ClientNamespace, name: string): ClientTool => {
  const found = namespace.tools.find((tool) => tool.name === name);

  if (found === undefined) throw new Error(`no tool ${name}`);

  return found;
};

const prepare = (namespace: ClientNamespace, name: string, input: CliInput, directory = repo) =>
  Effect.runPromise(find(namespace, name).prepare(input, { directory, sessionID: "ses_test" }));

const call = async (namespace: ClientNamespace, name: string, input: CliInput, directory = repo) =>
  Effect.runPromise((await prepare(namespace, name, input, directory)).run);

const failure = async (run: Promise<unknown>) => {
  try {
    await run;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }

  throw new Error("Expected call to fail");
};

const git = (...args: string[]) => Bun.$`git ${args}`.cwd(repo).quiet().text();

beforeAll(async () => {
  process.env.GIT_CONFIG_GLOBAL = "/dev/null";
  process.env.GIT_CONFIG_NOSYSTEM = "1";
  root = await realpath(await mkdtemp(join(tmpdir(), "typed-tools-gaps-")));
  repo = join(root, "repo");
  await mkdir(join(repo, "sub"), { recursive: true });
  await git("init", "-q", "-b", "main");
  await git("config", "user.email", "test@example.com");
  await git("config", "user.name", "Test");
  await git("config", "commit.gpgsign", "false");
  await writeFile(join(repo, "a.txt"), "a\n");
  await writeFile(join(repo, "sub", "b.txt"), "b\n");
  await git("add", ".");
  await git("commit", "-q", "-m", "first");
});

afterAll(async () => {
  for (const [name, value] of [
    ["GIT_CONFIG_GLOBAL", ownConfig.global],
    ["GIT_CONFIG_NOSYSTEM", ownConfig.system],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  await rm(root, { recursive: true, force: true });
});

describe("git.ls_tree and rev_parse", () => {
  test("lists entries, or only their paths", async () => {
    expect(await call(gitNamespace, "ls_tree", { rev: "HEAD", nameOnly: true })).toEqual(["a.txt", "sub"]);
    expect(await call(gitNamespace, "ls_tree", { rev: "HEAD", recursive: true, paths: ["sub"] })).toEqual([
      { mode: "100644", type: "blob", sha: expect.stringMatching(/^[0-9a-f]{40}$/), path: "sub/b.txt" },
    ]);
  });

  test("takes rev or revs", async () => {
    const sha = (await git("rev-parse", "HEAD")).trim();

    expect(await call(gitNamespace, "rev_parse", { rev: "HEAD" })).toEqual({ HEAD: sha });
    expect(await call(gitNamespace, "rev_parse", { revs: ["main"] })).toEqual({ main: sha });
    expect(await failure(call(gitNamespace, "rev_parse", {}))).toContain("needs rev or revs");
  });
});

describe("git.config", () => {
  beforeAll(async () => {
    await git("config", "remote.secret.url", "https://user:hunter2@github.com/timmo001/x.git");
    await git("config", "http.https://github.com/.extraheader", "AUTHORIZATION: basic c2VjcmV0");
  });

  test("reads keys, and null or [] when unset", async () => {
    expect(await call(gitNamespace, "config", { key: "user.name", scope: "local" })).toBe("Test");
    expect(await call(gitNamespace, "config", { key: "no.such" })).toBeNull();
    expect(await call(gitNamespace, "config", { key: "no.such", all: true })).toEqual([]);
    expect(await failure(call(gitNamespace, "config", {}))).toContain("needs a key");
  });

  test("redacts credentials, listing or getting", async () => {
    const listed = JSON.stringify(await call(gitNamespace, "config", { list: true, scope: "local", showOrigin: true }));

    expect(listed).toContain("https://***@github.com/timmo001/x.git");
    expect(listed).toContain('"scope":"local"');
    expect(listed).not.toContain("hunter2");
    expect(listed).not.toContain("c2VjcmV0");
    expect(await call(gitNamespace, "config", { key: "http.https://github.com/.extraheader" })).toBe("***");
    expect(await call(gitNamespace, "config", { key: "remote.secret.url" })).toBe("https://***@github.com/timmo001/x.git");
  });

  test("takes no value to write", async () => {
    expect(await failure(call(gitNamespace, "config", { key: "user.name", value: "Other" }))).toContain("Invalid input");
  });
});

describe("git.rm and worktree_prune", () => {
  test("names what rm removes from in its resource", async () => {
    const resource = async (input: CliInput) => (await prepare(gitNamespace, "rm", { paths: ["a.txt"], ...input })).resource;

    expect(await resource({})).toBe("--worktree");
    expect(await resource({ force: true })).toBe("--force");
    expect(await resource({ cached: true, force: true })).toBe("--force");
  });

  test("untracks a file, and keeps an option-like path a path", async () => {
    await writeFile(join(repo, "-c.txt"), "c\n");
    await git("add", "--", "-c.txt");
    await call(gitNamespace, "rm", { paths: ["-c.txt"], cached: true });
    expect(await git("ls-files")).not.toContain("-c.txt");
    expect(await readFile(join(repo, "-c.txt"), "utf8")).toBe("c\n");
    await rm(join(repo, "-c.txt"));
  });

  test("prunes a worktree whose directory is gone", async () => {
    const path = join(root, "gone");

    await git("worktree", "add", "-q", "--detach", path);
    await rm(path, { recursive: true });
    await call(gitNamespace, "worktree_prune", {});
    expect(await git("worktree", "list")).not.toContain(path);
  });
});

describe("git.push", () => {
  let remote = "";

  beforeAll(async () => {
    remote = join(root, "remote.git");
    await Bun.$`git init -q --bare ${remote}`.quiet();
    await git("remote", "add", "origin", remote);
    await git("remote", "add", "hub", "https://github.com/Timmo001/HA-core.git");
    // A configured force refspec must not apply to what the tool pushes.
    await git("config", "remote.origin.push", "+refs/heads/*:refs/heads/*");
  });

  test.each(["+main", "+main:main", ":main", "main:+x", "-f", "--delete", "refs/heads/*:refs/heads/*", ""])(
    "refuses the refspec %p",
    async (refspec) => {
      expect(await failure(prepare(gitNamespace, "push", { refspecs: [refspec] }))).toContain("Invalid input");
    },
  );

  test.each(["force", "delete", "mirror", "all"])("has no %s input", async (name) => {
    expect(await failure(prepare(gitNamespace, "push", { [name]: true }))).toContain("Invalid input");
  });

  test("names the repository and branches it pushes", async () => {
    const resource = async (input: CliInput) => (await prepare(gitNamespace, "push", input)).resource;

    expect(await resource({ remote: "hub" })).toBe("timmo001/ha-core main");
    expect(await resource({ remote: "hub", refspecs: ["HEAD", "main:refs/heads/other"] })).toBe(
      "timmo001/ha-core main other",
    );
    expect(await resource({ remote: "hub", tags: true })).toBe("timmo001/ha-core --tags");
    expect(await resource({ remote: "git@github.com:someone/repo.git" })).toBe("someone/repo main");
    expect(await resource({ remote: "timmo001/elsewhere" })).toBe("remote:timmo001/elsewhere main");
  });

  test("names a remote that pushes to two places rather than one of them", async () => {
    await git("remote", "add", "both", "https://github.com/timmo001/a.git");
    await git("config", "--add", "remote.both.pushurl", "https://github.com/timmo001/a.git");
    await git("config", "--add", "remote.both.pushurl", "https://github.com/someone/b.git");

    expect((await prepare(gitNamespace, "push", { remote: "both" })).resource).toBe("both main");
  });

  test("fast-forwards only, and can run as a job", async () => {
    const prepared = await prepare(gitNamespace, "push", { remote: "origin" });

    expect(prepared.job?.args).toEqual(["--no-pager", "push", "--", "origin", "main:main"]);
    expect(find(gitNamespace, "push").detachable).toBe(true);
    await Effect.runPromise(prepared.run);

    const pushed = (await git("rev-parse", "HEAD")).trim();

    await git("commit", "-q", "--amend", "-m", "rewritten");
    expect(await failure(call(gitNamespace, "push", { remote: "origin" }))).toContain("rejected");
    expect((await Bun.$`git -C ${remote} rev-parse main`.text()).trim()).toBe(pushed);
  });
});

describe("systemd scope", () => {
  let path: string | undefined;

  beforeAll(async () => {
    const bin = join(root, "bin");

    await mkdir(bin, { recursive: true });

    for (const name of ["systemctl", "journalctl", "systemd-analyze"]) {
      await writeFile(join(bin, name), `#!/bin/sh\necho "$@" >> ${join(root, "calls")}\necho '[]'\n`);
      await chmod(join(bin, name), 0o755);
    }

    path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
  });

  afterAll(() => {
    process.env.PATH = path;
  });

  const reads: [string, CliInput, string][] = [
    ["unit_status", { unit: "a.service" }, "-- a.service"],
    ["unit_list", { patterns: ["--host=x"] }, "-- --host=x"],
    ["timer_list", {}, "list-timers"],
    ["logs", { unit: "a.service" }, "--unit=a.service"],
    ["unit_cat", { unit: "-Hx" }, "cat -- -Hx"],
    ["unit_show", { unit: "-Hx" }, "-- -Hx"],
    ["unit_files", { patterns: ["a*"] }, "-- a*"],
    ["verify", { units: ["a.service"] }, "verify -- a.service"],
  ];

  test.each(reads)("%s reads the user manager, or the system one", async (name, input, expected) => {
    for (const scope of [undefined, "system"]) {
      await rm(join(root, "calls"), { force: true });
      // The fake's output doesn't suit every tool; only its arguments matter here.
      await call(systemdNamespace, name, scope === undefined ? input : { ...input, scope }).catch(() => undefined);

      const ran = await readFile(join(root, "calls"), "utf8");

      expect(ran.startsWith(`--${scope ?? "user"} `)).toBe(true);
      expect(ran).toContain(expected);
    }
  });

  const writes = ["unit_start", "unit_stop", "unit_restart", "unit_enable", "unit_disable", "daemon_reload"];
  const writeInput = (name: string): CliInput => (name === "daemon_reload" ? {} : { unit: "a.service" });

  test.each(writes)("%s writes to the user manager only", async (name) => {
    expect(await failure(prepare(systemdNamespace, name, { ...writeInput(name), scope: "system" }))).toContain(
      "Invalid input",
    );

    for (const scope of [undefined, "user"]) {
      await rm(join(root, "calls"), { force: true });
      await call(systemdNamespace, name, scope === undefined ? writeInput(name) : { ...writeInput(name), scope });

      const ran = (await readFile(join(root, "calls"), "utf8")).trim().split("\n").at(-1);

      expect(ran?.startsWith("--user ")).toBe(true);
    }
  });

  test.each(["enable", "disable"])("unit_%s passes the unit after --", async (verb) => {
    await rm(join(root, "calls"), { force: true });
    await call(systemdNamespace, `unit_${verb}`, { unit: "--host=x", now: true });

    expect(await readFile(join(root, "calls"), "utf8")).toBe(`--user --no-pager ${verb} --now -- --host=x\n`);
  });
});

describe("sqlite.query", () => {
  beforeAll(async () => {
    await mkdir(join(root, "private"), { recursive: true });

    for (const file of [join(repo, "data.db"), join(root, "private", "token.db")]) {
      const database = new Database(file);

      database.run("create table t (n integer); insert into t values (1), (2), (3)");
      database.close();
    }

    await symlink(join(root, "private", "token.db"), join(repo, "linked.db"));
  });

  const query = (input: CliInput) => call(sqliteNamespace, "query", { database: "data.db", ...input });

  test("returns rows, cut to maxRows", async () => {
    expect(await query({ sql: "select n from t order by n", maxRows: 2 })).toEqual({
      rows: [{ n: 1 }, { n: 2 }],
      rowCount: 2,
      truncated: true,
      totalRows: 3,
    });
    expect(await query({ sql: "select n from t where n > 9" })).toEqual({
      rows: [],
      rowCount: 0,
      truncated: false,
      totalRows: 0,
    });
  });

  test("writes, attaches and reads no other files", async () => {
    expect(await failure(query({ sql: "insert into t values (4)" }))).toContain("readonly");
    expect(await failure(query({ sql: `attach database '${join(root, "private", "token.db")}' as other` }))).toContain(
      "safe mode",
    );
    expect(await failure(query({ sql: "select readfile('a.txt')" }))).toContain("sqlite3 exited");
  });

  test.each([".shell id", "select 1;\n  .dump", "select 1;\r.tables"])("runs no dot-command in %p", async (sql) => {
    expect(await failure(query({ sql }))).toContain("Dot-commands");
  });

  test("refuses a result over the cap", async () => {
    expect(await failure(query({ sql: "select printf('%.*c', 3000000, 'x') as big" }))).toContain("Add a LIMIT");
  });

  test("stops at its timeout", async () => {
    const sql = "with recursive r(n) as (select 1 union all select n + 1 from r) select count(*) from r";

    expect(await failure(query({ sql, timeoutSeconds: 1 }))).toContain("timed out after 1s");
  }, 20_000);

  test("asks about the database's directory and reports what it reads", async () => {
    const prepared = await prepare(sqliteNamespace, "query", { database: "repo/data.db", sql: "select 1" }, root);

    expect(prepared.directory).toBe(repo);
    expect(prepared.reads).toEqual([join(repo, "data.db"), join(repo, "data.db")]);
    expect(prepared.resource).toBeUndefined();
  });

  test("refuses protected files, through links too, and what isn't a file", async () => {
    expect(await failure(query({ database: "linked.db", sql: "select 1" }))).toContain("Do not read");
    expect(await failure(query({ database: "sub", sql: "select 1" }))).toContain("not a regular file");
    expect(await failure(query({ database: "/dev/null", sql: "select 1" }))).toContain("not a regular file");
    expect(await failure(query({ database: "missing.db", sql: "select 1" }))).toContain("No database");
    expect(blockedFilePath(join(repo, ".env"), repo, [])).toContain(".env");
  });

  test("is denied only by a read deny rule", () => {
    const rules = [
      { action: "read", resource: "~/.config/1Password/**", effect: "deny" },
      { action: "read", resource: "**/.ssh/**", effect: "deny" },
      { action: "read", resource: "secrets/*", effect: "deny" },
    ] as const;

    expect(readDenied(rules, [join(homedir(), ".config/1Password/a.db")], repo)).toBe(true);
    expect(readDenied(rules, ["/home/x/.ssh/a.db"], repo)).toBe(true);
    expect(readDenied(rules, [join(repo, "secrets/a.db")], repo)).toBe(true);
    // No rule lists it, which would only ask.
    expect(readDenied(rules, [join(homedir(), ".local/share/opencode/opencode.db")], repo)).toBe(false);
  });
});

describe("pins and input shapes", () => {
  const pinned = (namespace: ClientNamespace) => namespace.tools.filter((tool) => tool.pinned).map((tool) => tool.name);

  test("pins bun's runners but not pnpm's", () => {
    expect(pinned(bunNamespace)).toEqual(["run", "exec", "test", "script", "eval"]);
    expect(pinned(pnpmNamespace)).toEqual([]);
    expect(pinned(miseNamespace)).toEqual(expect.arrayContaining(["run", "exec"]));
    expect(pinned(gitNamespace)).toEqual(expect.arrayContaining(["show", "fetch"]));
    expect(pinned(sqliteNamespace)).toEqual(["query"]);
  });

  test("mise.run takes task names in tasks", async () => {
    const prepared = await prepare(miseNamespace, "run", { tasks: ["lint", { name: "test", args: ["-x"] }] });

    expect(prepared.job?.args).toEqual(["run", "lint", ":::", "test", "-x"]);
  });
});

describe("pitchfork gate", () => {
  test("lets list and logs work anywhere, unless narrowed to the project", () => {
    expect(serverForTool("pitchfork_start")).toBe("pitchfork");
    expect(worksAnywhere("pitchfork_list", {})).toBe(true);
    expect(worksAnywhere("pitchfork.logs", { ids: ["dev"] })).toBe(true);
    expect(worksAnywhere("pitchfork_list", { project: true })).toBe(false);
    expect(worksAnywhere("pitchfork_start", {})).toBe(false);
  });
});

describe("shell redirects", () => {
  const entry = { directory: true, write: false };
  const named = (...names: string[]) => new Map(names.map((name) => [name, entry]));

  const catalogue: CodeModeCatalogue = new Map([
    ["git", named("config", "switch", "restore", "push", "worktree_prune")],
    ["systemd", named("unit_status", "unit_list", "unit_start", "logs")],
    ["sqlite", named("query")],
  ]);

  const paths = (command: string) => coveringTools(command, catalogue).map((tool) => tool.path);

  test.each([
    ["git checkout main", ["tools.git.switch"]],
    ["git checkout -b topic origin/main", ["tools.git.switch"]],
    ["git checkout -- a.txt", ["tools.git.restore"]],
    ["git -C /x checkout HEAD~1 -- a.txt", ["tools.git.restore"]],
    ["git config user.name", ["tools.git.config"]],
    ["git config --get-all remote.origin.url", ["tools.git.config"]],
    ["git config -l", ["tools.git.config"]],
    ["git config user.name Someone", []],
    ["git config --unset user.name", []],
    ["git push origin main", ["tools.git.push"]],
    ["git push -f origin main", []],
    ["git push --force-with-lease", []],
    ["git push origin --delete topic", []],
    ["git push origin +main", []],
    ["git push origin :topic", []],
    ["systemctl status sshd", ['tools.systemd.unit_status (scope: "system")']],
    ["systemctl --failed", ['tools.systemd.unit_list (scope: "system")']],
    ["systemctl restart sshd", []],
    ["systemctl --user start a.service", ["tools.systemd.unit_start"]],
    ["systemctl -H host status sshd", []],
    ["journalctl -u sshd", ['tools.systemd.logs (scope: "system")']],
    ["journalctl -fu sshd", []],
    ["journalctl --vacuum-size=1G", []],
    ["journalctl --user -f", []],
    ["journalctl --user --host=x", []],
    ['sqlite3 data.db "select * from t"', ["tools.sqlite.query"]],
    ['sqlite3 data.db "delete from t"', []],
    ["sqlite3 data.db .dump", []],
    ['sqlite3 data.db ".backup x.db"', []],
  ])("%p", (command, expected) => {
    expect(paths(command)).toEqual(expected);
  });

  test("keeps the after-call note to the same commands", () => {
    expect(shellNudge("git push --force", catalogue)).toBeUndefined();
  });

  test("reads no secret from a heredoc's body", () => {
    const steer = (command: string) => shellSteer("shell", [command]);

    expect(steer("cat .env")).toBe(SECRETS_MESSAGE);
    expect(steer("cat <<'EOF'\n.env\nEOF")).toBeUndefined();
  });
});

// oxlint-disable timmo-effect/prefer-platform-services -- these drive real git repositories and files directly
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trustResource } from "../lib/cli-tools/trust-resource";

let root = "";

const clone = async (name: string, origin?: string) => {
  const directory = join(root, name);
  await mkdir(directory, { recursive: true });
  Bun.spawnSync(["git", "init", "--quiet", directory]);

  if (origin !== undefined) Bun.spawnSync(["git", "-C", directory, "remote", "add", "origin", origin]);

  return directory;
};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "trust-resource-"));
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

test("names the GitHub repository a trusted path was cloned from, or says unknown", async () => {
  const https = await clone("https", "https://github.com/Owner/Project.git");
  const ssh = await clone("ssh", "git@github.com:other/project");
  const local = await clone("local", https);
  const elsewhere = await clone("elsewhere", "https://example.com/github.com/owner/project");
  const bare = await clone("bare");
  await writeFile(join(https, "mise.toml"), "");

  expect(trustResource(https)).toBe("owner/project");
  expect(trustResource(root, "https/mise.toml")).toBe("owner/project");
  expect(trustResource(https, ssh)).toBe("other/project");
  expect(trustResource(local)).toBe("owner/project");
  expect(trustResource(elsewhere)).toBe(`unknown ${elsewhere}`);
  expect(trustResource(bare)).toBe(`unknown ${bare}`);
  expect(trustResource(https, "--all")).toBe(`unknown ${join(https, "--all")}`);
});

test("says unknown for a config file symlinked into another repository", async () => {
  const mine = await clone("mine", "https://github.com/owner/mine");
  const theirs = await clone("theirs", "https://github.com/other/theirs");
  await writeFile(join(theirs, "mise.toml"), "");
  await symlink(join(theirs, "mise.toml"), join(mine, "mise.toml"));

  expect(trustResource(mine, "mise.toml")).toBe(`unknown ${join(mine, "mise.toml")}`);
});

/** What `dot git commit --push` hands Upkeep's Shepherd. */
import { expect, test } from "bun:test";
import { pullQuery, shepherded } from "../src/git/shepherdHandoff.js";

const remotes = [
  "origin\tgit@github.com:timmo001/ha-core.git (fetch)",
  "origin\tgit@github.com:timmo001/ha-core.git (push)",
  "upstream\thttps://github.com/home-assistant/core.git (fetch)",
].join("\n");

test("a fork's branch is looked for on the repository pull requests go to", () => {
  expect(
    pullQuery({ branch: "fix-thing", defaultBranch: "dev", remotes }),
  ).toEqual({ repo: "home-assistant/core", head: "timmo001:fix-thing" });
});

test("the default branch, a detached head and no GitHub remote hand nothing", () => {
  expect(
    pullQuery({ branch: "dev", defaultBranch: "dev", remotes }),
  ).toBeNull();
  expect(pullQuery({ branch: "", defaultBranch: "dev", remotes })).toBeNull();
  expect(
    pullQuery({
      branch: "tidy",
      defaultBranch: "main",
      remotes: "origin\t/srv/git/app.git (push)",
    }),
  ).toBeNull();
});

// Adding one Shepherd already has would reset its setting and hours
test("one Shepherd already has is found whatever the case of its repository", () => {
  const listed = [
    { repo: "Home-Assistant/Core", number: 12, state: "watching" },
  ];

  expect(shepherded(listed, "home-assistant/core", 12)).toBeDefined();
  expect(shepherded(listed, "home-assistant/core", 13)).toBeUndefined();
});

/** What `dot git commit --push` hands Upkeep's Shepherd. */
import { expect, test } from "bun:test";
import { handoffTarget } from "../src/git/shepherdHandoff.js";

const remotes = [
  "origin\tgit@github.com:timmo001/ha-core.git (fetch)",
  "origin\tgit@github.com:timmo001/ha-core.git (push)",
  "upstream\thttps://github.com/home-assistant/core.git (fetch)",
].join("\n");

test("a branch with a pull request hands that pull request", () => {
  expect(
    handoffTarget({
      branch: "fix-thing",
      defaultBranch: "dev",
      pull: "https://github.com/home-assistant/core/pull/12",
      remotes,
    }),
  ).toBe("https://github.com/home-assistant/core/pull/12");
});

test("a branch with none yet goes to the repository pull requests go to", () => {
  expect(
    handoffTarget({
      branch: "fix-thing",
      defaultBranch: "dev",
      pull: null,
      remotes,
    }),
  ).toBe("home-assistant/core:fix-thing");
  expect(
    handoffTarget({
      branch: "tidy",
      defaultBranch: "main",
      pull: null,
      remotes: "origin\tgit@github.com:timmo001/upkeep.git (push)",
    }),
  ).toBe("timmo001/upkeep:tidy");
});

test("the default branch, a detached head and no GitHub remote hand nothing", () => {
  expect(
    handoffTarget({ branch: "dev", defaultBranch: "dev", pull: null, remotes }),
  ).toBeNull();
  expect(
    handoffTarget({ branch: "", defaultBranch: "dev", pull: null, remotes }),
  ).toBeNull();
  expect(
    handoffTarget({
      branch: "tidy",
      defaultBranch: "main",
      pull: null,
      remotes: "origin\t/srv/git/app.git (push)",
    }),
  ).toBeNull();
});

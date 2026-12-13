/**
 * Tear property tests for the commit gateway's remote parsing and the
 * dot-git.yml check schedules. A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import {
  branchProtectionError,
  parseRemotes,
} from "../../src/git/commands/Commit.js";
import {
  gitRepoCheckActive,
  normalizeGitHubSlug,
  parseDotGitConfigText,
} from "../../src/services/GitConfig.js";

const name = gen.stringOf(gen.constantFrom("a", "b", "z", "0", "-", "_", "."), {
  minLength: 1,
  maxLength: 6,
});

// GitHub owners are letters, digits and hyphens; repositories also allow
// underscores and dots, but never end in .git or are "." or "..".
const owner = name.map((text) => `o${text.replace(/[_.]/g, "-")}`);

const repo = name
  .map((text) => `r${text}`)
  .filter((text) => !text.endsWith(".git"));

/** Every way `git remote -v` can show a github.com remote. */
const remoteUrl = gen.constantFrom(
  (slug: string) => slug,
  (slug: string) => `git@github.com:${slug}.git`,
  (slug: string) => `git@github.com:${slug}`,
  (slug: string) => `ssh://git@github.com/${slug}.git`,
  (slug: string) => `https://github.com/${slug}.git`,
  (slug: string) => `https://github.com/${slug}`,
  (slug: string) => `https://github.com/${slug}/`,
  (slug: string) => `https://github.com/${slug}.git/`,
  // GitHub's documented SSH over the HTTPS port.
  (slug: string) => `ssh://git@ssh.github.com:443/${slug}.git`,
  (slug: string) => `ssh://git@github.com:22/${slug}.git`,
  // Credentials in the URL, as CI and some credential setups leave them.
  (slug: string) => `https://x-access-token@github.com/${slug}.git`,
);

propTest(
  "every github.com remote URL gives its owner/repo",
  property(owner, repo, remoteUrl, (o, r, url) => {
    expect(normalizeGitHubSlug(url(`${o}/${r}`))).toBe(`${o}/${r}`);
  }),
);

const otherHostUrl = gen.constantFrom(
  (slug: string) => `git@gitlab.com:${slug}.git`,
  (slug: string) => `https://gitlab.com/${slug}.git`,
  (slug: string) => `ssh://git@codeberg.org:22/${slug}.git`,
  (slug: string) => `https://github.example.com/${slug}`,
  (slug: string) => `git@github.com.evil.test:${slug}.git`,
);

propTest(
  "remotes on other hosts never count as github.com",
  property(owner, repo, otherHostUrl, (o, r, url) => {
    expect(normalizeGitHubSlug(url(`${o}/${r}`))).toBeNull();
  }),
);

propTest(
  "the commit guard refuses the base branch under a foreign upstream",
  property(owner, repo, remoteUrl, (o, r, url) => {
    const remotes = parseRemotes(
      [
        `origin\tgit@github.com:me/${r}.git (fetch)`,
        `origin\tgit@github.com:me/${r}.git (push)`,
        `upstream\t${url(`${o}/${r}`)} (fetch)`,
        `upstream\t${url(`${o}/${r}`)} (push)`,
      ].join("\n"),
    );

    expect(
      branchProtectionError({
        remotes,
        myOwners: ["me"],
        branch: "dev",
        baseBranch: "dev",
        maintainedForkBranch: null,
      }),
    ).not.toBeNull();
  }),
);

/** The repository config with `schedule` as its activity schedule. */
const repoWithSchedule = (schedule: string) => {
  const config = parseDotGitConfigText(
    [
      "schema_version: 2",
      "repositories:",
      '  - name: "r"',
      '    path: "/tmp/r"',
      '    github: "o/r"',
      "    aliases: []",
      "    agent_oxlint: false",
      "    activity:",
      "      enabled: true",
      `      schedule: ${JSON.stringify(schedule)}`,
      "    notifications:",
      "      enabled: true",
      '      schedule: "* * * * *"',
      "      bar:",
      "        ignore_bot_activity: true",
    ].join("\n"),
    "/tmp/dot-git.yml",
  );

  return config.repositories[0];
};

const active = (schedule: string, at: Date) => {
  const repo = repoWithSchedule(schedule);

  if (!repo) throw new Error(`Schedule rejected: ${schedule}`);

  return gitRepoCheckActive(repo, "activity", at);
};

// Any minute across two years, so every weekday and month comes up.
const moment = gen
  .int({ min: 0, max: 2 * 366 * 24 * 60 })
  .map((minutes) => new Date(2026, 0, 1, 0, minutes));

/** Expressions cron(5) treats as the same schedule. */
const sameSchedule = gen.constantFrom(
  ["* * * * 7", "* * * * 0"],
  ["* * * * 1-7", "* * * * *"],
  ["* * * * mon-fri", "* * * * 1-5"],
  ["* * * jan *", "* * * 1 *"],
);

propTest(
  "schedules cron(5) treats as equal fire together",
  property(sameSchedule, moment, ([left, right], at) => {
    expect(active(left, at)).toBe(active(right, at));
  }),
);

/** Valid cron(5) items for each field, by position. */
const validItems: readonly (readonly string[])[] = [
  ["*", "0", "59", "*/15", "5-10", "0-30/10", "1,2,3"],
  ["*", "0", "23", "*/2", "9-17", "9/3"],
  ["*", "1", "31", "1-15", "*/7", "?"],
  ["*", "1", "12", "jan", "Jun-aug", "*/3"],
  ["*", "0", "7", "mon-fri", "SUN", "1-7", "sat,sun", "?"],
];

/** Items cron(5) rejects for each field, by position. */
const invalidItems: readonly (readonly string[])[] = [
  ["60", "mon", "5-1", "*/0", "1-", "1,,2", "1.5", "x"],
  ["24", "-1", "*/", "jan", "a-b"],
  ["0", "32", "15-1", "sun", "1/0"],
  ["0", "13", "dec-jan", "mon", "foo"],
  ["8", "fri-mon", "jan", "sunday", "1-8"],
];

const fieldItems = (items: readonly (readonly string[])[]) =>
  gen.tuple(
    ...([0, 1, 2, 3, 4] as const).map((index) =>
      gen.constantFrom(...(items[index] ?? ["*"])),
    ),
  );

propTest(
  "schedules valid in cron(5) pass validation",
  property(fieldItems(validItems), (fields) => {
    expect(repoWithSchedule(fields.join(" "))).toBeDefined();
  }),
);

propTest(
  "a field cron(5) rejects fails validation",
  property(
    fieldItems(validItems),
    gen.int({ min: 0, max: 4 }),
    fieldItems(invalidItems),
    (fields, index, bad) => {
      const schedule = fields.map((item, at) =>
        at === index ? bad[at] : item,
      );

      expect(repoWithSchedule(schedule.join(" "))).toBeUndefined();
    },
  ),
);

propTest(
  "a day of month and a weekday together fire on either, as in cron(5)",
  property(
    gen.int({ min: 1, max: 28 }),
    gen.int({ min: 0, max: 6 }),
    moment,
    (day, weekday, at) => {
      expect(active(`* * ${day} * ${weekday}`, at)).toBe(
        active(`* * ${day} * *`, at) || active(`* * * * ${weekday}`, at),
      );
    },
  ),
);

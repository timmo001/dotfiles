/**
 * Tear property test for `appendGitRepository`, which adds a repository to
 * dot-git.yml by editing its text. A failure prints a replay token:
 * `PBT_REPLAY=<token> bun test -t '<name>$'`.
 */
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { expect } from "bun:test";
import { appendGitRepository } from "../../src/lib/gitRepoConfig.js";
import { parseDotGitConfigText } from "../../src/services/GitConfig.js";

/** Configs with no repositories yet, laid out the ways a hand-kept file is. */
const emptyConfig = gen.constantFrom(
  "schema_version: 2\nrepositories: []\n",
  "schema_version: 2\nrepositories: [] # none yet\n",
  "schema_version: 2\nrepositories: []",
  "schema_version: 2\r\nrepositories: []\r\n",
  "---\n# comment\nschema_version: 2\n\nrepositories: []\n\nbrowsers:\n  work:\n    - launch-work-browser\n",
  "schema_version: 2\nbrowsers:\n  work:\n    - a\n\nrepositories: []\n# trailing comment\n",
);

const name = gen
  .stringOf(
    gen.constantFrom(
      "a",
      "B",
      " ",
      "-",
      ":",
      "#",
      '"',
      "'",
      "\\",
      "é",
      "[",
      "{",
    ),
    { maxLength: 8 },
  )
  .map((text) => `R${text}z`);

/** A repository as the real parser builds it, named `repoName`. */
const repository = (repoName: string, index: number, aliases: number) => {
  const config = parseDotGitConfigText(
    [
      "schema_version: 2",
      "repositories:",
      `  - name: ${JSON.stringify(repoName)}`,
      `    path: ${JSON.stringify(`/srv/repos/${index}`)}`,
      `    github: "o/r${index}"`,
      `    aliases: ${JSON.stringify(
        Array.from({ length: aliases }, (_, n) => `r${index}x${n}`),
      )}`,
      "    agent_oxlint: false",
      "    activity:",
      "      enabled: true",
      '      schedule: "* * * * *"',
      "    notifications:",
      "      enabled: false",
      "      schedule: work",
      "      bar:",
      "        ignore_bot_activity: true",
    ].join("\n"),
    "/tmp/dot-git.yml",
  );

  const repo = config.repositories[0];

  if (!repo) throw new Error(config.diagnostics.join("; "));

  return repo;
};

propTest(
  "appending repositories keeps every one, in order",
  property(
    emptyConfig,
    gen.uniqueArray(name, { minLength: 1, maxLength: 4 }),
    gen.int({ min: 0, max: 2 }),
    (source, names, aliases) => {
      let text: string = source;

      for (const [index, repoName] of names.entries()) {
        text = appendGitRepository(text, repository(repoName, index, aliases));

        const config = parseDotGitConfigText(text, "/tmp/dot-git.yml");

        expect(config.diagnostics).toEqual([]);
        expect(config.repositories.map((repo) => repo.name)).toEqual(
          names.slice(0, index + 1),
        );
      }

      // Everything before the list is kept byte for byte.
      const head = source.slice(0, source.indexOf("repositories:"));

      expect(text.startsWith(head)).toBe(true);
    },
  ),
);

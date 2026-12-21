import { Effect } from "effect";
import { gitItemFromGitHubUrl, gitItemLink } from "../git/itemLinks.js";
import { isAgent } from "../lib/agent.js";

/**
 * `dot link git`: the `dot://` link for each GitHub issue or pull request URL.
 * The Git panel no longer lists issues or pull requests, so none is listed and
 * none has an icon link. Prints JSON with `json` or under an AI agent.
 */
export const linkGit = (options: {
  readonly urls: readonly string[];
  readonly json: boolean;
}) =>
  Effect.sync(() => {
    const results = options.urls.map((url) => {
      const item = gitItemFromGitHubUrl(url);

      return {
        url,
        link: item ? gitItemLink(item) : null,
        listed: false,
        markdown: null,
      };
    });

    if (options.json || isAgent()) {
      process.stdout.write(`${JSON.stringify(results)}\n`);

      return;
    }

    for (const result of results)
      process.stdout.write(
        `${result.url}  ${
          result.link
            ? "not listed in the Git panel"
            : "not a GitHub issue or pull request"
        }\n`,
      );
  });

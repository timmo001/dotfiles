/** A GitHub issue or pull request a `dot://git/...` link points at. */
export interface GitItem {
  readonly kind: "issue" | "pull";
  /** GitHub `owner/repo` slug. */
  readonly repo: string;
  readonly number: number;
}

const SLUG = "([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)";

const DEEP_LINK = new RegExp(`^/(issue|pull)/${SLUG}/(\\d{1,9})/?$`);

const GITHUB_PATH = new RegExp(`^/${SLUG}/(issues|pull)/(\\d{1,9})/?$`);

const GITHUB_PULL_PATH = new RegExp(`^/${SLUG}/pull/(\\d{1,9})(?:/.*)?$`);

/** Parse `dot://git/issue/<owner>/<repo>/<n>` or `dot://git/pull/...`. */
export function parseGitItemLink(link: string): GitItem | undefined {
  const url = URL.parse(link);

  if (url?.protocol !== "dot:" || url.hostname !== "git") return undefined;

  const [, kind, repo, number] = DEEP_LINK.exec(url.pathname) ?? [];

  return (kind === "issue" || kind === "pull") && repo && number
    ? { kind, repo, number: Number(number) }
    : undefined;
}

/** The item a GitHub issue or pull request URL points at, ignoring anchors and query strings. */
export function gitItemFromGitHubUrl(link: string): GitItem | undefined {
  const url = URL.parse(link);

  if (url?.hostname !== "github.com") return undefined;

  const [, repo, kind, number] = GITHUB_PATH.exec(url.pathname) ?? [];

  return repo && number
    ? {
        kind: kind === "issues" ? "issue" : "pull",
        repo,
        number: Number(number),
      }
    : undefined;
}

/** The pull request a GitHub URL points at, from any of its tabs, such as `/changes`. */
export function pullRequestFromGitHubUrl(link: string): GitItem | undefined {
  const url = URL.parse(link);

  if (url?.hostname !== "github.com") return undefined;

  const [, repo, number] = GITHUB_PULL_PATH.exec(url.pathname) ?? [];

  return repo && number
    ? { kind: "pull", repo, number: Number(number) }
    : undefined;
}

/** The `dot://` link for an item; it opens the item's GitHub page. */
export const gitItemLink = (item: GitItem) =>
  `dot://git/${item.kind}/${item.repo}/${item.number}`;

/** The item's GitHub page. */
export const gitItemGitHubUrl = (item: GitItem) =>
  `https://github.com/${item.repo}/${item.kind === "issue" ? "issues" : "pull"}/${item.number}`;

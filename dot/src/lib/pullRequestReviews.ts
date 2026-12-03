import { Api, PullRequest, type GitHubError } from "@timmo001/effect-gh";
import { Effect, Match, Schema } from "effect";
import { gitCurrentBranch, gitHead, gitRemoteOrigin } from "./git.js";
import { formatCause } from "./schema.js";

/** A GitHub actor that may be missing when the account was deleted. */
export const Login = Schema.NullOr(Schema.Struct({ login: Schema.String }));

/** Login for display, with GitHub's `ghost` placeholder for deleted accounts. */
export const authorLogin = (login: typeof Login.Type) =>
  login?.login ?? "ghost";

/** Minimization fields shared by reviews and review comments. */
export const Minimized = {
  isMinimized: Schema.Boolean,
  minimizedReason: Schema.NullOr(Schema.String),
};

/** One review thread comment; `body` is omitted when the query skips bodies. */
export const ReviewComment = Schema.Struct({
  id: Schema.String,
  body: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  url: Schema.String,
  author: Login,
  pullRequestReview: Schema.NullOr(Schema.Struct({ id: Schema.String })),
  ...Minimized,
});

/** Decoded {@link ReviewComment}. */
export type ReviewComment = typeof ReviewComment.Type;

/** A pull request review thread selected by {@link reviewThreadFields}. */
export const ReviewThread = Schema.Struct({
  id: Schema.String,
  isResolved: Schema.Boolean,
  isOutdated: Schema.Boolean,
  path: Schema.String,
  line: Schema.NullOr(Schema.Int),
  originalLine: Schema.NullOr(Schema.Int),
  resolvedBy: Login,
  comments: Schema.Struct({
    totalCount: Schema.Int,
    nodes: Schema.Array(ReviewComment),
  }),
});

/** Decoded {@link ReviewThread}. */
export type ReviewThread = typeof ReviewThread.Type;

/**
 * GraphQL selection for a review thread node matching {@link ReviewThread}.
 * `bodies` names a Boolean variable that gates comment bodies, keeping
 * many-pull-request queries small; omit it to always select bodies.
 */
export const reviewThreadFields = (options: {
  readonly comments: number;
  readonly bodies?: `$${string}`;
}) =>
  `id isResolved isOutdated path line originalLine
  resolvedBy { login }
  comments(first: ${options.comments}) {
    totalCount
    nodes {
      id ${options.bodies ? `body @include(if: ${options.bodies})` : "body"} createdAt url isMinimized minimizedReason
      author { login }
      pullRequestReview { id }
    }
  }`;

/** Why a thread no longer needs attention, or `undefined` while it is open. */
export function threadStatus(thread: ReviewThread): string | undefined {
  const [first] = thread.comments.nodes;

  if (first?.isMinimized)
    return `minimized as ${first.minimizedReason ?? "unknown"}`;

  if (thread.isResolved) return `resolved by ${authorLogin(thread.resolvedBy)}`;
}

/** Whether a thread is neither resolved nor minimized. */
export const isOpenThread = (thread: ReviewThread) =>
  threadStatus(thread) === undefined;

/** Thread location as `path:line`, preferring the current line. */
export const threadLocation = (thread: ReviewThread) =>
  `${thread.path}:${thread.line ?? thread.originalLine ?? "?"}${thread.isOutdated ? " (outdated)" : ""}`;

/** Markdown block quote of a comment body. */
export const quote = (body: string) =>
  body
    .trim()
    .split("\n")
    .map((line) => (line ? `> ${line}` : ">"))
    .join("\n");

/** One-line description of a GitHub API failure. */
export const ghErrorMessage = (error: GitHubError) =>
  Match.value(error).pipe(
    Match.tags({
      GitHubHttpError: (error) =>
        `GitHub answered ${error.status}: ${error.message.trim()}`,
      GitHubGraphQLError: (error) =>
        error.errors.map((entry) => entry.message).join("; "),
      GitHubTimeoutError: (error) =>
        `GitHub timed out after ${error.timeoutMs}ms`,
      GitHubNetworkError: (error) =>
        `GitHub could not be reached: ${formatCause(error.cause)}`,
      GitHubDecodeError: (error) =>
        `unexpected GitHub response: ${formatCause(error.cause)}`,
      GitHubInvalidOptionsError: (error) =>
        `invalid GitHub options: ${formatCause(error.cause)}`,
      GitHubFileError: (error) => formatCause(error.cause),
    }),
    Match.exhaustive,
  );

/** Run one GitHub GraphQL query and decode the response. */
export const graphql = Effect.fn("graphql")(function* <
  S extends Schema.Constraint,
>(
  query: string,
  variables: Readonly<Record<string, string | number | boolean | null>>,
  schema: S,
) {
  return yield* Api.json(
    {
      endpoint: "graphql",
      method: "POST",
      body: { query, variables },
    },
    schema,
  );
});

/** Shortened commit SHA for display. */
export const shortSha = (sha: string) => sha.slice(0, 9);

/** A pull request resolved to its repository and head commit. */
export interface PullRequestRef {
  /** Pull request number. */
  readonly number: number;
  /** Pull request title. */
  readonly title: string;
  /** Pull request web URL. */
  readonly url: string;
  /** Repository owner. */
  readonly owner: string;
  /** Repository name. */
  readonly name: string;
  /** Repository slug as `owner/name`. */
  readonly repo: string;
  /** Head commit SHA when resolved. */
  readonly head: string;
}

/** A pull request URL that does not name a GitHub repository. */
export class PullRequestUrlError extends Schema.TaggedError<PullRequestUrlError>()(
  "PullRequestUrlError",
  { url: Schema.String },
) {}

/** A pull request that could not be found from the current checkout. */
export class PullRequestLookupError extends Schema.TaggedError<PullRequestLookupError>()(
  "PullRequestLookupError",
  { message: Schema.String },
) {}

/** The `owner/name` slug of a GitHub remote URL, or `undefined` for any other remote. */
export const repositoryFromRemote = (url: string) => {
  const match = /github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(
    url.trim(),
  );

  return match?.[1] && match[2] ? `${match[1]}/${match[2]}` : undefined;
};

/** The GitHub `owner/name` of the current directory's `origin` remote. */
export const currentRepository = Effect.fn("currentRepository")(function* (
  cwd: string = process.cwd(),
) {
  const slug = repositoryFromRemote(yield* gitRemoteOrigin(cwd));

  if (slug === undefined)
    return yield* new PullRequestLookupError({
      message: "the current directory has no GitHub origin remote; pass --repo",
    });

  return slug;
});

const HeadPull = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["OPEN", "CLOSED", "MERGED"]),
  headRefOid: Schema.String,
  headRefName: Schema.String,
  headRepository: Schema.NullOr(
    Schema.Struct({ nameWithOwner: Schema.String }),
  ),
});

type HeadPull = typeof HeadPull.Type;

const HeadPulls = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.Struct({
      pullRequests: Schema.Struct({ nodes: Schema.Array(HeadPull) }),
    }),
  }),
});

// Search's `head:` qualifier matches branch names that begin with the word, so
// `fix` also returns `fix-login`, and only the newest page is kept. The
// connection filter is the branch name itself.
const HEAD_PULLS_QUERY = `query($owner: String!, $name: String!, $branch: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(
      headRefName: $branch
      states: [OPEN, CLOSED, MERGED]
      first: 20
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      nodes {
        number title url state headRefOid headRefName
        headRepository { nameWithOwner }
      }
    }
  }
}`;

/**
 * The pull request for this checkout when several share the branch name, such
 * as GitHub's `patch-1`: this commit's open one, then an open one from this
 * repository, then any open one, then this commit's closed one.
 */
const chooseCurrentPullRequest = (
  pulls: readonly HeadPull[],
  branch: string,
  repository: string,
  head: string,
) => {
  const slug = repository.split("/").slice(-2).join("/");
  const found = pulls.filter((pr) => pr.headRefName === branch);
  const open = found.filter((pr) => pr.state === "OPEN");
  const sha = head.trim();
  const onOrigin = (pr: HeadPull) => pr.headRepository?.nameWithOwner === slug;
  const sameCommit = (pr: HeadPull) => sha !== "" && pr.headRefOid === sha;

  return (
    open.find(sameCommit) ??
    open.find(onOrigin) ??
    open[0] ??
    found.find(sameCommit) ??
    found[0]
  );
};

/**
 * Look up a pull request. `undefined` selects the current branch's pull
 * request by its exact head ref name.
 */
export const viewPullRequest = Effect.fn("viewPullRequest")(function* (
  selector: number | undefined,
  repo: string | undefined,
) {
  const repository = repo ?? (yield* currentRepository());

  if (selector !== undefined)
    return yield* PullRequest.get({
      selector,
      repository,
      fields: ["number", "title", "url", "state", "headRefOid"],
    });

  const branch = yield* gitCurrentBranch(process.cwd());

  if (branch === "" || branch === "HEAD")
    return yield* new PullRequestLookupError({
      message: "the current directory is not on a branch; pass a number",
    });

  const [owner, name] = repository.split("/").slice(-2);

  if (!owner || !name)
    return yield* new PullRequestLookupError({
      message: `unrecognised repository: ${repository}`,
    });

  const response = yield* graphql(
    HEAD_PULLS_QUERY,
    { owner, name, branch },
    HeadPulls,
  );

  // A missing commit only drops the "this checkout" preference.
  const head = yield* gitHead(process.cwd()).pipe(
    Effect.orElseSucceed(() => ""),
  );

  const pr = chooseCurrentPullRequest(
    response.data.repository.pullRequests.nodes,
    branch,
    repository,
    head,
  );

  if (!pr)
    return yield* new PullRequestLookupError({
      message: `no pull request for branch ${branch} in ${repository}`,
    });

  return pr;
});

/** Resolve a pull request to its repository and head commit. */
export const resolvePullRequest = Effect.fn("resolvePullRequest")(function* (
  selector: number | undefined,
  repo: string | undefined,
) {
  const pr = yield* viewPullRequest(selector, repo);
  const match = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/\d+/.exec(pr.url);

  if (!match?.[1] || !match[2])
    return yield* new PullRequestUrlError({ url: pr.url });

  return {
    number: pr.number,
    title: pr.title,
    url: pr.url,
    owner: match[1],
    name: match[2],
    repo: `${match[1]}/${match[2]}`,
    head: pr.headRefOid,
  } satisfies PullRequestRef;
});

/** One-line description of a pull request lookup failure. */
export const pullRequestLookupMessage = (
  error: GitHubError | PullRequestUrlError | PullRequestLookupError,
) =>
  Match.value(error).pipe(
    Match.tag(
      "PullRequestUrlError",
      (error) => `Unrecognised pull request URL: ${error.url}`,
    ),
    Match.tag(
      "PullRequestLookupError",
      (error) => `Could not resolve the pull request: ${error.message}`,
    ),
    Match.orElse(
      (error) => `Could not resolve the pull request: ${ghErrorMessage(error)}`,
    ),
  );

/** A submitted, pending or dismissed pull request review. */
export const Review = Schema.Struct({
  id: Schema.String,
  state: Schema.String,
  submittedAt: Schema.NullOr(Schema.String),
  body: Schema.String,
  url: Schema.String,
  author: Login,
  commit: Schema.NullOr(Schema.Struct({ oid: Schema.String })),
  ...Minimized,
});

/** Decoded {@link Review}. */
export type Review = typeof Review.Type;

const ReviewFields = {
  reviewRequests: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        requestedReviewer: Schema.NullOr(
          Schema.Struct({
            __typename: Schema.String,
            login: Schema.optionalKey(Schema.String),
          }),
        ),
      }),
    ),
  }),
  reviews: Schema.Struct({ nodes: Schema.Array(Review) }),
  reviewThreads: Schema.Struct({
    pageInfo: Schema.Struct({
      hasNextPage: Schema.Boolean,
      endCursor: Schema.NullOr(Schema.String),
    }),
    nodes: Schema.Array(ReviewThread),
  }),
};

const ReviewPage = Schema.Struct(ReviewFields);

const ReviewResponse = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.Struct({ pullRequest: ReviewPage }),
  }),
});

const REVIEW_FIELDS = `reviewRequests(first: 50) {
  nodes { requestedReviewer { __typename ... on Bot { login } ... on User { login } } }
}
reviews(last: 100) {
  nodes {
    id state submittedAt body url isMinimized minimizedReason
    author { login }
    commit { oid }
  }
}
reviewThreads(first: 100, after: $cursor) {
  pageInfo { hasNextPage endCursor }
  nodes { ${reviewThreadFields({ comments: 100 })} }
}`;

const REVIEW_QUERY = `query($owner: String!, $name: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) { ${REVIEW_FIELDS} }
  }
}`;

const BranchResponse = Schema.Struct({
  data: Schema.Struct({
    repository: Schema.Struct({
      ref: Schema.NullOr(
        Schema.Struct({
          associatedPullRequests: Schema.Struct({
            nodes: Schema.Array(
              Schema.Struct({
                number: Schema.Int,
                title: Schema.String,
                url: Schema.String,
                headRefOid: Schema.String,
                ...ReviewFields,
              }),
            ),
          }),
        }),
      ),
    }),
  }),
});

// A ref's associated pull requests are those with it as their head, so a
// fork's branch of the same name never matches.
const BRANCH_QUERY = `query($owner: String!, $name: String!, $ref: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    ref(qualifiedName: $ref) {
      associatedPullRequests(states: OPEN, first: 1, orderBy: { field: UPDATED_AT, direction: DESC }) {
        nodes { number title url headRefOid ${REVIEW_FIELDS} }
      }
    }
  }
}`;

/** Reviews, every review thread and outstanding bot review requests of one pull request. */
export interface ReviewState {
  /** The latest 100 reviews, including pending and dismissed ones. */
  readonly reviews: readonly Review[];
  /** Every review thread, open or not. */
  readonly threads: readonly ReviewThread[];
  /** Bot logins with a review still requested. */
  readonly botRequests: readonly string[];
}

/** Complete a review state from its first page, following every later page of threads. */
const completeReviews = Effect.fn("completeReviews")(function* (
  pr: Pick<PullRequestRef, "owner" | "name" | "number">,
  page: typeof ReviewPage.Type,
) {
  const threads: ReviewThread[] = [...page.reviewThreads.nodes];
  let { pageInfo } = page.reviewThreads;

  while (pageInfo.hasNextPage && pageInfo.endCursor !== null) {
    const response: typeof ReviewResponse.Type = yield* graphql(
      REVIEW_QUERY,
      {
        owner: pr.owner,
        name: pr.name,
        number: pr.number,
        cursor: pageInfo.endCursor,
      },
      ReviewResponse,
    );

    const next = response.data.repository.pullRequest.reviewThreads;

    threads.push(...next.nodes);
    pageInfo = next.pageInfo;
  }

  return {
    reviews: page.reviews.nodes,
    threads,
    botRequests: page.reviewRequests.nodes.flatMap((node) =>
      node.requestedReviewer?.__typename === "Bot" &&
      node.requestedReviewer.login
        ? [node.requestedReviewer.login]
        : [],
    ),
  } satisfies ReviewState;
});

/** Fetch the review state of a pull request, following every page of threads. */
export const fetchReviews = Effect.fn("fetchReviews")(function* (
  pr: Pick<PullRequestRef, "owner" | "name" | "number">,
) {
  const response = yield* graphql(
    REVIEW_QUERY,
    { owner: pr.owner, name: pr.name, number: pr.number, cursor: null },
    ReviewResponse,
  );

  return yield* completeReviews(pr, response.data.repository.pullRequest);
});

/**
 * Find a branch's open pull request and fetch its review state in the same
 * query. `null` when the branch has no open pull request.
 */
export const fetchBranchReviews = Effect.fn("fetchBranchReviews")(function* (
  repository: Pick<PullRequestRef, "owner" | "name">,
  branch: string,
) {
  const response = yield* graphql(
    BRANCH_QUERY,
    {
      owner: repository.owner,
      name: repository.name,
      ref: `refs/heads/${branch}`,
      cursor: null,
    },
    BranchResponse,
  );

  const [node] =
    response.data.repository.ref?.associatedPullRequests.nodes ?? [];

  if (!node) return null;

  const pr = {
    number: node.number,
    title: node.title,
    url: node.url,
    owner: repository.owner,
    name: repository.name,
    repo: `${repository.owner}/${repository.name}`,
    head: node.headRefOid,
  } satisfies PullRequestRef;

  return { pr, state: yield* completeReviews(pr, node) };
});

const BADGE =
  /<picture>(?:(?!<\/picture>)[\s\S])*?<img [^>]*alt="([^"]*)"[^>]*>[\s\S]*?<\/picture>/g;

/** Review body with GitHub badge images, such as Copilot's severity, reduced to their alt text. */
export const plainBadges = (body: string) => body.replace(BADGE, "[$1]");

const SECTION =
  /<details>\s*<summary>((?:(?!<\/summary>)[\s\S])*?)<\/summary>((?:(?!<details)[\s\S])*?)<\/details>/g;

const OVERVIEW = /what changed|resolved since last review/i;

/** A finding in a review body that has no review thread. */
export interface BodyFinding {
  /** Finding title, from its collapsed section's summary. */
  readonly title: string;
  /** Finding text, usually naming its `path:line`. */
  readonly text: string;
  /** The review whose body holds it. */
  readonly review: Review;
}

/**
 * Copilot findings that exist only in a review body, such as a previously
 * missed issue in unchanged code or comments suppressed for low confidence.
 * Sections that link to a review thread, or summarise the change, are skipped.
 */
export function bodyFindings(review: Review): readonly BodyFinding[] {
  if (
    review.isMinimized ||
    review.state === "DISMISSED" ||
    !/copilot/i.test(authorLogin(review.author))
  )
    return [];

  return [...plainBadges(review.body).matchAll(SECTION)].flatMap(
    ([, summary = "", text = ""]) => {
      const title = summary.replace(/<[^>]+>/g, "").trim();

      return OVERVIEW.test(title) || text.includes("#discussion_r")
        ? []
        : [{ title, text: text.trim(), review }];
    },
  );
}

/** Submitted reviews, newest first. */
const submittedReviews = (reviews: readonly Review[]) =>
  [...reviews]
    .filter((review) => review.state !== "PENDING")
    .sort((a, b) => (b.submittedAt ?? "").localeCompare(a.submittedAt ?? ""));

/** Thread-less findings in the latest review from each author. */
export function reviewBodyFindings(
  reviews: readonly Review[],
): readonly BodyFinding[] {
  const seen = new Set<string>();

  return submittedReviews(reviews).flatMap((review) => {
    const reviewer = authorLogin(review.author);

    if (seen.has(reviewer)) return [];
    seen.add(reviewer);

    return bodyFindings(review);
  });
}

function renderComment(comment: ReviewComment): string {
  const hidden = comment.isMinimized
    ? ` (minimized as ${comment.minimizedReason ?? "unknown"})`
    : "";

  return `**${authorLogin(comment.author)}** at ${comment.createdAt}${hidden} (${comment.url}):\n\n${quote(comment.body ?? "")}\n`;
}

/** Markdown review dump: reviews newest first, open threads in full, dismissed threads with replies only. */
export function renderReviews(pr: PullRequestRef, state: ReviewState): string {
  const { reviews, threads, botRequests } = state;

  const submitted = new Map(
    reviews.map((review) => [review.id, review.submittedAt ?? ""]),
  );

  const threadTime = (thread: ReviewThread) => {
    const [first] = thread.comments.nodes;

    return (
      (first?.pullRequestReview && submitted.get(first.pullRequestReview.id)) ||
      first?.createdAt ||
      ""
    );
  };

  const ordered = [...threads].sort((a, b) =>
    threadTime(b).localeCompare(threadTime(a)),
  );

  const open = ordered.filter(isOpenThread);
  const dismissed = ordered.filter((thread) => !isOpenThread(thread));

  const out: string[] = [
    `## Reviews for #${pr.number}: ${pr.title}`,
    "",
    `Head ${shortSha(pr.head)}. ${pr.url}`,
  ];

  if (botRequests.length > 0)
    out.push(`Review still requested from: ${botRequests.join(", ")}`);

  out.push("", "### Reviews (newest first)", "");

  const sortedReviews = submittedReviews(reviews);

  if (sortedReviews.length === 0) out.push("None.", "");

  const latestByAuthor = new Set<string>();

  for (const review of sortedReviews) {
    const commit = review.commit?.oid;
    const reviewer = authorLogin(review.author);
    const superseded = latestByAuthor.has(reviewer);

    latestByAuthor.add(reviewer);
    const older = commit && commit !== pr.head ? " (older commit)" : "";

    out.push(
      `#### ${reviewer} ${review.state} at ${review.submittedAt ?? "?"} on ${commit ? shortSha(commit) : "?"}${older}`,
      review.url,
      "",
    );

    if (review.isMinimized || review.state === "DISMISSED")
      out.push(
        `Dismissed${review.isMinimized ? ` (minimized as ${review.minimizedReason ?? "unknown"})` : ""}; body omitted.`,
        "",
      );
    else if (superseded)
      out.push(
        "Superseded by a later review from the same author; body omitted.",
        "",
      );
    else if (review.body.trim()) out.push(quote(plainBadges(review.body)), "");
  }

  const findings = reviewBodyFindings(reviews);

  if (findings.length > 0) {
    out.push(
      `### Review body findings (${findings.length})`,
      "",
      "In a review body with no thread, often in code the pull request did not change. Triage them like open threads; with no thread to reply in, reply in a pull request comment.",
      "",
    );

    for (const finding of findings)
      out.push(
        `#### ${finding.title}`,
        "",
        `From ${authorLogin(finding.review.author)}: ${finding.review.url}`,
        "",
        quote(finding.text),
        "",
      );
  }

  out.push(`### Open threads (${open.length})`, "");

  for (const thread of open) {
    out.push(`#### ${threadLocation(thread)} [${thread.id}]`, "");
    out.push(...thread.comments.nodes.map(renderComment));
  }

  out.push(
    `### Dismissed threads (${dismissed.length})`,
    "",
    "Resolved or minimized by a maintainer. Treat as guidance: a resolution with no reply usually means it was addressed; replies explain won't-fix or incorrect feedback.",
    "",
  );

  for (const thread of dismissed) {
    const replies = thread.comments.nodes.slice(1);
    const [first] = thread.comments.nodes;

    out.push(
      `#### ${threadLocation(thread)} [${thread.id}] ${threadStatus(thread)}`,
      "",
      `Started by ${authorLogin(first?.author ?? null)}: ${first?.url ?? ""}`,
      "",
    );

    if (replies.length === 0) out.push("No reply.", "");
    else out.push(...replies.map(renderComment));
  }

  return out.join("\n");
}

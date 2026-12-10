/**
 * @file Hand a pushed pull request to Upkeep's Shepherd after `dot git commit
 * --push`.
 *
 * Shepherd watches a pull request's CI, checks, reviews and conflicts once
 * you push, and fixes what comes in from a copy of the session you pushed
 * from. So after a push to a branch other than the default, this hands it the
 * open pull request from the branch, or else the branch alone, which
 * joins once its pull request opens, with an export of the OpenCode session
 * the commit came from, that session's newest Plannotator Inbox thread and
 * this machine. Someone else's pull request goes as theirs, so Shepherd asks
 * before doing anything on it. While Shepherd is paused it hands over
 * nothing, so carrying on doesn't start on stale pushes. Then it lets go of
 * the stacks the session held from Shepherd while it worked on them. Nothing
 * here ever fails the commit: without `upkeep`, or on any error, it says why
 * and carries on.
 */

import { hostname } from "node:os";
import { join } from "node:path";
import { Api } from "@timmo001/effect-gh";
import { Effect, FileSystem, Option, Schema } from "effect";
import { gitOutput } from "../lib/git.js";
import { ENV, envString } from "../lib/env.js";
import { HOME_DIR } from "../lib/paths.js";
import { CommandExecutor } from "../services/CommandExecutor.js";
import { normalizeGitHubSlug } from "../services/GitConfig.js";
import { parseDefaultBranch } from "./remotes.js";

const OPENCODE = join(HOME_DIR, ".local", "bin", "opencode2");

/** What decides where a push goes to Shepherd. */
export interface HandoffInput {
  /** The pushed branch, empty when detached. */
  readonly branch: string;
  /** The repository's default branch, or null when it can't be told. */
  readonly defaultBranch: string | null;
  /** The pull request `gh` found for the branch, by its URL. */
  readonly pull: string | null;
  /** `git remote -v`, to name the repository a branch alone goes to. */
  readonly remotes: string;
}

/**
 * The target to hand Shepherd: the pull request's URL, or
 * `owner/name:branch` on the repository pull requests go to (`upstream`
 * when there is one, as for a fork, else `origin`). None for the default
 * branch, a detached head, or a repository not on GitHub. Pure.
 */
export function handoffTarget(input: HandoffInput): string | null {
  if (input.branch === "") return null;

  if (
    input.defaultBranch !== null &&
    input.branch.toLowerCase() === input.defaultBranch.toLowerCase()
  )
    return null;

  if (input.pull !== null) return input.pull;

  const { repo } = pushedTo(input.remotes);

  return repo === null ? null : `${repo}:${input.branch}`;
}

/** Where a push's pull requests go, and who owns the pushed branch. */
export interface PushedTo {
  readonly repo: string | null;
  readonly owner: string | null;
}

/**
 * The repository pull requests go to (`upstream` when there is one, as for
 * a fork, else `origin`) and who owns the pushed branch (`origin`'s owner),
 * from `git remote -v`. Pure.
 */
export function pushedTo(remotes: string): PushedTo {
  const slugOf = (name: string) =>
    remotes
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .filter(([remote]) => remote === name)
      .map(([, url]) => normalizeGitHubSlug(url ?? ""))
      .find((slug) => slug !== null) ?? null;

  const origin = slugOf("origin");

  return {
    repo: slugOf("upstream") ?? origin,
    owner: origin?.split("/")[0] ?? null,
  };
}

const Pulls = Schema.Array(
  Schema.Struct({
    html_url: Schema.String,
    user: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  }),
);

const User = Schema.Struct({ login: Schema.String });

const Listed = Schema.fromJsonString(Schema.Struct({ paused: Schema.Boolean }));

const Threads = Schema.fromJsonString(
  Schema.Struct({
    threads: Schema.Array(Schema.Struct({ thread_id: Schema.String })),
  }),
);

/** Run a command for its trimmed output, or none on any failure. */
const output = (cmd: string, args: readonly string[]) =>
  Effect.gen(function* () {
    const executor = yield* CommandExecutor;

    return yield* executor.run(cmd, args).pipe(
      Effect.map((text) => Option.some(text.trim())),
      Effect.orElseSucceed(() => Option.none<string>()),
    );
  });

const readGit = (args: readonly string[]) =>
  gitOutput(args).pipe(
    Effect.map((text) => text.trim()),
    Effect.orElseSucceed(() => ""),
  );

/** Write a line to stderr. */
const say = (text: string) => Effect.sync(() => process.stderr.write(text));

/** Hand the pushed branch's pull request to Shepherd. */
const handOver = Effect.gen(function* () {
  const executor = yield* CommandExecutor;
  const fs = yield* FileSystem.FileSystem;

  const branch = yield* readGit(["branch", "--show-current"]);
  const head = yield* readGit(["symbolic-ref", "refs/remotes/origin/HEAD"]);
  const remotes = yield* readGit(["remote", "-v"]);
  const { repo, owner } = pushedTo(remotes);

  // The open pull request from this branch, a fork's included
  const [pull] =
    repo === null || owner === null || branch === ""
      ? []
      : yield* Api.json(
          {
            endpoint: `repos/${repo}/pulls?state=open&per_page=1&head=${encodeURIComponent(`${owner}:${branch}`)}`,
            method: "GET",
          },
          Pulls,
        ).pipe(Effect.orElseSucceed((): typeof Pulls.Type => []));

  const target = handoffTarget({
    branch,
    defaultBranch: head === "" ? null : parseDefaultBranch(head, "origin"),
    pull: pull?.html_url ?? null,
    remotes,
  });

  if (target === null) return;

  // A paused Shepherd takes nothing new, so carrying on starts nothing stale
  const paused = Option.flatMap(
    yield* output("upkeep", ["shepherd", "list", "--json"]),
    (json) => Schema.decodeOption(Listed)(json),
  );

  if (Option.isSome(paused) && paused.value.paused) {
    yield* say(
      `[dot git commit] Shepherd is paused, so ${target} wasn't handed to it\n`,
    );

    return;
  }

  const args = ["shepherd", "add", target];

  // Someone else's pull request starts at Strict, waiting for your pick
  const login = yield* Api.json({ endpoint: "user", method: "GET" }, User).pipe(
    Effect.map(({ login }) => login),
    Effect.orElseSucceed(() => null),
  );

  if (
    pull?.user != null &&
    login !== null &&
    pull.user.login.toLowerCase() !== login.toLowerCase()
  )
    args.push("--theirs");

  // A copy of this session is what its fixes start from
  const session = envString(ENV.OPENCODE_SESSION_ID);
  let exportFile: string | null = null;

  if (session !== undefined && session !== "") {
    const exported = yield* output(OPENCODE, ["session", "export", session]);

    if (Option.isSome(exported)) {
      exportFile = yield* fs.makeTempFile({ prefix: "dot-shepherd-" });
      yield* fs.writeFileString(exportFile, exported.value);
      args.push("--session", session, "--export", exportFile);
    }

    // The thread this session reports in, where Shepherd reports too
    const thread = Option.flatMap(
      yield* output("plannotator", [
        "inbox",
        "call",
        "read_thread",
        '{"limit":1}',
      ]),
      (json) => Schema.decodeOption(Threads)(json),
    );

    const threadId = Option.flatMap(thread, ({ threads }) =>
      Option.fromNullishOr(threads[0]?.thread_id),
    );

    if (Option.isSome(threadId)) args.push("--thread", threadId.value);
  }

  args.push(
    "--machine",
    envString(ENV.OMARCHY_HOST) ?? hostname().split(".")[0] ?? hostname(),
  );

  const handed = yield* executor.run("upkeep", args).pipe(
    Effect.map((text) => `[dot git commit] ${text.trim()}\n`),
    Effect.catch((error) =>
      Effect.succeed(
        `[dot git commit] warning: couldn't hand ${target} to Shepherd: ${error.stderr.trim() || error.message}\n`,
      ),
    ),
  );

  if (exportFile !== null) yield* fs.remove(exportFile).pipe(Effect.ignore);

  yield* say(handed);
});

/**
 * Let Shepherd carry on with the stacks this session held while it worked
 * on them (`upkeep shepherd hold`): a push is the end of that work. Says so
 * only when it let go of something; an older `upkeep` without `release`
 * says nothing.
 */
const releaseHolds = Effect.gen(function* () {
  const session = envString(ENV.OPENCODE_SESSION_ID);

  if (session === undefined || session === "") return;

  const released = yield* output("upkeep", [
    "shepherd",
    "release",
    "--session",
    session,
  ]);

  if (Option.isSome(released) && released.value.startsWith("Shepherd"))
    yield* say(`[dot git commit] ${released.value}\n`);
});

/**
 * Hand the pushed branch's pull request to Shepherd, then let go of what
 * this session held. Says what it did on stderr, and never fails.
 */
export const handToShepherd = Effect.fn("gitCommit.handToShepherd")(
  function* () {
    const executor = yield* CommandExecutor;

    if ((yield* executor.exitCode("upkeep", ["--version"])) !== 0) return;

    yield* handOver;
    yield* releaseHolds;
  },
  Effect.catchCause(() =>
    say(
      "[dot git commit] warning: couldn't hand the push to Shepherd; the commit and push stand\n",
    ),
  ),
);

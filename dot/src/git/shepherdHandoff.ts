/**
 * @file Hand a pushed pull request to Upkeep's Shepherd, with `dot git commit
 * --push --shepherd` or `dot git shepherd`.
 *
 * Shepherd watches a pull request's CI, checks, reviews and conflicts once
 * you push, and fixes what comes in from a copy of the session you pushed
 * from. It's opt in: a pull request joins only when you ask, with
 * `--shepherd` on the push or `dot git shepherd` afterwards, never by itself.
 * Handing over sends the open pull request from a branch other than the
 * default, or else the branch alone, which joins once its pull request
 * opens, with an export of the OpenCode session the commit came from, that
 * session's newest Plannotator Inbox thread and this machine. A later push
 * to one Shepherd already looks after sends it again, so its fixes start from
 * the latest session. Someone else's pull request goes as theirs, so Shepherd
 * asks before doing anything on it. While Shepherd is paused it hands over
 * nothing, so carrying on doesn't start on stale pushes. Every push then lets
 * go of the stacks the session held from Shepherd while it worked on them.
 * Nothing here ever fails the commit: without `upkeep`, or on any error, it
 * says why and carries on.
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
    number: Schema.Int,
    html_url: Schema.String,
    user: Schema.NullOr(Schema.Struct({ login: Schema.String })),
  }),
);

const User = Schema.Struct({ login: Schema.String });

const Listed = Schema.fromJsonString(
  Schema.Struct({
    paused: Schema.Boolean,
    prs: Schema.Array(
      Schema.Struct({
        repo: Schema.String,
        number: Schema.NullOr(Schema.Int),
        branch: Schema.String,
      }),
    ),
  }),
);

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

/** How a hand-over goes: who's asking, and whether it may add a new one. */
interface HandOver {
  /** Prefix for what it says, such as `[dot git commit]`. */
  readonly label: string;
  /** Add the pull request when Shepherd isn't looking after it yet. */
  readonly add: boolean;
}

/**
 * Hand the current branch's pull request to Shepherd: always when `add`,
 * otherwise only to send one it already looks after the latest session.
 */
const handOver = Effect.fn("gitCommit.shepherdHandOver")(function* ({
  label,
  add,
}: HandOver) {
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

  if (target === null) {
    if (add)
      yield* say(
        `${label} nothing to hand Shepherd: this is the default branch, a detached head or not on GitHub\n`,
      );

    return;
  }

  const listed = Option.flatMap(
    yield* output("upkeep", ["shepherd", "list", "--json"]),
    (json) => Schema.decodeOption(Listed)(json),
  );

  // Opt in only: a push sends Shepherd one it already has, never a new one
  const known = Option.exists(listed, ({ prs }) =>
    prs.some(
      (pr) =>
        pr.repo.toLowerCase() === repo?.toLowerCase() &&
        (pr.branch === branch ||
          (pull !== undefined && pr.number === pull.number)),
    ),
  );

  if (!add && !known) {
    if (Option.isSome(listed))
      yield* say(
        `${label} Shepherd isn't looking after ${target}; hand it over only if asked, with dot git shepherd\n`,
      );

    return;
  }

  // A paused Shepherd takes nothing new, so carrying on starts nothing stale
  if (Option.exists(listed, ({ paused }) => paused)) {
    yield* say(
      `${label} Shepherd is paused, so ${target} wasn't handed to it\n`,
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
    Effect.map((text) => `${label} ${text.trim()}\n`),
    Effect.catch((error) =>
      Effect.succeed(
        `${label} warning: couldn't hand ${target} to Shepherd: ${error.stderr.trim() || error.message}\n`,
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
 * After a push, hand the branch's pull request to Shepherd when `add` (the
 * push's `--shepherd`) or when it already looks after it, then let go of
 * what this session held. Says what it did on stderr, and never fails.
 */
export const handToShepherd = Effect.fn("gitCommit.handToShepherd")(
  function* (add: boolean) {
    const executor = yield* CommandExecutor;

    if ((yield* executor.exitCode("upkeep", ["--version"])) !== 0) return;

    yield* handOver({ label: "[dot git commit]", add });
    yield* releaseHolds;
  },
  Effect.catchCause(() =>
    say(
      "[dot git commit] warning: couldn't hand the push to Shepherd; the commit and push stand\n",
    ),
  ),
);

/**
 * `dot git shepherd`: hand the current branch's pushed pull request to
 * Shepherd, with this session, once you've asked for it. Says what it did
 * on stderr.
 */
export const addToShepherd = Effect.fn("gitShepherd.add")(
  function* () {
    const executor = yield* CommandExecutor;

    if ((yield* executor.exitCode("upkeep", ["--version"])) !== 0)
      return yield* say(
        "[dot git shepherd] upkeep isn't installed, so there's no Shepherd to hand it to\n",
      );

    yield* handOver({ label: "[dot git shepherd]", add: true });
  },
  Effect.catchCause(() =>
    say("[dot git shepherd] warning: couldn't hand the branch to Shepherd\n"),
  ),
);

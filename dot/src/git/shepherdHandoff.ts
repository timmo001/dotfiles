/**
 * @file Hand a pushed branch's open pull request to Upkeep's Shepherd, with
 * `dot git commit --push --shepherd` or `dot git shepherd`.
 *
 * Shepherd watches a pull request's CI, checks, reviews and conflicts, and
 * fixes what comes in. It's opt in: a pull request joins only when you ask,
 * with `--shepherd` on the push or `dot git shepherd` afterwards, never by
 * itself, and only once it's open. One Shepherd is looking after isn't added
 * again, as that resets its setting and hours; one it has stopped on is
 * handed back with its own. A push without `--shepherd` only says when
 * Shepherd isn't looking after the branch's pull request.
 * Nothing here ever fails the commit: without `upkeep`, or on any error, it
 * carries on.
 */

import { Api } from "@timmo001/effect-gh";
import { Effect, Option, Result, Schema } from "effect";
import { gitOutput } from "../lib/git.js";
import {
  CommandExecutor,
  type CommandError,
} from "../services/CommandExecutor.js";
import { normalizeGitHubSlug } from "../services/GitConfig.js";
import { parseDefaultBranch } from "./remotes.js";

/** What decides which pull request a push could hand to Shepherd. */
export interface HandoffInput {
  /** The pushed branch, empty when detached. */
  readonly branch: string;
  /** The repository's default branch, or null when it can't be told. */
  readonly defaultBranch: string | null;
  /** `git remote -v`. */
  readonly remotes: string;
}

/** Where to look for the pushed branch's open pull request. */
export interface PullQuery {
  /** The repository pull requests go to. */
  readonly repo: string;
  /** The pushed branch as `owner:branch`. */
  readonly head: string;
}

/**
 * The open pull request to look for: on the repository pull requests go to
 * (`upstream` when there is one, as for a fork, else `origin`), from the
 * branch on `origin`. None for the default branch, a detached head, or a
 * repository not on GitHub. Pure.
 */
export function pullQuery(input: HandoffInput): PullQuery | null {
  if (input.branch === "") return null;

  if (
    input.defaultBranch !== null &&
    input.branch.toLowerCase() === input.defaultBranch.toLowerCase()
  )
    return null;

  const { repo, owner } = pushedTo(input.remotes);

  return repo === null || owner === null
    ? null
    : { repo, head: `${owner}:${input.branch}` };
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
    base: Schema.Struct({
      repo: Schema.Struct({ full_name: Schema.String }),
    }),
  }),
);

const Listed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      repo: Schema.String,
      number: Schema.Int,
      state: Schema.String,
      setting: Schema.optionalKey(Schema.String),
      hours: Schema.optionalKey(Schema.String),
    }),
  ),
);

/** Shepherd's entry for a pull request, stopped ones included. Pure. */
export function shepherded(
  listed: typeof Listed.Type,
  repo: string,
  number: number,
): (typeof Listed.Type)[number] | undefined {
  return listed.find(
    (pr) =>
      pr.number === number && pr.repo.toLowerCase() === repo.toLowerCase(),
  );
}

const Refusal = Schema.fromJsonString(
  Schema.Struct({
    error: Schema.Union([
      // A refused pull request comes with its reason and no message
      Schema.Struct({ reason: Schema.String }),
      Schema.Struct({ message: Schema.String }),
    ]),
  }),
);

/** Why an `upkeep` command failed, in Upkeep's words where it gave them. */
const upkeepReason = (error: CommandError) =>
  Option.match(Schema.decodeOption(Refusal)(error.stderr), {
    onNone: () => error.stderr.trim() || error.message,
    onSome: ({ error }) => ("reason" in error ? error.reason : error.message),
  });

const readGit = (args: readonly string[]) =>
  gitOutput(args).pipe(
    Effect.map((text) => text.trim()),
    Effect.orElseSucceed(() => ""),
  );

/** Write a line to stderr. */
const say = (text: string) => Effect.sync(() => process.stderr.write(text));

/** How a hand-over goes: who's asking, and whether it may add one. */
interface HandOver {
  /** Prefix for what it says, such as `[dot git commit]`. */
  readonly label: string;
  /** Add the pull request when Shepherd isn't looking after it yet. */
  readonly add: boolean;
}

/**
 * Hand the current branch's open pull request to Shepherd when `add`,
 * otherwise only say that it isn't looking after it.
 */
const handOver = Effect.fn("gitCommit.shepherdHandOver")(function* ({
  label,
  add,
}: HandOver) {
  const executor = yield* CommandExecutor;

  /** Say why nothing was handed over, only to someone who asked. */
  const explain = (text: string) =>
    add ? say(`${label} ${text}\n`) : Effect.void;

  const branch = yield* readGit(["branch", "--show-current"]);
  const head = yield* readGit(["symbolic-ref", "refs/remotes/origin/HEAD"]);

  const query = pullQuery({
    branch,
    defaultBranch: head === "" ? null : parseDefaultBranch(head, "origin"),
    remotes: yield* readGit(["remote", "-v"]),
  });

  if (query === null)
    return yield* explain(
      "nothing to hand Shepherd: this is the default branch, a detached head or not on GitHub",
    );

  // The open pull request from this branch, a fork's included
  const pulls = yield* Api.json(
    {
      endpoint: `repos/${query.repo}/pulls?state=open&per_page=1&head=${encodeURIComponent(query.head)}`,
      method: "GET",
    },
    Pulls,
  ).pipe(Effect.option);

  if (Option.isNone(pulls))
    return yield* explain(
      `warning: couldn't ask GitHub for ${branch}'s open pull request, so nothing was handed to Shepherd`,
    );

  const [pull] = pulls.value;

  if (pull === undefined)
    return yield* explain(
      `nothing handed to Shepherd: ${branch} has no open pull request; open it, then run dot git shepherd`,
    );

  const repo = pull.base.repo.full_name;

  const listed = yield* executor.run("upkeep", ["github", "shepherdList"]).pipe(
    Effect.mapError(upkeepReason),
    Effect.flatMap((json) =>
      Schema.decodeEffect(Listed)(json).pipe(
        Effect.mapError(() => "its list couldn't be understood"),
      ),
    ),
    Effect.result,
  );

  if (Result.isFailure(listed))
    return yield* explain(
      `warning: couldn't read Shepherd's list, so ${pull.html_url} wasn't handed to it: ${listed.failure}`,
    );

  const known = shepherded(listed.success, repo, pull.number);

  if (known !== undefined && known.state !== "stopped")
    return yield* explain(`Shepherd already has ${pull.html_url}`);

  if (!add)
    return yield* say(
      `${label} Shepherd isn't looking after ${pull.html_url}; hand it over only if asked, with dot git shepherd\n`,
    );

  // A stopped one goes back under its own entry, so nothing is reset
  const handed = yield* executor
    .run("upkeep", [
      "github",
      "shepherdAdd",
      "--json",
      JSON.stringify({
        repo: known?.repo ?? repo,
        number: pull.number,
        setting: known?.setting,
        hours: known?.hours,
      }),
    ])
    .pipe(
      Effect.as(
        `handed ${pull.html_url}${known === undefined ? "" : " back"} to Shepherd`,
      ),
      Effect.catch((error) =>
        Effect.succeed(
          `warning: couldn't hand ${pull.html_url} to Shepherd: ${upkeepReason(error)}`,
        ),
      ),
    );

  yield* explain(handed);
});

const hasUpkeep = Effect.gen(function* () {
  const executor = yield* CommandExecutor;

  // `run`, as `exitCode` dies when there's no such command
  return yield* executor.run("upkeep", ["--version"]).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
});

/**
 * After a push, hand the branch's open pull request to Shepherd when `add`
 * (the push's `--shepherd`), otherwise only say when it isn't looking after
 * it. Says what it did on stderr, and never fails.
 */
export const handToShepherd = Effect.fn("gitCommit.handToShepherd")(
  function* (add: boolean) {
    if (yield* hasUpkeep)
      return yield* handOver({ label: "[dot git commit]", add });

    if (add)
      yield* say(
        "[dot git commit] upkeep isn't installed, so there's no Shepherd to hand it to\n",
      );
  },
  (effect, add) =>
    Effect.catchCause(effect, () =>
      add
        ? say(
            "[dot git commit] warning: couldn't hand the push to Shepherd; the commit and push stand\n",
          )
        : Effect.void,
    ),
);

/**
 * `dot git shepherd`: hand the current branch's open pull request to
 * Shepherd, once you've asked for it. Says what it did on stderr.
 */
export const addToShepherd = Effect.fn("gitShepherd.add")(
  function* () {
    if (!(yield* hasUpkeep))
      return yield* say(
        "[dot git shepherd] upkeep isn't installed, so there's no Shepherd to hand it to\n",
      );

    yield* handOver({ label: "[dot git shepherd]", add: true });
  },
  Effect.catchCause(() =>
    say(
      "[dot git shepherd] warning: couldn't hand the pull request to Shepherd\n",
    ),
  ),
);

import { join, resolve } from "node:path";
import { NodeServices } from "@effect/platform-node";
import { Tool } from "@opencode/schema/tool";
import { layer as ghClientLayer, Repository } from "@timmo001/effect-gh/cli";
import { Duration, Effect, FileSystem, Layer, Schema } from "effect";
import { agentMade, lands, markAgentMade, theirRepositories } from "./agent-worktrees";
import { clean, type Copy, describeLost, keep, keptUntil, saveBranch, saveStash, saveWork, worktrees } from "./git-saved";
import {
  type ClientNamespace,
  clientTools,
  commandExists,
  type Redirect,
  runCli,
  runCliText,
  tailLines,
  toToolError,
} from "./tool";

const tool = clientTools(Layer.empty);

const ghLayer = ghClientLayer().pipe(Layer.provide(NodeServices.layer));

const directory = Schema.optionalKey(
  Schema.String.check(Schema.isStartingWith("/")).annotate({
    description: "An absolute directory to run in instead of the session's",
  }),
);

/** A revision, kept from starting with a dash so it can't pass as an option. */
const Rev = Schema.String.check(Schema.isPattern(/^[^-]/)).annotate({
  description: "A revision, such as HEAD, main, origin/main~2, a SHA or a range like main..HEAD",
});

const paths = Schema.optionalKey(Schema.Array(Schema.String)).annotate({
  description: "Limit to these paths or pathspecs",
});

const cwd = (input: { readonly directory?: string }, context: { readonly directory: string }) =>
  input.directory ?? context.directory;

const git = (args: readonly string[], dir: string, timeout: Duration.Input = "1 minute") =>
  runCliText("git", ["--no-pager", ...args], { cwd: dir, timeout });

const fetchArgs = (input: {
  readonly remote?: string;
  readonly all?: boolean;
  readonly prune?: boolean;
  readonly tags?: boolean;
}) => [
  "fetch",
  ...(input.all ? ["--all"] : [input.remote ?? "origin"]),
  ...(input.prune ? ["--prune"] : []),
  ...(input.tags ? ["--tags"] : []),
];

const pullArgs = (input: { readonly remote?: string; readonly branch?: string; readonly rebase?: boolean }) => [
  "pull",
  input.rebase ? "--rebase" : "--ff-only",
  ...(input.remote === undefined && input.branch === undefined ? [] : [input.remote ?? "origin"]),
  ...(input.branch === undefined ? [] : [input.branch]),
];

const submoduleArgs = (input: {
  readonly paths?: readonly string[];
  readonly init?: boolean;
  readonly recursive?: boolean;
}) => [
  "submodule",
  "update",
  ...(input.init ? ["--init"] : []),
  ...(input.recursive ? ["--recursive"] : []),
  ...pathArgs(input),
];

const gitJob = (args: readonly string[], dir: string) => ({ command: "git", args: ["--no-pager", ...args], cwd: dir });

const pathArgs = (input: { readonly paths?: readonly string[] }) =>
  input.paths === undefined || input.paths.length === 0 ? [] : ["--", ...input.paths];

const flag = (name: string, value: boolean | undefined) => (value ? [name] : []);

const option = (name: string, value: string | number | undefined) =>
  value === undefined ? [] : [`${name}=${value}`];

const lines = (text: string) => (text === "" ? [] : text.split("\n"));

const SEPARATOR = "\x1f";

/** Rows of fields split on the unit separator, as objects keyed by `keys`. */
const records = (text: string, keys: readonly string[]) =>
  lines(text).map((line): Record<string, string> =>
    Object.fromEntries(line.split(SEPARATOR).map((value, index) => [keys[index] ?? String(index), value])),
  );

/**
 * Run a git command that changes the repository, returning what it printed, or undefined when it
 * printed nothing. Both streams are kept together, so a conflict's report survives a failure.
 */
const gitChange = (args: readonly string[], dir: string, timeout: Duration.Input = "2 minutes") =>
  runCli("git", ["--no-pager", ...args], {
    cwd: dir,
    timeout,
    mergeStderr: true,
    // Continuing a merge, rebase or cherry-pick keeps its message instead of waiting on an editor.
    env: { GIT_EDITOR: "true", GIT_TERMINAL_PROMPT: "0" },
  }).pipe(
    Effect.flatMap((run) =>
      run.exitCode === 0
        ? Effect.succeed(run.stdout.trim() || undefined)
        : Effect.fail(
            new Tool.Error({
              message: `git ${args[0]} exited ${run.exitCode}\n${tailLines(run.stdout)}`,
              metadata: { exitCode: run.exitCode },
            }),
          ),
    ),
  );

const Action = Schema.Literals(["continue", "abort"]).annotate({
  description: "Continue or abort the one in progress instead of starting one",
});

const ActionOrSkip = Schema.Literals(["continue", "abort", "skip"]).annotate({
  description: "Continue, abort or skip the commit in progress instead of starting one",
});

/** Start a merge, rebase or cherry-pick with `args`, or act on the one in progress. */
const sequence = (
  command: string,
  input: { readonly directory?: string; readonly action?: string },
  context: { readonly directory: string },
  args: readonly string[] | undefined,
) =>
  input.action !== undefined
    ? gitChange([command, `--${input.action}`], cwd(input, context))
    : args === undefined
      ? Effect.fail(new Tool.Error({ message: `git ${command} needs a revision to start, or an action` }))
      : gitChange([command, ...args], cwd(input, context));

const GITHUB_URL =
  /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/;

/** OWNER/REPO when a clone source is a github.com URL. */
const githubRepository = (source: string) => {
  const match = GITHUB_URL.exec(source);

  return match === null ? undefined : `${match[1]}/${match[2]}`;
};

/** Where a clone of a GitHub repository goes: the destination, or the repository's name. */
const cloneDestination = (input: { readonly directory?: string; readonly destination?: string }, repository: string) => {
  const destination = input.destination ?? repository.split("/")[1] ?? repository;

  return input.directory === undefined ? destination : join(input.directory, destination);
};

const cloneRedirect = (input: {
  readonly directory?: string;
  readonly source: string;
  readonly destination?: string;
  readonly depth?: number;
}): Redirect | undefined => {
  const repository = githubRepository(input.source);

  if (repository === undefined) return undefined;

  const destination = cloneDestination(input, repository);

  return {
    namespace: "gh",
    tool: "repo_clone",
    input:
      input.depth === undefined
        ? { repository, directory: destination }
        : { repository, directory: destination, depth: input.depth },
    reason: "gh clones GitHub repositories with your gh login and adds an upstream remote to forks",
  };
};

const depthArgs = (depth: number | undefined) => (depth === undefined ? [] : [`--depth=${depth}`]);

/** An atomic push of each rev to its branch, forced only while the remote branch is at the expected SHA. */
const pushWithLeaseArgs = (input: {
  readonly remote?: string;
  readonly refs: readonly { readonly rev: string; readonly branch: string; readonly expected: string }[];
}) => [
  "push",
  "--atomic",
  ...input.refs.map((ref) => `--force-with-lease=refs/heads/${ref.branch}:${ref.expected}`),
  "--",
  input.remote ?? "origin",
  ...input.refs.map((ref) => `${ref.rev}:refs/heads/${ref.branch}`),
];

/** A refspec that can only add to the remote: no force, no deletion, no option and no wildcard. */
const SafeRefspec = Schema.String.check(Schema.isPattern(/^(?![-+:^])[^\s:*]+(?::[^\s:*+]+)?$/)).annotate({
  description: "A branch, tag or source:destination, never forced with + and never deleting with :branch",
});

interface PushInput {
  readonly directory?: string;
  readonly remote?: string;
  readonly refspecs?: readonly string[];
  readonly setUpstream?: boolean;
  readonly tags?: boolean;
  readonly dryRun?: boolean;
}

const pushArgs = (input: PushInput, remote: string, refspecs: readonly string[]) => [
  "push",
  ...flag("--set-upstream", input.setUpstream),
  ...flag("--tags", input.tags),
  ...flag("--dry-run", input.dryRun),
  "--",
  remote,
  ...refspecs,
];

/**
 * What an ordinary push sends and where. Every refspec is spelled source:destination, so a remote's
 * configured push refspecs can't remap one into a forced update.
 */
const planPush = (input: PushInput, context: { readonly directory: string }) =>
  Effect.gen(function* () {
    const dir = cwd(input, context);
    const read = (args: readonly string[]) => git(args, dir).pipe(Effect.orElseSucceed(() => ""));
    const current = yield* read(["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const configured = (key: string) => read(["config", "--get", key]);

    const remote =
      input.remote ??
      ((current === "" ? "" : yield* configured(`branch.${current}.pushRemote`)) ||
        (yield* configured("remote.pushDefault")) ||
        (current === "" ? "" : yield* configured(`branch.${current}.remote`)) ||
        "origin");

    const named = input.refspecs ?? (input.tags ? [] : current === "" ? undefined : [current]);

    if (named === undefined)
      return yield* Effect.fail(new Tool.Error({ message: "HEAD is detached, so name what to push in refspecs" }));

    const refs = yield* Effect.forEach(named, (refspec) => {
      const [source = refspec, destination] = refspec.split(":");
      const target = destination ?? (source === "HEAD" || source === "@" ? current : source);

      return target === ""
        ? Effect.fail(new Tool.Error({ message: "HEAD is detached, so give HEAD a destination branch" }))
        : Effect.succeed({ source, target });
    });

    const urls = lines(yield* read(["remote", "get-url", "--push", "--all", remote]));
    const repositories = new Set((urls.length === 0 ? [remote] : urls).map((url) => githubRepository(url)?.toLowerCase()));
    const [repository] = repositories;
    // A remote that isn't one GitHub repository is named, marked so its name can't read as owner/repo.

    const destination =
      repositories.size === 1 && repository !== undefined ? repository : remote.includes("/") ? `remote:${remote}` : remote;

    const args = pushArgs(
      input,
      remote,
      refs.map((ref) => `${ref.source}:${ref.target}`),
    );

    return {
      resource: [destination, ...refs.map((ref) => ref.target.replace(/^refs\/heads\//, "")), ...flag("--tags", input.tags)].join(" "),
      job: gitJob(args, dir),
      run: gitChange(args, dir, "5 minutes"),
    };
  });

const URL_PASSWORD = /\b(https?:\/\/)[^/\s?#]*@|\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@?#]*):[^/\s?#]*@/gi;

const withoutCredentials = (text: string) =>
  text.replace(URL_PASSWORD, (_, web: string | undefined, other: string | undefined) =>
    web === undefined ? `${other}:***@` : `${web}***@`,
  );

const SECRET_KEY = /(?:extraheader|token|password|smtppass|secret)$/i;

interface ConfigInput {
  readonly directory?: string;
  readonly key?: string;
  readonly all?: boolean;
  readonly list?: boolean;
  readonly scope?: "local" | "global" | "system" | "worktree";
  readonly showOrigin?: boolean;
}

/** Read configuration with the flags that can't change it, hiding credentials. */
const readConfig = (input: ConfigInput, context: { readonly directory: string }) =>
  Effect.gen(function* () {
    const key = input.key;

    if (!input.list && key === undefined)
      return yield* Effect.fail(new Tool.Error({ message: "config needs a key, or list: true" }));

    const args = [
      "--no-pager",
      "config",
      "-z",
      ...(input.scope === undefined ? [] : [`--${input.scope}`]),
      ...(input.showOrigin ? ["--show-scope", "--show-origin"] : []),
      ...(input.list || key === undefined ? ["--list"] : [input.all ? "--get-all" : "--get", key]),
    ];

    const run = yield* runCli("git", args, { cwd: cwd(input, context), timeout: "1 minute" });

    // Exit 1 without a word is a key that isn't set.
    const unset = !input.list && run.exitCode === 1 && run.stderr.trim() === "";

    if (run.exitCode !== 0 && !unset)
      return yield* Effect.fail(
        new Tool.Error({
          message: `git config exited ${run.exitCode}\n${withoutCredentials(tailLines(run.stderr || run.stdout))}`,
        }),
      );

    const fields = unset ? [] : run.stdout.split("\0").slice(0, -1);
    const width = input.showOrigin ? 3 : 1;

    const entries = Array.from({ length: fields.length / width }, (_, index) => {
      const record = fields.slice(index * width, (index + 1) * width);
      const payload = record.at(-1) ?? "";
      const split = payload.indexOf("\n");
      // A listing pairs each key with its value; a lookup prints only the value.
      const name = input.list ? (split === -1 ? payload : payload.slice(0, split)) : (key ?? "");
      const raw = input.list ? (split === -1 ? null : payload.slice(split + 1)) : payload;
      const value = raw === null ? null : SECRET_KEY.test(name) ? "***" : withoutCredentials(raw);
      // Undefined fields are left out of the result's JSON.
      const origin = input.showOrigin ? withoutCredentials(record[1] ?? "") : undefined;

      return {
        scope: input.showOrigin ? record[0] : undefined,
        origin,
        key: input.list ? withoutCredentials(name) : undefined,
        value,
      };
    });

    const values = input.list || input.showOrigin ? entries : entries.map((entry) => entry.value);

    return input.list || input.all ? values : (values[0] ?? null);
  });

/** Git's own refusal reads better than a question about work that couldn't be looked at. */
const succeeds = (args: readonly string[], dir: string) =>
  git(args, dir).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

/**
 * A call that copies what it would throw away before the permission check, then runs. When no copy
 * can hold everything it goes through `discard`, and otherwise the tool's own permission applies.
 */
const discarding = (call: {
  readonly tool: string;
  readonly target: string;
  readonly resource?: string;
  readonly copy: (save: boolean) => Effect.Effect<Copy, Tool.Error>;
  readonly act: (copy: Copy) => Effect.Effect<string | undefined, Tool.Error>;
}) =>
  Effect.gen(function* () {
    const attempted = (save: boolean) =>
      call.copy(save).pipe(
        Effect.catch((error) =>
          Effect.succeed<Copy>({
            lost: [`uncommitted work (not copied: ${error.message.trim().replaceAll("\n", " ")})`],
            state: "uncopied",
          }),
        ),
      );

    const first = yield* attempted(true);

    const run = Effect.gen(function* () {
      const now = yield* attempted(false);

      if (now.state !== first.state)
        return yield* Effect.fail(
          new Tool.Error({ message: "The work changed after it was checked, so nothing was removed. Call it again." }),
        );

      const output = yield* call.act(first);

      const report = [
        output,
        first.recover === undefined ? undefined : `Get it back until ${keptUntil()} with: ${first.recover}`,
        first.commits === undefined || first.commits.length === 0
          ? undefined
          : `The copy also keeps these commits, which no branch, tag or remote held: ${first.commits.join(", ")}`,
        first.lost.length === 0 ? undefined : `Not copied: ${first.lost.join(", ")}`,
      ];

      return report.filter((line) => line !== undefined).join("\n") || undefined;
    });

    return first.lost.length === 0
      ? { resource: call.resource, run, copy: first }
      : {
          permission: { namespace: "git", tool: "discard", alwaysAsk: true },
          resource: `${call.tool} ${clean(call.target)} ${describeLost(first.lost)}`,
          run,
          copy: first,
        };
  });

/** Delete a branch or stash, keeping the commit git says it removed should that not be the one copied. */
const deleteCommit = (args: readonly string[], dir: string, kind: string, name: string, copy: Copy) =>
  Effect.gen(function* () {
    const output = yield* gitChange(args, dir);
    const removed = /\((?:was )?([0-9a-f]{7,64})\)/.exec(output ?? "")?.[1];

    if (removed === undefined || copy.state.startsWith(removed) || copy.state === "uncopied") return output;

    const ref = yield* keep(dir, kind, name, removed);

    return `${output}\nIt had moved since it was copied; ${removed} is kept as ${ref}.`;
  });

const removeWorktree = (
  input: { readonly directory?: string; readonly path: string; readonly force?: boolean; readonly lose?: readonly string[] },
  context: { readonly directory: string },
) =>
  Effect.gen(function* () {
    const dir = cwd(input, context);

    if (!(yield* succeeds(["rev-parse", "--git-dir"], dir))) return undefined;

    const list = yield* worktrees(dir);
    const fs = yield* FileSystem.FileSystem;
    const real = (path: string) => fs.realPath(path).pipe(Effect.orElseSucceed(() => resolve(path)));
    const wanted = yield* real(resolve(dir, input.path));

    const listed = yield* Effect.forEach(list, (worktree) =>
      Effect.map(real(worktree.path), (path) => ({ path, listed: worktree.path })),
    );

    // Git also takes a worktree's last path parts, when only one ends that way.
    const exact = listed.filter((worktree) => worktree.path === wanted);
    const matches = exact.length > 0 ? exact : listed.filter((worktree) => worktree.listed.endsWith(`/${input.path}`));
    const [match] = matches;

    if (match === undefined || matches.length > 1)
      return yield* Effect.fail(new Tool.Error({ message: `No one worktree is at ${input.path}; see worktree_list` }));

    const main = list[0]?.path ?? dir;

    // Git refuses to remove the main worktree.
    if (match.listed === main) return undefined;

    // Without force git also refuses one with changes, so there's nothing to copy for it.
    const status = ["--no-optional-locks", "status", "--porcelain", "--ignore-submodules=none"];
    // Removing it takes any repository inside, which makes it no longer only the agents' own.
    const inside = yield* Effect.promise(() => theirRepositories(match.listed));
    const agents = agentMade(match.listed) && inside.length === 0;
    const label = `${agents ? "agent" : "other"} ${clean(match.listed)}`;

    // The permission rules tell these apart by the resource: only losing something from a worktree agents didn't
    // make is judged as a discard.
    const judged = (lost: readonly string[], run: Effect.Effect<string | undefined, Tool.Error>) => {
      const loses = lost.length === 0 ? "" : ` ${describeLost(lost)}`;

      return agents || lost.length === 0
        ? { resource: `${label}${loses}`, run }
        : {
            permission: { namespace: "git", tool: "discard", alwaysAsk: true },
            resource: `worktree_remove ${label}${loses}`,
            run,
          };
    };

    const remove = (force: boolean | undefined) =>
      gitChange(["worktree", "remove", ...flag("--force", force), "--", match.listed], main);

    // Without force git refuses one with changes, so there's nothing to judge or copy.
    if (!input.force && (yield* git(status, match.listed).pipe(Effect.orElseSucceed(() => ""))) !== "")
      return yield* Effect.fail(
        new Tool.Error({
          message: `Nothing was removed: ${match.listed} has modified or untracked files. With force they're copied first.`,
        }),
      );

    const prepared = yield* discarding({
      tool: "worktree_remove",
      target: match.listed,
      copy: (save) => saveWork(match.listed, {}, save),
      // With nothing to discard, leaving force off has git refuse should that stop being true.
      act: (copy) => remove(input.force && (copy.ref !== undefined || copy.lost.length > 0)),
    });

    const { state } = prepared.copy;
    const lost = [...new Set([...prepared.copy.lost, ...inside])];

    if (agents && state === "uncopied")
      return yield* Effect.fail(new Tool.Error({ message: `Nothing was removed, as it ${lost.join(", ")}` }));

    if (state !== "uncopied" && lost.length > 0) {
      const names = lost.map((entry) => entry.replace(/ \(\d+ MB, too large to copy\)$/, ""));
      const named = new Set(input.lose);

      if (named.size !== names.length || names.some((name) => !named.has(name)))
        return yield* Effect.fail(
          new Tool.Error({
            message: `Nothing was removed. No copy can hold these:\n${lost.join("\n")}\nMove what you need, then call again with lose naming exactly these: ${JSON.stringify(names)}`,
          }),
        );
    }

    return judged(lost, prepared.run);
  }).pipe(Effect.provide(NodeServices.layer));

const restoreArgs = (input: {
  readonly paths: readonly string[];
  readonly staged?: boolean;
  readonly both?: boolean;
  readonly source?: string;
}) => [
  "restore",
  "--no-recurse-submodules",
  ...(input.both ? ["--staged", "--worktree"] : flag("--staged", input.staged)),
  ...option("--source", input.source),
  "--",
  ...input.paths,
];

/** Git repositories through the git CLI: status, history, diffs and other reads, plus fetch. */
export const gitNamespace: ClientNamespace = {
  kind: "client",
  command: "git",
  description:
    "Git in the session's directory, or another with directory: status, log, show, diff, grep, files and trees, blame, branches, tags, remotes, config, refs, reflog, stashes, worktrees and in-memory merges, plus fetch, pull, clone, staging, restoring and removing files, switching and deleting branches, adding, removing and pruning worktrees, stashing, merges, rebases, cherry-picks, submodules, fast-forward pushes and pushing existing commits with a lease. Commit and push new work with dot.git_commit; pull requests, forks and other GitHub work go through gh.",
  available: commandExists("git"),
  tools: [
    tool({
      name: "status",
      description: "Read the branch, its upstream and ahead/behind counts, and changed, staged and untracked files.",
      access: "read",
      pinned: true,
      input: Schema.Struct({ directory, paths }),
      run: (input, context) => git(["status", "--short", "--branch", ...pathArgs(input)], cwd(input, context)),
    }),
    tool({
      name: "log",
      description:
        "List commits, newest first, with their SHA, author, date, subject and refs, or with count, only how many there are. exclude lists a stacked branch's own commits, such as rev: branch, exclude: [parent, main].",
      access: "read",
      pinned: true,
      input: Schema.Struct({
        directory,
        rev: Schema.optionalKey(Rev),
        exclude: Schema.optionalKey(Schema.Array(Rev)).annotate({
          description: "Leave out commits reachable from these, as ^rev",
        }),
        paths,
        limit: Schema.optionalKey(Schema.Int).annotate({
          description: "How many commits, 20 by default, or every one with count",
        }),
        since: Schema.optionalKey(Schema.String).annotate({ description: "Such as 2 days ago or 2026-10-01" }),
        author: Schema.optionalKey(Schema.String),
        grep: Schema.optionalKey(Schema.String).annotate({ description: "A pattern the message must match" }),
        body: Schema.optionalKey(Schema.Boolean).annotate({ description: "Include each commit's full message" }),
        merges: Schema.optionalKey(Schema.Literals(["only", "none"])).annotate({
          description: "Only merge commits, or none of them",
        }),
        reverse: Schema.optionalKey(Schema.Boolean).annotate({
          description: "Oldest first, applied after limit picks the newest",
        }),
        cherryPick: Schema.optionalKey(Schema.Boolean).annotate({
          description: "With a symmetric range a...b, leave out commits whose change is on the other side",
        }),
        side: Schema.optionalKey(Schema.Literals(["left", "right"])).annotate({
          description: "With a symmetric range a...b, only commits on a's side (left) or b's (right)",
        }),
        count: Schema.optionalKey(Schema.Boolean).annotate({ description: "Return only how many commits match" }),
      }),
      // A count or a list of commits, depending on count.
      run: (input, context): Effect.Effect<unknown, Tool.Error> => {
        const filters = [
          ...option("--since", input.since),
          ...option("--author", input.author),
          ...option("--grep", input.grep),
          ...(input.merges === undefined ? [] : [{ only: "--merges", none: "--no-merges" }[input.merges]]),
          ...flag("--cherry-pick", input.cherryPick),
          ...(input.side === undefined ? [] : [`--${input.side}-only`]),
          // git counts and lists nothing from exclusions alone, so they need a starting point.
          input.rev ?? "HEAD",
          ...(input.exclude ?? []).map((rev) => `^${rev}`),
          ...pathArgs(input),
        ];

        if (input.count)
          return Effect.map(
            git(["rev-list", "--count", ...option("--max-count", input.limit), ...filters], cwd(input, context)),
            (text) => ({ count: Number(text) }),
          );

        const fields = ["%H", "%an", "%aI", "%s", "%D", ...(input.body ? ["%b"] : [])];
        const end = "\x1e";

        return git(
          [
            "log",
            `--max-count=${input.limit ?? 20}`,
            `--format=${fields.join("%x1f")}%x1e`,
            ...flag("--reverse", input.reverse),
            ...filters,
          ],
          cwd(input, context),
        ).pipe(
          Effect.map((text) =>
            text
              .split(end)
              .map((entry) => entry.replace(/^\n/, ""))
              .filter((entry) => entry !== "")
              .map((entry) => {
                const [sha, author, date, subject, refs, body] = entry.split(SEPARATOR);

                return {
                  sha,
                  author,
                  date,
                  subject,
                  refs: refs === "" ? [] : refs?.split(", "),
                  body: input.body ? (body?.trim() ?? "") : undefined,
                };
              }),
          ),
        );
      },
    }),
    tool({
      name: "show",
      pinned: true,
      description:
        "Show a commit's message and patch, or with path, a file's contents at that revision (rev:path).",
      access: "read",
      input: Schema.Struct({
        directory,
        rev: Rev,
        path: Schema.optionalKey(Schema.String).annotate({ description: "Show this file at rev instead" }),
        stat: Schema.optionalKey(Schema.Boolean).annotate({ description: "Changed files and line counts, no patch" }),
        remergeDiff: Schema.optionalKey(Schema.Boolean).annotate({
          description:
            "For a merge commit, what it changed beyond git's own merge of its parents: conflict resolutions and edits a rebase would lose",
        }),
      }),
      run: (input, context) =>
        git(
          input.path === undefined
            ? ["show", ...flag("--stat", input.stat), ...flag("--remerge-diff", input.remergeDiff), input.rev]
            : ["show", `${input.rev}:${input.path}`],
          cwd(input, context),
        ),
    }),
    tool({
      name: "diff",
      description:
        "Diff the working tree against the index, the index against HEAD with staged, or two revisions or a range.",
      access: "read",
      pinned: true,
      input: Schema.Struct({
        directory,
        from: Schema.optionalKey(Rev),
        to: Schema.optionalKey(Rev),
        staged: Schema.optionalKey(Schema.Boolean),
        paths,
        stat: Schema.optionalKey(Schema.Boolean),
        nameOnly: Schema.optionalKey(Schema.Boolean),
        context: Schema.optionalKey(Schema.Int).annotate({ description: "Lines of context, 3 by default" }),
      }),
      run: (input, context) =>
        git(
          [
            "diff",
            ...flag("--staged", input.staged),
            ...flag("--stat", input.stat),
            ...flag("--name-status", input.nameOnly),
            ...(input.context === undefined ? [] : [`-U${input.context}`]),
            ...(input.from === undefined ? [] : [input.from]),
            ...(input.to === undefined ? [] : [input.to]),
            ...pathArgs(input),
          ],
          cwd(input, context),
        ),
    }),
    tool({
      name: "grep",
      description:
        "Search tracked files, or a revision's, for a pattern, with file and line numbers. Returns an empty string when nothing matches.",
      access: "read",
      input: Schema.Struct({
        directory,
        pattern: Schema.String,
        rev: Schema.optionalKey(Rev),
        paths,
        ignoreCase: Schema.optionalKey(Schema.Boolean),
        fixed: Schema.optionalKey(Schema.Boolean).annotate({ description: "Match the pattern as plain text" }),
        untracked: Schema.optionalKey(Schema.Boolean).annotate({ description: "Search untracked files too" }),
      }),
      run: (input, context) =>
        runCli(
          "git",
          [
            "--no-pager",
            "grep",
            "-n",
            "-I",
            ...flag("-i", input.ignoreCase),
            ...flag("-F", input.fixed),
            ...flag("--untracked", input.untracked),
            "-e",
            input.pattern,
            ...(input.rev === undefined ? [] : [input.rev]),
            ...pathArgs(input),
          ],
          { cwd: cwd(input, context), timeout: "1 minute" },
        ).pipe(
          Effect.flatMap((run) => {
            if (run.exitCode === 0) return Effect.succeed(run.stdout.trimEnd());

            if (run.exitCode === 1 && run.stderr.trim() === "") return Effect.succeed("");

            return Effect.fail(
              new Tool.Error({ message: `git grep exited ${run.exitCode}\n${tailLines(run.stderr || run.stdout)}` }),
            );
          }),
        ),
    }),
    tool({
      name: "ls_files",
      description: "List tracked files, or untracked ones that aren't ignored with others.",
      access: "read",
      input: Schema.Struct({
        directory,
        paths,
        others: Schema.optionalKey(Schema.Boolean).annotate({ description: "Untracked files instead" }),
      }),
      run: (input, context) =>
        Effect.map(
          git(
            ["ls-files", ...(input.others ? ["--others", "--exclude-standard"] : []), ...pathArgs(input)],
            cwd(input, context),
          ),
          lines,
        ),
    }),
    tool({
      name: "ls_tree",
      description:
        "List what a revision's tree holds without checking it out: each entry's mode, type, SHA and path, or only paths with nameOnly.",
      access: "read",
      input: Schema.Struct({
        directory,
        rev: Rev,
        paths,
        recursive: Schema.optionalKey(Schema.Boolean).annotate({ description: "List what's inside directories too" }),
        nameOnly: Schema.optionalKey(Schema.Boolean),
        trees: Schema.optionalKey(Schema.Boolean).annotate({ description: "Also show directories when recursive" }),
      }),
      run: (input, context) =>
        Effect.map(
          git(
            [
              "ls-tree",
              "-z",
              ...flag("-r", input.recursive),
              ...flag("--name-only", input.nameOnly),
              ...flag("-t", input.trees),
              input.rev,
              ...pathArgs(input),
            ],
            cwd(input, context),
          ),
          (text) => {
            const entries = text.split("\0").filter((entry) => entry !== "");

            if (input.nameOnly) return entries;

            return entries.map((entry) => {
              const tab = entry.indexOf("\t");
              const [mode, type, sha] = entry.slice(0, tab).split(" ");

              return { mode, type, sha, path: entry.slice(tab + 1) };
            });
          },
        ),
    }),
    tool({
      name: "blame",
      description: "Show who last changed each line of a file, optionally for a line range or at a revision.",
      access: "read",
      input: Schema.Struct({
        directory,
        path: Schema.String,
        rev: Schema.optionalKey(Rev),
        start: Schema.optionalKey(Schema.Int),
        end: Schema.optionalKey(Schema.Int),
      }),
      run: (input, context) =>
        git(
          [
            "blame",
            "--date=short",
            ...(input.start === undefined ? [] : ["-L", `${input.start},${input.end ?? ""}`]),
            ...(input.rev === undefined ? [] : [input.rev]),
            "--",
            input.path,
          ],
          cwd(input, context),
        ),
    }),
    tool({
      name: "branch_list",
      description: "List branches with their SHA, upstream, ahead/behind and last commit date, local only unless all.",
      access: "read",
      input: Schema.Struct({
        directory,
        all: Schema.optionalKey(Schema.Boolean).annotate({ description: "Include remote-tracking branches" }),
      }),
      run: (input, context) =>
        Effect.map(
          git(
            [
              "for-each-ref",
              "--sort=-committerdate",
              `--format=${["%(refname:short)", "%(objectname:short)", "%(HEAD)", "%(upstream:short)", "%(upstream:track)", "%(committerdate:iso-strict)", "%(subject)"].join("%1f")}`,
              "refs/heads",
              ...(input.all ? ["refs/remotes"] : []),
            ],
            cwd(input, context),
          ),
          (text) =>
            records(text, ["name", "sha", "head", "upstream", "track", "date", "subject"]).map((branch) => ({
              ...branch,
              head: branch.head === "*",
            })),
        ),
    }),
    tool({
      name: "remote_list",
      description: "List remotes with their fetch and push URLs.",
      access: "read",
      input: Schema.Struct({ directory }),
      run: (input, context) => git(["remote", "-v"], cwd(input, context)),
    }),
    tool({
      name: "config",
      description:
        "Read git configuration, never change it: a key's value (null when unset), every value with all, or the whole list with list. Passwords in URLs and secret values such as http extra headers read as ***.",
      access: "read",
      input: Schema.Struct({
        directory,
        key: Schema.optionalKey(Rev).annotate({ description: "Such as user.email or remote.origin.url" }),
        all: Schema.optionalKey(Schema.Boolean).annotate({ description: "Every value of a multi-valued key" }),
        list: Schema.optionalKey(Schema.Boolean),
        scope: Schema.optionalKey(Schema.Literals(["local", "global", "system", "worktree"])),
        showOrigin: Schema.optionalKey(Schema.Boolean).annotate({ description: "Say each value's scope and file" }),
      }),
      run: readConfig,
    }),
    tool({
      name: "ls_remote",
      description: "List a remote's branches and tags with their SHAs, without fetching.",
      access: "read",
      input: Schema.Struct({
        directory,
        remote: Schema.optionalKey(Rev).annotate({ description: "A remote name or URL, origin by default" }),
        patterns: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
          description: "Ref patterns such as refs/tags/* or main",
        }),
      }),
      run: (input, context) =>
        Effect.map(
          git(["ls-remote", input.remote ?? "origin", ...(input.patterns ?? [])], cwd(input, context)),
          (text) =>
            lines(text).map((line) => {
              const [sha, ref] = line.split("\t");

              return { sha, ref };
            }),
        ),
    }),
    tool({
      name: "rev_parse",
      description: "Resolve rev, or several revs, to full SHAs, such as HEAD, a branch or origin/main.",
      access: "read",
      input: Schema.Struct({
        directory,
        rev: Schema.optionalKey(Rev),
        revs: Schema.optionalKey(Schema.NonEmptyArray(Rev)),
      }),
      run: (input, context) => {
        const revs = [...(input.rev === undefined ? [] : [input.rev]), ...(input.revs ?? [])];

        if (revs.length === 0) return Effect.fail(new Tool.Error({ message: "rev_parse needs rev or revs" }));

        return Effect.map(git(["rev-parse", ...revs], cwd(input, context)), (text) =>
          Object.fromEntries(lines(text).map((sha, index) => [revs[index], sha])),
        );
      },
    }),
    tool({
      name: "merge_base",
      description: "Find the best common ancestor of two revisions.",
      access: "read",
      input: Schema.Struct({ directory, a: Rev, b: Rev }),
      run: (input, context) => git(["merge-base", input.a, input.b], cwd(input, context)),
    }),
    tool({
      name: "merge_tree",
      description:
        "Merge two revisions in memory, touching no branch, index or working tree: whether they merge cleanly, the merged tree's SHA (restore can check it out with source), and any conflicted paths and git's messages.",
      access: "read",
      input: Schema.Struct({
        directory,
        a: Rev,
        b: Rev,
        mergeBase: Schema.optionalKey(Rev).annotate({
          description: "Merge from this base instead of a and b's own, such as a commit's parent to simulate a cherry-pick",
        }),
      }),
      run: (input, context) =>
        runCli(
          "git",
          [
            "--no-pager",
            "merge-tree",
            "--write-tree",
            "--name-only",
            ...option("--merge-base", input.mergeBase),
            input.a,
            input.b,
          ],
          { cwd: cwd(input, context), timeout: "2 minutes" },
        ).pipe(
          Effect.flatMap((run) => {
            // Exit 1 reports conflicts, with the tree git would leave them in.
            if (run.exitCode !== 0 && run.exitCode !== 1)
              return Effect.fail(
                new Tool.Error({ message: `git merge-tree exited ${run.exitCode}\n${tailLines(run.stderr || run.stdout)}` }),
              );

            const [head = "", ...messages] = run.stdout.trimEnd().split("\n\n");
            const [tree, ...conflicts] = lines(head);

            return Effect.succeed({ clean: run.exitCode === 0, tree, conflicts, messages: messages.join("\n\n") });
          }),
        ),
    }),
    tool({
      name: "stash_list",
      description: "List stashes with their dates and messages.",
      access: "read",
      input: Schema.Struct({ directory }),
      run: (input, context) =>
        Effect.map(git(["stash", "list", "--format=%gd%x1f%cI%x1f%gs"], cwd(input, context)), (text) =>
          records(text, ["ref", "date", "message"]),
        ),
    }),
    tool({
      name: "tag_list",
      description: "List tags, newest first, with their SHA, date and subject.",
      access: "read",
      input: Schema.Struct({
        directory,
        pattern: Schema.optionalKey(Rev.annotate({ description: "A glob such as v1.*" })),
        contains: Schema.optionalKey(Rev).annotate({ description: "Only tags that contain this commit" }),
      }),
      run: (input, context) =>
        Effect.map(
          git(
            [
              "tag",
              "--list",
              "--sort=-creatordate",
              `--format=${["%(refname:short)", "%(objectname:short)", "%(creatordate:iso-strict)", "%(subject)"].join("%1f")}`,
              ...option("--contains", input.contains),
              ...(input.pattern === undefined ? [] : [input.pattern]),
            ],
            cwd(input, context),
          ),
          (text) => records(text, ["name", "sha", "date", "subject"]),
        ),
    }),
    tool({
      name: "reflog",
      description: "List where a ref, HEAD by default, has pointed, newest first: commits, checkouts, resets and rebases.",
      access: "read",
      input: Schema.Struct({
        directory,
        rev: Schema.optionalKey(Rev),
        limit: Schema.optionalKey(Schema.Int).annotate({ description: "How many entries, 20 by default" }),
      }),
      run: (input, context) =>
        Effect.map(
          git(
            ["reflog", "show", `--max-count=${input.limit ?? 20}`, "--format=%H%x1f%gd%x1f%gs", input.rev ?? "HEAD"],
            cwd(input, context),
          ),
          (text) => records(text, ["sha", "ref", "message"]),
        ),
    }),
    tool({
      name: "worktree_list",
      description: "List the repository's worktrees with their paths, HEADs and branches.",
      access: "read",
      input: Schema.Struct({ directory }),
      run: (input, context) =>
        Effect.map(git(["worktree", "list", "--porcelain"], cwd(input, context)), (text) =>
          text
            .split("\n\n")
            .filter((block) => block.trim() !== "")
            .map((block) =>
              Object.fromEntries(
                lines(block.trim()).map((line) => {
                  const index = line.indexOf(" ");

                  return index === -1 ? [line, true] : [line.slice(0, index), line.slice(index + 1)];
                }),
              ),
            ),
        ),
    }),
    tool({
      name: "fetch",
      pinned: true,
      description: "Fetch from a remote, or all remotes, updating remote-tracking branches. Doesn't touch local branches.",
      access: "write",
      timeout: "5 minutes",
      input: Schema.Struct({
        directory,
        remote: Schema.optionalKey(Rev),
        all: Schema.optionalKey(Schema.Boolean),
        prune: Schema.optionalKey(Schema.Boolean),
        tags: Schema.optionalKey(Schema.Boolean),
      }),
      resource: (input) => (input.all ? "--all" : (input.remote ?? "origin")),
      summary: (input) =>
        ["git fetch", ...(input.all ? ["--all"] : [input.remote ?? "origin"]), ...flag("--prune", input.prune), ...flag("--tags", input.tags)].join(" "),
      job: (input, context) => gitJob(fetchArgs(input), cwd(input, context)),
      run: (input, context) =>
        runCli("git", fetchArgs(input), { cwd: cwd(input, context), timeout: "5 minutes" }).pipe(
          Effect.flatMap((run) =>
            run.exitCode === 0
              ? Effect.succeed((run.stdout + run.stderr).trim())
              : Effect.fail(new Tool.Error({ message: `git fetch exited ${run.exitCode}\n${tailLines(run.stderr || run.stdout)}` })),
          ),
        ),
    }),
    tool({
      name: "pull",
      description:
        "Fetch and bring the current branch up to date with its upstream, or a remote's branch: fast-forward only, or rebasing onto it with rebase.",
      access: "write",
      timeout: "5 minutes",
      input: Schema.Struct({
        directory,
        remote: Schema.optionalKey(Rev).annotate({ description: "origin by default when branch is given" }),
        branch: Schema.optionalKey(Rev),
        rebase: Schema.optionalKey(Schema.Boolean).annotate({ description: "Rebase local commits instead of fast-forwarding" }),
      }),
      job: (input, context) => gitJob(pullArgs(input), cwd(input, context)),
      run: (input, context) => gitChange(pullArgs(input), cwd(input, context), "5 minutes"),
    }),
    tool({
      name: "clone",
      description:
        "Clone a repository into destination, relative to directory. A github.com URL runs gh.repo_clone instead, so call that for GitHub repositories.",
      access: "write",
      timeout: "10 minutes",
      input: Schema.Struct({
        directory,
        source: Rev.annotate({ description: "A clone URL or a local repository's path" }),
        destination: Schema.optionalKey(Schema.String).annotate({
          description: "Where to clone to; the repository's name by default",
        }),
        depth: Schema.optionalKey(Schema.Int).annotate({ description: "A shallow clone with this many commits" }),
      }),
      redirect: cloneRedirect,
      resource: (input) => githubRepository(input.source) ?? input.source,
      summary: (input) => {
        const repository = githubRepository(input.source);

        return repository === undefined
          ? ["git clone", ...depthArgs(input.depth), input.source, ...(input.destination === undefined ? [] : [input.destination])].join(" ")
          : `gh repo clone ${repository} ${cloneDestination(input, repository)}`;
      },
      run: (input, context) => {
        const repository = githubRepository(input.source);

        if (repository === undefined)
          return gitChange(
            ["clone", ...depthArgs(input.depth), "--", input.source, ...(input.destination === undefined ? [] : [input.destination])],
            cwd(input, context),
            "10 minutes",
          );

        const destination = cloneDestination(input, repository);

        return Repository.clone(
          { repository, directory: destination, gitArgs: depthArgs(input.depth) },
          { cwd: context.directory, env: { GIT_TERMINAL_PROMPT: "0" } },
        ).pipe(
          Effect.as(`Cloned ${repository} into ${destination}`),
          Effect.catchTag("GhCommandError", (error) =>
            Effect.fail(
              new Tool.Error({
                message: `gh repo clone exited ${error.exitCode}\n${tailLines(error.stderr || error.stdout)}`,
                error,
              }),
            ),
          ),
          Effect.mapError(toToolError),
          Effect.provide(ghLayer),
        );
      },
    }),
    tool({
      name: "add",
      description: "Stage changes to these paths, including new and deleted files.",
      access: "write",
      input: Schema.Struct({ directory, paths: Schema.NonEmptyArray(Schema.String) }),
      run: (input, context) => gitChange(["add", "--", ...input.paths], cwd(input, context)),
    }),
    tool({
      name: "rm",
      description:
        "Remove files from the index and the working tree, or with cached only from the index. Git refuses one with changes unless forced.",
      access: "write",
      input: Schema.Struct({
        directory,
        paths: Schema.NonEmptyArray(Schema.String),
        cached: Schema.optionalKey(Schema.Boolean).annotate({ description: "Untrack, leaving the file on disk" }),
        recursive: Schema.optionalKey(Schema.Boolean).annotate({ description: "Needed to remove a directory" }),
        force: Schema.optionalKey(Schema.Boolean).annotate({ description: "Remove even with uncommitted changes" }),
        ignoreUnmatch: Schema.optionalKey(Schema.Boolean),
      }),
      resource: (input) => (input.cached ? "--cached" : input.force ? "--force" : "--worktree"),
      run: (input, context) =>
        gitChange(
          [
            "rm",
            ...flag("--cached", input.cached),
            ...flag("-r", input.recursive),
            ...flag("--force", input.force),
            ...flag("--ignore-unmatch", input.ignoreUnmatch),
            "--",
            ...input.paths,
          ],
          cwd(input, context),
        ),
    }),
    tool({
      name: "restore",
      description:
        "Unstage paths with staged, discard their working tree changes without it, or with both, do both, like checkout <source> -- <paths>. With a source, files it lacks are removed, so source, both and paths [':/'] replace the whole tree with that revision's or tree's, like read-tree -u --reset. What would be discarded, including a staged version the working tree doesn't hold, is copied first and kept for 30 days; the result says how to get it back.",
      access: "write",
      input: Schema.Struct({
        directory,
        paths: Schema.NonEmptyArray(Schema.String),
        staged: Schema.optionalKey(Schema.Boolean).annotate({ description: "Unstage, leaving the working tree alone" }),
        both: Schema.optionalKey(Schema.Boolean).annotate({ description: "Restore the index and the working tree" }),
        source: Schema.optionalKey(Rev).annotate({
          description: "Restore from this revision or tree instead of the index or HEAD",
        }),
      }),
      // Unstaging and discarding are told apart, so "always" for one doesn't allow the other.
      resource: (input) => (input.staged && !input.both ? "--staged" : "--worktree"),
      plan: (input, context) =>
        Effect.gen(function* () {
          const dir = cwd(input, context);
          const unstage = input.staged === true && input.both !== true;
          // Git refuses a source it can't find, and unstaging before the first commit. A source such as
          // main...side names a merge base, which only restore itself resolves.
          const needs = input.source ?? (unstage ? "HEAD" : undefined);

          if (needs !== undefined && !needs.includes("...") && !(yield* succeeds(["rev-parse", "--verify", needs], dir)))
            return undefined;

          return yield* discarding({
            tool: "restore",
            target: `${dir} ${input.paths.join(" ")}`,
            resource: unstage ? "--staged" : "--worktree",
            copy: (save) => saveWork(dir, { restore: input }, save),
            act: () => gitChange(restoreArgs(input), dir),
          });
        }),
      run: (input, context) => gitChange(restoreArgs(input), cwd(input, context)),
    }),
    tool({
      name: "switch",
      description: "Switch to a branch, or create one with create, from startPoint or HEAD.",
      access: "write",
      input: Schema.Struct({
        directory,
        branch: Rev,
        create: Schema.optionalKey(Schema.Boolean),
        startPoint: Schema.optionalKey(Rev).annotate({ description: "Where a new branch starts" }),
      }),
      run: (input, context) =>
        gitChange(
          [
            "switch",
            ...(input.create ? ["--create", input.branch] : [input.branch]),
            ...(input.create && input.startPoint !== undefined ? [input.startPoint] : []),
          ],
          cwd(input, context),
        ),
    }),
    tool({
      name: "branch_delete",
      description:
        "Delete a local branch, refusing an unmerged one unless force, which first keeps its commit for 30 days; the result says how to get it back.",
      access: "write",
      input: Schema.Struct({ directory, branch: Rev, force: Schema.optionalKey(Schema.Boolean) }),
      resource: (input, context) => (input.force ? `--force ${cwd(input, context)} ${input.branch}` : input.branch),
      plan: (input, context) =>
        Effect.gen(function* () {
          const dir = cwd(input, context);

          if (!input.force || !(yield* succeeds(["rev-parse", "--verify", `refs/heads/${input.branch}`], dir)))
            return undefined;

          return yield* discarding({
            tool: "branch_delete",
            target: `${dir} ${input.branch}`,
            resource: `--force ${dir} ${input.branch}`,
            copy: (save) => saveBranch(dir, input.branch, save),
            act: (copy) => deleteCommit(["branch", "-D", input.branch], dir, "branch", input.branch, copy),
          });
        }),
      run: (input, context) => gitChange(["branch", input.force ? "-D" : "-d", input.branch], cwd(input, context)),
    }),
    tool({
      name: "worktree_add",
      description:
        "Add a worktree at path checked out at rev, HEAD by default: detached with detach, the safe way to rebuild a branch without touching this checkout, or on a new branch with branch.",
      access: "write",
      input: Schema.Struct({
        directory,
        path: Rev.annotate({ description: "Where the worktree goes, relative to directory or absolute" }),
        rev: Schema.optionalKey(Rev).annotate({ description: "What to check out, HEAD by default" }),
        detach: Schema.optionalKey(Schema.Boolean).annotate({ description: "Check out rev without a branch" }),
        branch: Schema.optionalKey(Rev).annotate({ description: "Create this branch at rev and check it out" }),
      }),
      run: (input, context) =>
        gitChange(
          [
            "worktree",
            "add",
            ...flag("--detach", input.detach),
            ...(input.branch === undefined ? [] : ["-b", input.branch]),
            "--",
            input.path,
            ...(input.rev === undefined ? [] : [input.rev]),
          ],
          cwd(input, context),
        ).pipe(Effect.tap(() => Effect.sync(() => markAgentMade(lands(cwd(input, context), input.path))))),
    }),
    tool({
      name: "worktree_remove",
      description:
        "Remove a worktree and its directory, refusing one with changes or untracked files unless force. Uncommitted work and commits nothing else holds are first copied, kept for 30 days, and the result says how to get them back. Files no copy can hold, such as ignored ones, stop it and are listed: move them, or call again naming exactly those in lose.",
      access: "write",
      input: Schema.Struct({
        directory,
        path: Rev.annotate({ description: "The worktree's path, as worktree_list shows it" }),
        force: Schema.optionalKey(Schema.Boolean),
        lose: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
          description: "The files no copy can hold that are fine to lose, exactly as the refusal named them",
        }),
      }),
      resource: (input) => (input.force ? `--force ${input.path}` : input.path),
      plan: removeWorktree,
      run: (input, context) =>
        gitChange(["worktree", "remove", ...flag("--force", input.force), "--", input.path], cwd(input, context)),
    }),
    tool({
      name: "worktree_prune",
      description: "Forget worktrees whose directories are gone, or with dryRun only say which.",
      access: "write",
      input: Schema.Struct({
        directory,
        dryRun: Schema.optionalKey(Schema.Boolean),
        verbose: Schema.optionalKey(Schema.Boolean),
        expire: Schema.optionalKey(Schema.String).annotate({
          description: "Only those gone this long, such as 3.months.ago or now",
        }),
      }),
      run: (input, context) =>
        gitChange(
          [
            "worktree",
            "prune",
            ...flag("--dry-run", input.dryRun),
            ...flag("--verbose", input.verbose),
            ...option("--expire", input.expire),
          ],
          cwd(input, context),
        ),
    }),
    tool({
      name: "stash_push",
      description: "Stash working tree and staged changes, or only some paths', and leave the working tree clean.",
      access: "write",
      input: Schema.Struct({
        directory,
        message: Schema.optionalKey(Schema.String),
        paths,
        untracked: Schema.optionalKey(Schema.Boolean).annotate({ description: "Stash untracked files too" }),
        staged: Schema.optionalKey(Schema.Boolean).annotate({ description: "Stash only staged changes" }),
      }),
      run: (input, context) =>
        gitChange(
          [
            "stash",
            "push",
            ...(input.message === undefined ? [] : ["--message", input.message]),
            ...flag("--include-untracked", input.untracked),
            ...flag("--staged", input.staged),
            ...pathArgs(input),
          ],
          cwd(input, context),
        ),
    }),
    ...(
      [
        ["apply", "Apply a stash, the latest by default, and keep it."],
        ["pop", "Apply a stash, the latest by default, and drop it once it applies cleanly."],
        ["drop", "Delete a stash, the latest by default. It's kept for 30 days; the result says how to get it back."],
      ] as const
    ).map(([action, description]) =>
      tool({
        name: `stash_${action}`,
        description,
        access: "write",
        input: Schema.Struct({
          directory,
          stash: Schema.optionalKey(Rev).annotate({ description: "A stash such as stash@{1}, from stash_list" }),
        }),
        plan: (input, context) =>
          Effect.gen(function* () {
            const dir = cwd(input, context);
            const given = input.stash ?? "0";
            const stash = /^\d+$/.test(given) ? `stash@{${given}}` : given;

            if (action !== "drop" || !(yield* succeeds(["rev-parse", "--verify", `${stash}^{commit}`], dir)))
              return undefined;

            return yield* discarding({
              tool: "stash_drop",
              target: `${dir} ${stash}`,
              copy: (save) => saveStash(dir, stash, save),
              act: (copy) => deleteCommit(["stash", "drop", stash], dir, "stash", stash, copy),
            });
          }),
        run: (input, context) =>
          gitChange(["stash", action, ...(input.stash === undefined ? [] : [input.stash])], cwd(input, context)),
      }),
    ),
    tool({
      name: "merge",
      description:
        "Merge a revision into the current branch with git's default message, or continue or abort a merge with conflicts.",
      access: "write",
      input: Schema.Struct({
        directory,
        rev: Schema.optionalKey(Rev),
        ffOnly: Schema.optionalKey(Schema.Boolean).annotate({ description: "Fail unless it fast-forwards" }),
        noFf: Schema.optionalKey(Schema.Boolean).annotate({ description: "Always make a merge commit" }),
        action: Schema.optionalKey(Action),
      }),
      run: (input, context) =>
        sequence(
          "merge",
          input,
          context,
          input.rev === undefined
            ? undefined
            : ["--no-edit", ...flag("--ff-only", input.ffOnly), ...flag("--no-ff", input.noFf), input.rev],
        ),
    }),
    tool({
      name: "rebase",
      description:
        "Rebase the current branch onto upstream, never interactively, or continue, abort or skip during one with conflicts.",
      access: "write",
      input: Schema.Struct({
        directory,
        upstream: Schema.optionalKey(Rev),
        onto: Schema.optionalKey(Rev).annotate({ description: "Replay the commits after upstream onto this instead" }),
        autostash: Schema.optionalKey(Schema.Boolean).annotate({
          description: "Stash local changes first and reapply them after",
        }),
        action: Schema.optionalKey(ActionOrSkip),
      }),
      run: (input, context) =>
        sequence(
          "rebase",
          input,
          context,
          input.upstream === undefined
            ? undefined
            : [...flag("--autostash", input.autostash), ...option("--onto", input.onto), input.upstream],
        ),
    }),
    tool({
      name: "cherry_pick",
      description:
        "Apply commits onto the current branch with their own messages, or continue, abort or skip during one with conflicts.",
      access: "write",
      input: Schema.Struct({
        directory,
        revs: Schema.optionalKey(Schema.NonEmptyArray(Rev)).annotate({
          description: "Commits or ranges such as a..b, applied in order",
        }),
        strategyOptions: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
          description: "Merge strategy options, each passed as -X, such as theirs or ignore-all-space",
        }),
        allowEmpty: Schema.optionalKey(Schema.Boolean).annotate({ description: "Keep commits that were empty to begin with" }),
        empty: Schema.optionalKey(Schema.Literals(["stop", "drop", "keep"])).annotate({
          description:
            "What to do with a commit that becomes empty because its change is already here: stop for you (the default), drop it or keep it",
        }),
        action: Schema.optionalKey(ActionOrSkip),
      }),
      run: (input, context) =>
        sequence(
          "cherry-pick",
          input,
          context,
          input.revs === undefined
            ? undefined
            : [
                ...(input.strategyOptions ?? []).map((value) => `--strategy-option=${value}`),
                ...flag("--allow-empty", input.allowEmpty),
                ...option("--empty", input.empty),
                ...input.revs,
              ],
        ),
    }),
    tool({
      name: "push",
      description:
        "Push commits that only fast-forward, as git push does: the current branch, or refspecs, and tags with tags. It can't force or delete. Commit and push new work with dot.git_commit, and move branches that don't fast-forward with push_with_lease.",
      access: "write",
      timeout: "5 minutes",
      detachable: true,
      input: Schema.Struct({
        directory,
        remote: Schema.optionalKey(Rev).annotate({
          description: "The branch's push remote by default, else origin",
        }),
        refspecs: Schema.optionalKey(Schema.NonEmptyArray(SafeRefspec)),
        setUpstream: Schema.optionalKey(Schema.Boolean),
        tags: Schema.optionalKey(Schema.Boolean),
        dryRun: Schema.optionalKey(Schema.Boolean),
      }),
      summary: (input) =>
        ["git", ...pushArgs(input, input.remote ?? "(push remote)", input.refspecs ?? [])].join(" "),
      plan: planPush,
      run: () => Effect.fail(new Tool.Error({ message: "push was not planned" })),
    }),
    tool({
      name: "push_with_lease",
      description:
        "Point remote branches at existing commits, such as a rebuilt stack, all at once or none: each overwrites its branch only while the remote still has the SHA you expect, so nobody else's push is lost. Asks on every call unless a permission rule allows the repository. Commit and push new work with dot.git_commit instead.",
      access: "write",
      alwaysAsk: true,
      timeout: "5 minutes",
      input: Schema.Struct({
        directory,
        remote: Schema.optionalKey(Rev).annotate({ description: "origin by default" }),
        refs: Schema.NonEmptyArray(
          Schema.Struct({
            rev: Rev.annotate({ description: "The commit to push, such as a SHA or a local branch" }),
            branch: Rev.annotate({ description: "The remote branch to point at it" }),
            expected: Schema.String.check(Schema.isPattern(/^(?:[0-9a-f]{40}|[0-9a-f]{64})?$/)).annotate({
              description:
                "The full SHA the remote branch must still point at, from ls_remote, or an empty string for a branch that must not exist yet",
            }),
          }),
        ),
      }),
      // The remote's OWNER/REPO when it's on GitHub, so rules can allow pushes per repository.
      resource: (input, context) => {
        const remote = input.remote ?? "origin";

        return git(["remote", "get-url", remote], cwd(input, context)).pipe(
          Effect.map((url) => githubRepository(url.trim()) ?? remote),
          Effect.orElseSucceed(() => remote),
          Effect.map((target) => [target, ...input.refs.map((ref) => ref.branch)].join(" ")),
        );
      },
      summary: (input) => ["git", ...pushWithLeaseArgs(input)].join(" "),
      job: (input, context) => gitJob(pushWithLeaseArgs(input), cwd(input, context)),
      run: (input, context) => gitChange(pushWithLeaseArgs(input), cwd(input, context), "5 minutes"),
    }),
    tool({
      name: "submodule_update",
      description: "Check out submodules at the commits the superproject records, initialising new ones with init.",
      access: "write",
      timeout: "10 minutes",
      input: Schema.Struct({
        directory,
        paths,
        init: Schema.optionalKey(Schema.Boolean),
        recursive: Schema.optionalKey(Schema.Boolean),
      }),
      job: (input, context) => gitJob(submoduleArgs(input), cwd(input, context)),
      run: (input, context) => gitChange(submoduleArgs(input), cwd(input, context), "10 minutes"),
    }),
  ],
};

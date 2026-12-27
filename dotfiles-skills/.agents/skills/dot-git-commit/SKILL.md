---
name: dot-git-commit
license: Apache-2.0
compatibility: Requires Git and the dot git commit gateway in a build-capable agent. Working-tree refresh uses the context CLI when injected commit context is unavailable or stale.
description: Commit workflow using the dot git commit gateway, splitting a reviewed changeset into coherent commits by default. Use only after the user explicitly requests a commit or push, including /commit or /commit-push, or when the repository's AGENTS.md rollout rule allows one. Never infer authorisation for later changes; never run raw git commit.
---

# Git Commit

Create commits through the `dot git commit` gateway, never raw `git commit`. The
gateway enforces the maintainer's style guards; this skill covers scope,
staging, and message authoring around it.

## 1. Authorisation and posture

- Only commit when the user asked to commit the current reviewed changeset (a
  `/commit` or `/commit-push` invocation, or an explicit "commit this"
  instruction). Drafting a message is not permission.
- One request authorises the coherent commit series needed for that changeset.
  It does not authorise a later change, a second changeset, or another push.
  Ask or stop unless the user explicitly requests that follow-up work.
- A repository whose `AGENTS.md` sets a rollout rule (such as committing and
  pushing once a change is approved) stands in for the request there: commit
  and push as that rule says.
- Run in a build agent. Raw `git commit` is denied in the OpenCode permission
  config; `dot git commit` is the allowed path. If `dot git commit` is denied,
  stop and report that this needs a build agent, do not fall back to `git commit`.
- Amend only when the user explicitly requests it and follow the guarded amend
  flow below. Never rebase or otherwise rewrite existing commits here.

## 2. Read the working tree

- For `/commit` and `/commit-push`, use the injected
  `<commit-context>` first.
  It combines branch metadata, candidate and excluded paths, a compact diff
  stat, and recent subject evidence with paths touched by the session tree.
- Candidate paths are attribution evidence, not authorisation. The active user
  request and conversation determine which candidates belong to the changeset.
  A complete block means only that attribution collection succeeded.
- When the block contains several `<repository-scope>` sections, treat each as
  an independent changeset. Run its `dot git commit` commands from the listed
  repository root, and push that repository only once on its final commit.
- Refresh with a Context git snapshot in each repository when the block is
  absent, stale, partial, or does not cover an explicitly requested repository:
  `context git` (the `context` Code Mode `git` tool). Follow `context-cli` for CLI options; add `--diff`
  when subject selection needs content. Do not reconstruct this with raw
  `git status`/`git diff`.

## 3. Decide the scope (confirm before staging)

- Prefer several small, coherent commits over one large one. Commit per change,
  step, or phase so each commit is concise and self-contained; do not lump an
  entire task into a single commit.
- Make a single commit only when the user explicitly requests one or the
  reviewed changeset contains only one coherent change.
- A staged set still requires relevance to the current request. Do not commit
  unrelated staged paths; ask before disturbing or partially committing a set
  the user staged.
- Filter candidate paths against the current request before staging. Never
  commit a path merely because it is listed, staged, session-touched, or forms
  a separate coherent change. Exclude unrelated paths; ask when relevance is
  ambiguous. Never use `git add -A`.
- Session attribution is path-level, not hunk-level. If a candidate file may
  contain pre-existing or concurrent hunks, ask rather than treating the whole
  file as owned by this session.
- Include untracked files you created for this work; ask before adding anything
  unexpected.
- Keep formatter-only churn (files reformatted but not part of the change) out
  of the main commit. Offer a separate follow-up commit for it unless the user
  says otherwise.
- Prefer `--path <file>` (repeatable) to scope the commit to exact files; it
  commits only those and leaves any other staged files untouched. This is also
  how you make several scoped commits from one working tree.

## 4. Write the subject

- Author in the maintainer's voice: imperative, verb-first, sentence case, no
  trailing full stop, no Conventional Commit prefix, single line. Mirror recent
  subjects from the injected context, the Context git snapshot, or `git log`.
- The gateway enforces: single line, no em/en-dash (use a hyphen), no trailing
  full stop, no tabs/control characters. It warns over 60 characters and rejects
  over 120. Aim for roughly 60 or fewer.

## 5. Commit

The `dot` Code Mode `git_commit` tool's inputs mirror the flags below
(`message`, `path`, `amend`, `push`, `dryRun`). It runs in the session's
directory, so pass `directory` (absolute) to commit in another repository.

```bash
dot git commit -m "<subject>"                 # commit the staged set
dot git commit -m "<subject>" --path src/x.ts # commit only these files
dot git commit --amend                        # fold staged changes into HEAD, keep its message
dot git commit --amend -m "<subject>"         # rewrite HEAD's subject (reword)
dot git commit -m "<subject>" --dry-run       # preview, change nothing
```

- Use `--amend` only to fix up the previous commit the user just made, and only
  when they ask for an amend. Without `--message` it keeps HEAD's message; pass
  `--message` to reword. An amend with nothing staged is allowed, so
  `--amend -m "<subject>"` is how you reword the last commit. Do not amend a
  commit someone else may have based work on.
- If the gateway rejects the subject, fix it and rerun; do not work around it.
- In repositories opted into agent Oxlint, the gateway lints the files being
  committed and reports only findings on changed lines. Warnings print and the
  commit continues; mention them in the report. Errors refuse the commit. They
  are on lines this commit changes, so fix them without asking, rerun the
  commit, and list each fix (file, line, rule) in the report. Use
  `--skip-agent-oxlint` only when the user asks for it.
- Git hooks always run; the gateway never passes `--no-verify`. A pre-commit
  hook that rewrites and re-stages files (lint-staged fixers, scripts that run
  `git add`) can widen a `--path` commit beyond the listed files, and leave
  staged files you did not list holding their pre-hook content, so the next
  commit would undo the hook's edits. The gateway warns after the commit with
  the `git restore --staged` command that fixes the index; run it and mention
  the warning in the report. In repositories with such hooks, commit the staged
  set instead of using `--path`. The agent Oxlint pass above is the gateway's
  own check, separate from any repository hooks.
- The gateway refuses to commit to the base branch of a repo you do not own
  (owners in `git config dot.owner`), so you do not commit to, say, `dev` on
  `home-assistant/frontend`. This also applies to a fork kept for upstream PRs
  (foreign `upstream` remote): work on a feature branch, not the fork's base
  branch. A takeover fork with no foreign remote, and every non-base branch, are
  fine. The base branch is resolved from `origin/HEAD`, not assumed.
- A maintained fork can explicitly allow its maintenance branch with
  `git config --local dot.maintainedForkBranch <branch>`. Configure this only
  after the user approves treating that branch as a maintained fork. The
  branch must match exactly and every `origin` fetch and push target must belong
  to an owner in `dot.owner`; global settings are ignored. This keeps a foreign
  `upstream` remote without disabling protection for contribution forks. If the
  guard still rejects the commit, use a feature branch rather than bypassing it.

## 6. Push (only when asked)

```bash
dot git commit -m "<subject>" --push
```

- `--push` pulls with `--rebase=merges` (autostashing local edits) before
  pushing so a moved-ahead remote fast-forwards, keeps merge commits (such as
  merging the base branch into a pull request branch) instead of flattening
  them, sets the upstream when missing, and never force-pushes. On a rebase conflict it aborts and keeps your commit for manual
  integration. Only push when the user asked for this specific push (a
  `/commit-push` invocation, or explicit "push") or the repository's rollout
  rule allows it.
- When a pre-push hook fails, don't ask what to do. Sort each failure by file:
  - In a file the push contains: fix it, commit the fix, and push again.
  - Only in files the push doesn't contain (such as the user's uncommitted
    work, which some hooks lint from the working tree): don't touch those
    files. Push with `git push --no-verify`, and report which checks were
    skipped and why.

  Any other failure (a broken install, a flaky tool) still gets reported, not
  skipped.
- For a split changeset, omit `--push` from every preceding commit and pass it
  only to the final commit so the complete series is pushed once.
- Combining `--amend --push` force-pushes with `--force-with-lease` (never a
  plain force): it overwrites the remote branch only when it still matches the
  ref last seen, so a teammate's or bot's newer commit blocks the push instead
  of being clobbered. Only do this on a branch that is safe to rewrite.
- Before pushing a change to an Omarchy shell plugin's source (an
  `omarchy-plugin/` folder or a managed plugin repository), apply
  `omarchy-shell-quickshell` so the dotfiles bump is settled with the push.
- Upkeep's Shepherd is opt in: a push never hands a pull request to it by
  itself. Pass `--shepherd` only when the user asks for Shepherd on this pull
  request; it hands over the branch's open pull request with Upkeep's default
  setting and hours. With no open pull request nothing is handed over, so run
  `dot git shepherd` once it's open. When the output says Shepherd isn't looking
  after it, you may ask the user whether to hand it over, in the closing
  next-steps question, and run `dot git shepherd` only on a yes. One Shepherd
  has stopped on counts as not looked after, and handing it over gives it back
  with its own setting and hours. While Shepherd is looking after a pull request,
  a push needs nothing more, and Shepherd looks after its CI and reviews, so
  don't watch or fix them yourself. Follow it in Upkeep's dashboard, or with
  `upkeep_github_shepherdList`.

## 7. Report

- Report the commit subject, the files committed, any separate formatting
  commit, and the push result.

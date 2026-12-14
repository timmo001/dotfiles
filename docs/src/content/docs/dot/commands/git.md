---
title: dot git
description: "Work across tracked Git repositories"
sidebar:
  label: git
search:
  keywords:
    - git
    - git diff
    - git log
    - git log show
    - git web
    - git commit
    - git shepherd
    - git notifications
    - git notifications dismiss
    - git notifications dismiss dependencies
    - git notifications dismiss remaining
    - git issues
    - git watch
    - git refresh
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Work across tracked Git repositories

```text
dot git <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot git diff`

Show repository change state across all tracked repositories.

```text
dot git diff [flags]
```

**Modes**

```text
(default)       Text summary of repos with changes
--bar-json      JSON output for status bars
--panel-json    Full JSON panel snapshot
```

**Options**

| Option | Description |
| --- | --- |
| `--bar-json` | JSON output for status bars and shell modules |
| `--panel-json` | Full JSON snapshot for the native shell panel |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git diff
dot git diff --bar-json
dot git diff --panel-json
```

## `dot git log`

Show recent commits across managed repositories

```text
dot git log <subcommand> [flags]
```

Lists the latest commits on each managed checkout's branch, including fetched upstream commits that are not pulled yet. Results are cached per repository and only re-read when HEAD or the upstream ref moves; --refresh re-reads everything.

**Options**

| Option | Description |
| --- | --- |
| `--refresh` | Re-read every repository, ignoring the cache |
| `--panel-json` | Return managed repositories and their recent commits as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git log
dot git log --panel-json
dot git log show --path ~/repos/example --sha abc1234
dot git log show --path ~/repos/example --from def5678 --sha abc1234
dot git log show --path ~/repos/example --changes uncommitted
```

### `dot git log show`

Return changed files and a diff preview as JSON for the Git panel, for one commit, a commit range or a repository's local changes

```text
dot git log show [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--path` `<string>` | Managed repository checkout path |
| `--sha` `<string>` | Full or abbreviated commit SHA |
| `--from` `<string>` | Show the net changes to --sha from this earlier commit, or from the empty tree with root |
| `--file` `<string>` | Repository-relative file to limit the result to; repeatable |
| `--changes` `<choice>` | Preview uncommitted changes including untracked files, commits not pushed upstream, or fetched commits not pulled yet (choices: uncommitted, unpushed, incoming) |
| `--help` `-h` | Show help information |

## `dot git web`

Open a Git web action using the repository's configured browser

```text
dot git web [flags]
```

Resolves repository browser settings from dot-git.yml, including linked worktrees. URL-only actions use the GitHub repository in the URL. Named browsers are argument lists under browsers; each repository can select one with browser, or work-time for links.work during work hours and links.personal otherwise. When links is set, links.sites rules come first and unselected links follow the same routing as dot link open. Without links or a selection, uses the desktop default, and --work-time selects the work browser during work hours outside calendar leave. --browser overrides the selection. The Git panel uses --work-time for web actions and --browser work for Alt+Enter and Alt+click.

**Options**

| Option | Description |
| --- | --- |
| `--path` `<string>` | Repository directory; defaults to the current directory when no URL is supplied |
| `--url` `<string>` | Web URL; defaults to the repository's GitHub page |
| `--browser` `<string>` | Override the repository browser with a name from dot-git.yml |
| `--work-time` | Use the work browser during work time, otherwise the desktop default |
| `--actions` | Open the repository's GitHub Actions page |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git web
dot git web --browser work
dot git web --url https://github.com/example/project/issues/1
```

## `dot git commit`

Commit staged changes through the guarded gateway. Subjects must be one line, have no trailing full stop, and stay within the hard length limit. Explicit --path scopes never imply git add -A; --amend keeps the existing message unless --message is supplied.

```text
dot git commit [flags]
```

Create a commit through dot's guarded gateway instead of raw git commit. The subject is validated as a single line with no trailing full stop and a length limit, then the staged set (or an explicit --path scope) is committed. It never runs git add -A.

Pass --amend to rewrite the previous commit instead of creating a new one; it keeps the existing message unless you pass --message. With --push, an amend force-pushes with --force-with-lease, never a plain force.

Upkeep's Shepherd is opt in. With --push --shepherd on a branch other than the default, and with upkeep installed, the pull request gh finds for the branch, or else the branch until its pull request opens, is handed to Shepherd, with an export of the OpenCode session in $OPENCODE_SESSION_ID, that session's newest Plannotator Inbox thread and this machine; dot git shepherd does the same after a push. Without --shepherd, a push sends Shepherd only a pull request it already looks after, so its fixes start from the latest session, and says so when it isn't looking after one. Someone else's pull request goes with --theirs. It never fails the commit or push. Every push from a session also lets go of the stacks it held from Shepherd while it worked on them (upkeep shepherd hold), so Shepherd carries on with them.

In repositories opted into agent Oxlint, the files being committed are linted and only findings on added or modified lines are reported. Warnings print and the commit continues; errors refuse the commit until they are fixed or --skip-agent-oxlint is passed. Agents are routed here by the dot-git-commit skill and blocked from raw git commit in the OpenCode permission config.

**Modes**

```text
(default)  Commit the staged set
--path     Commit only named files
--amend    Rewrite the previous commit
--dry-run  Preview the plan without changes
```

**Options**

| Option | Description |
| --- | --- |
| `--message` `-m` `<string>` | Single-line commit subject |
| `--path` `<path>` | Commit only this file; repeatable |
| `--amend` | Amend the previous commit |
| `--push` | Push after committing |
| `--dry-run` | Preview without changing anything |
| `--skip-agent-oxlint` | Commit despite agent Oxlint errors on changed lines |
| `--shepherd` | After the push, hand the pull request to Upkeep's Shepherd |
| `--help` `-h` | Show help information |

**Message guards**

```text
Single line      Rejects multi-line messages
No em/en-dash    Rejects em/en-dashes; use a hyphen
No full stop     Rejects a trailing full stop
Warn over 60     Warns on stderr, still commits
Reject over 120  Fails; shorten the subject
```

**Base branch guard**

```text
Refuses commits to the base branch of a repo you do not own.
Owners you control are listed in git config dot.owner. Work on a feature branch.
For a maintained fork with an owned origin, opt in one exact branch with git config --local dot.maintainedForkBranch <branch>.
The exception requires owned origin fetch and push targets; global settings are ignored.
```

**Examples**

```bash
dot git commit -m "Add commit gateway"
dot git commit -m "Scope to one file" --path src/git/commands/Status.ts
dot git commit -m "Commit and push" --push
dot git commit -m "Push and hand to Shepherd" --push --shepherd
dot git commit --amend
dot git commit --amend -m "Reword the previous commit"
dot git commit -m "Preview only" --dry-run
```

## `dot git shepherd`

Hand the current branch's pull request to Upkeep's Shepherd, with this session

```text
dot git shepherd [flags]
```

Shepherd is opt in: run this after a push only when the user asks for it, or says yes when an agent asks. It hands Shepherd the pull request gh finds for the current branch, or else the branch until its pull request opens, with an export of the OpenCode session in $OPENCODE_SESSION_ID, that session's newest Plannotator Inbox thread and this machine, as dot git commit --push --shepherd does. Someone else's pull request goes with --theirs. While Shepherd is paused it hands over nothing.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git shepherd
```

## `dot git notifications`

Open the authenticated GitHub notification inbox. Without output, query or action flags, this opens the Omarchy shell panel. --all and --participating return filtered bar JSON.

```text
dot git notifications <subcommand> [flags]
```

**Modes**

```text
(default)       Open the shell notification panel
--bar-json      Status-bar JSON
```

**Options**

| Option | Description |
| --- | --- |
| `--bar-json` | JSON output for status bars and shell modules |
| `--all` | Include read notifications |
| `--participating` | Only participating threads |
| `--mark-read` `<string>` | Mark a thread as read |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git notifications
dot git notifications --bar-json
dot git notifications --participating
dot git notifications dismiss --dry-run
dot git notifications --mark-read 12345
```

### `dot git notifications dismiss`

Show a coloured repository summary, then review merged dependencies followed by remaining unread notifications. Done queues work in the background while progress appears above the next choices. Every repository offers Done, Open on GitHub, Skip and Stop. Stop ends the questions and finishes queued work before a completion and issues summary. --repo selects a single notification stack. Bar hiding preferences do not restrict this inbox.

```text
dot git notifications dismiss <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Configured repository name/path or GitHub owner/repository |
| `--dry-run` | Print repository batches and reasons without changing notifications |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git notifications dismiss
dot git notifications dismiss --repo owner/repository
dot git notifications dismiss --dry-run
dot git notifications dismiss dependencies --mode all
dot git notifications dismiss remaining
```

#### `dot git notifications dismiss dependencies`

Review unread merged Renovate/Dependabot updates regardless of CI results. All-mode excludes unverifiable CI and exits 2 when some notifications could not be inspected but nothing failed. Opening GitHub returns to the review without dismissing anything. Upkeep's notifications job runs all-mode every 15 minutes; upkeep run notifications queues it now.

```text
dot git notifications dismiss dependencies [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Configured repository name/path or GitHub owner/repository |
| `--dry-run` | Print repository batches and reasons without changing notifications |
| `--mode` `<choice>` | Mark all verified dependencies done, or prompt per repository; omit to choose (choices: all, repos) |
| `--help` `-h` | Show help information |

#### `dot git notifications dismiss remaining`

Review all other unread notifications per repository, including PRs with unresolved CI and their reasons. This pass always requires a choice before dismissal.

```text
dot git notifications dismiss remaining [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Configured repository name/path or GitHub owner/repository |
| `--dry-run` | Print repository batches and reasons without changing notifications |
| `--help` `-h` | Show help information |

## `dot git issues`

Track open issues for enabled repositories, independently of GitHub notifications

```text
dot git issues [flags]
```

Opt in with issues.enabled in private dot-git.yml. Open issues exclude pull requests and are ordered by latest update. Rules under the top-level issues.exclude list hide matching issues, such as a Dependency Dashboard; each rule matches when every field it sets (title, author, label and optional repo) matches, case-insensitively. Queries fetch at most every five minutes unless --refresh is supplied. Failed fetches retain the last successful list and report an error.

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Select an enabled repository by name or GitHub slug |
| `--refresh` | Fetch now instead of using the five-minute cache |
| `--open` | Open the tracked issue page in the Git panel |
| `--panel-json` | Return enabled repositories and their open issues as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git issues --panel-json
dot git issues --refresh
dot git issues --open
```

## `dot git watch`

Print the Git panel's state from the dot daemon as JSON, then again after each part changes

```text
dot git watch [flags]
```

The daemon reads the Git panel's parts every minute: diff (as dot git diff --bar-json prints it), panel (dot git diff --panel-json), notifications (dot git notifications --bar-json), pullRequests (dot pr list --panel-json), issues (dot git issues --panel-json) and log (dot git log --panel-json). Each is { value } or { error }, and is missing until it has been read once. Each part is published as soon as it is read, and the daemon also keeps the whole snapshot in $XDG_RUNTIME_DIR/dot/status/git.json for the Git panel. Exits 1 when the daemon can't be reached or stops.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git watch
```

## `dot git refresh`

Ask the dot daemon to read the Git panel's state again

```text
dot git refresh [flags]
```

Returns once every part has been read; dot git watch prints the changes. Exits 1 when the daemon can't be reached.

**Options**

| Option | Description |
| --- | --- |
| `--force` | Fetch pull requests and issues and re-read the commit log instead of using their caches |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git refresh
dot git refresh --force
```

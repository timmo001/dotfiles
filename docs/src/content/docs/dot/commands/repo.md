---
title: dot repo
description: "List, induct and run hooks for tracked repositories in private dot-git.yml"
sidebar:
  label: repo
search:
  keywords:
    - repo
    - repo list
    - repo search
    - repo induct
    - repo hook
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

List, induct and run hooks for tracked repositories in private dot-git.yml

```text
dot repo <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot repo list`

List tracked repositories and shortcuts from private dot-git.yml

```text
dot repo list [flags] [<query>]
```

Read-only lookup of the repositories and path shortcuts configured in private dot-git.yml, the same list behind the prefix+s picker and repository shortcuts. Reads the config directly, so it does not depend on the generated picker cache. Each entry reports name, path, github (null for shortcuts and repositories not on GitHub), aliases, kind, whether the checkout exists and whether it is the deepest tracked path containing the working directory. Each entry also reports herdr: live state from the shared Herdr server (HERDR_SOCKET_PATH or the default socket), with open, the workspaces labelled with the repository name or inside its worktrees (id, label, focused, tabCount, paneCount, agentStatus, checkoutPath, linkedWorktree), and the agents running in them (name, agent, status, workspaceId, paneId, focused, cwd). herdr is null when the server cannot be reached; agent status is a snapshot. A query matches name, aliases, GitHub slug or repository name, and path, case-insensitively, with exact matches first. --open keeps only repositories with an open Herdr workspace, and fails when the Herdr server cannot be reached. Prints JSON with --json or when run under an AI agent, otherwise an aligned table. Exits 1 when a query matches nothing, and fails when private config is unavailable or invalid.

**Options**

| Option | Description |
| --- | --- |
| `--open` | Only list repositories open in Herdr |
| `--json` | Print JSON (the default under an AI agent) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<query>` | Filter by name, alias, GitHub slug or path (exact matches first) |

**Examples**

```bash
dot repo list
dot repo list notes
dot repo list arch-repo --json
dot repo list --open --json
```

## `dot repo search`

Fuzzy-search tracked repositories and shortcuts

```text
dot repo search [flags] <query...>
```

Ranks tracked repositories from private dot-git.yml by fuzzy match on name, aliases, GitHub repository name, GitHub slug, directory name and path (path matches count for less). Each whitespace-separated term must match some field, with typo and partial-word tolerance loose enough for ambiguous queries, though a term found only inside other words (her in weather) scores lower; matches under 40 or more than 20 points below the best are dropped. Returns the top 5 by default; use --limit to change that or --all for every close match, such as a whole group of repositories. Results carry the same fields as dot repo list, including herdr, plus score (1 to 100) and matched (the fields that matched), highest score first. JSON is { results, hint }, where hint says how many more matches --limit or --all would show and is omitted when there are none; the table ends with the same hint. Prints JSON with --json or when run under an AI agent, otherwise an aligned table. Exits 1 when nothing matches.

**Options**

| Option | Description |
| --- | --- |
| `--limit` `<integer>` | Maximum results (default: 5) |
| `--all` | Return every close match instead of the top 5 |
| `--json` | Print JSON (the default under an AI agent) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<query>` | Fuzzy terms matched against name, aliases, GitHub repository name and slug, directory and path |

**Examples**

```bash
dot repo search pacman
dot repo search omarchy clock
dot repo search notse --limit 3 --json
dot repo search ha --all
```

## `dot repo induct`

Induct a local repository into private dot git config with a preview before committing

```text
dot repo induct [flags] [<path>]
```

The terminal wizard asks for Normal (first and default) or Home Assistant, then every repository field using private dot-git-presets.yml defaults and local Git identity. Flags prefill the wizard. With --noninteractive, flags override preset defaults and the command only previews; repeat the reviewed options with --commit to save. Each run validates the complete config and shows the exact diff. The config must be tracked and clean; active commit hooks are refused. Existing entries and formatting are preserved. Commits through dot git commit without pushing or including unrelated staged files. Repositories already inducted are rejected; use dot agent oxlint --opt-in to enable their agent pass.

**Options**

| Option | Description |
| --- | --- |
| `--preset` `<choice>` | Private preset (default: normal) (choices: normal, home-assistant) |
| `--name` `<string>` | Friendly repository label |
| `--github` `<string>` | GitHub owner/repository (default: origin remote when it's on GitHub, otherwise none) |
| `--aliases` `<string>` | Space- or comma-separated aliases; empty for none |
| `--post-update` `<string>` | Post-update command; empty for none |
| `--agent-oxlint` | Enable agent Oxlint; --no-agent-oxlint disables it |
| `--activity-enabled` | Enable activity checks; --no-activity-enabled disables them |
| `--activity-schedule` `<string>` | Activity schedule: five-field cron or work |
| `--notifications-enabled` | Enable notifications; --no-notifications-enabled disables them |
| `--notifications-schedule` `<string>` | Notification schedule: five-field cron or work |
| `--ignore-bot-activity` | Filter bot-only activity; --no-ignore-bot-activity shows it |
| `--pull-requests` | Show open pull requests in the Git panel; --no-pull-requests hides them |
| `--issues` | Show open issues in the Git panel; --no-issues hides them (default: the preset, for repositories you own with GitHub issues enabled) |
| `--browser` `<string>` | Named browser from dot-git.yml; empty for the desktop default |
| `--herdr-after` `<string>` | Herdr workspace to open after; empty for none (default: last entry with the preset prefix) |
| `--machines` `<string>` | Space- or comma-separated machines that want the repository; empty for none (default: the preset's) |
| `--notes-remote` `<string>` | Git remote for notes; empty for none (default: upstream when present) |
| `--agent-lint` `<string>` | Agent lint command, split on spaces; empty for none |
| `--opencode-mcp` `<string>` | Space- or comma-separated OpenCode MCP overrides: name turns a server on, !name turns it off; empty for none |
| `--noninteractive` | Use flags and preset defaults without questions; preview by default |
| `--commit` | Commit the proposed entry with --noninteractive after reviewing its preview |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<path>` | path |

**Examples**

```bash
dot repo induct
dot repo induct ~/repos/example --noninteractive --preset normal --name Example --aliases example
dot repo induct ~/repos/example --noninteractive --preset normal --name Example --aliases example --commit
```

## `dot repo hook`

Offer to run a tracked repository's post-update command

```text
dot repo hook [flags] [<path>]
```

Looks up the repository containing path (default: the working directory) in private dot-git.yml and, when it has a post_update command, asks whether to run it from the repository root, as dot up does after pulling. With --from, does nothing when HEAD still matches that revision. Untracked repositories and ones without a post_update command exit quietly. Outside a terminal or under an AI agent it only prints the command. The gpu shell function and lazygit's p binding run it after a plain git pull.

**Options**

| Option | Description |
| --- | --- |
| `--from` `<string>` | HEAD before the pull; skip when the pull did not move it |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<path>` | path |

**Examples**

```bash
dot repo hook
before=$(git rev-parse HEAD); git pull && dot repo hook --from "$before"
```

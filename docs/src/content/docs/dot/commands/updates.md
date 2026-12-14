---
title: dot updates
description: "Check everything dot up updates, for the status bar and OpenCode"
sidebar:
  label: updates
search:
  keywords:
    - updates
    - updates status
    - updates refresh
    - updates watch
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Check everything dot up updates, for the status bar and OpenCode

```text
dot updates <subcommand> [flags]
```

Refresh checks the dotfiles and dot-managed repositories, the managed skills checkout against timmo001/skills main, outdated and missing mise tools, every pending pacman and AUR update, packages from the public and private lists that aren't installed, Omarchy, and missing gh extensions and their upgrades. When dot daemon is running it keeps the status, refreshes it 15 minutes after the last full check, and answers status and refresh; watch needs it and exits 1 when it can't reach it or the daemon stops. Without the daemon, status reads the cache immediately and starts a background refresh once it is 15 minutes old, and refresh writes the cache atomically under a shared lock. Either way the cache is kept up to date. The bar's updates widget and the OpenCode skill-updates plugin read the daemon's status files ($XDG_RUNTIME_DIR/dot/status/updates-bar.json and updates.json) and run status or status --json while they are missing. status --json and watch --json print the status, its groups and the bar and footer output. Scheduled refreshes respect AUR HTTP-error backoff; manual refreshes retry immediately. Use --cache-dir and --timeout to override defaults; a custom --cache-dir always refreshes without the daemon.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates status
dot updates refresh
dot updates watch
```

## `dot updates status`

Print cached status-bar JSON and refresh stale data in the background

```text
dot updates status [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print cached dotfiles, skills and package sections, and the bar and footer output, as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates status
dot updates status --json
```

## `dot updates refresh`

Refresh the update status and notify the shell

```text
dot updates refresh [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--cache-dir` `<path>` | Status cache directory (default: XDG status-bar cache) |
| `--timeout` `<integer>` | Maximum seconds for each external check |
| `--scheduled` | Respect the AUR request backoff |
| `--quick` | Skip the package and Omarchy checks, keeping their cached status |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates refresh
dot updates refresh --quick
```

## `dot updates watch`

Print status-bar JSON from the dot daemon, then again after each change

```text
dot updates watch [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the status, its groups, and the bar and footer output, as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates watch
dot updates watch --json
```

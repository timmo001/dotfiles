---
title: dot cloud
description: "Cloud session VM helpers"
sidebar:
  label: cloud
search:
  keywords:
    - cloud
    - cloud setup
    - cloud session-start
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Cloud session VM helpers

```text
dot cloud <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot cloud setup`

Prepare Claude Code in a cloud session VM

```text
dot cloud setup [flags]
```

Links ~/.claude/settings.json to cloud/claude/settings.json, writes ~/.claude/CLAUDE.md from cloud/claude/CLAUDE.md followed by the private global AGENTS.md when the private dotfiles are present, and links the shared skills into ~/.claude/skills. cloud/setup.sh runs it as the cloud environment's setup script, after installing mise and building dot. It refuses to run unless CLAUDE_CODE_REMOTE is true, since it replaces the user-level Claude Code settings and instructions.

**Options**

| Option | Description |
| --- | --- |
| `--force` | Set up Claude Code outside a Claude Code cloud session |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot cloud setup
dot cloud setup --force
```

## `dot cloud session-start`

Add the global agent instructions when a cloud session starts

```text
dot cloud session-start [flags]
```

Claude Code SessionStart hook in the cloud settings. The setup script runs before a session has GitHub access, so it usually can't clone the private dotfiles. This clones or refreshes them, rewrites ~/.claude/CLAUDE.md with the global AGENTS.md for later reloads, and prints it as additional context when the CLAUDE.md the session started with lacked it. Does nothing outside a cloud session, prints nothing else and never fails.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot cloud session-start
```

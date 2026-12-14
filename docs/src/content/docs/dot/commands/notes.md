---
title: dot notes
description: "Integrate with the notes tool"
sidebar:
  label: notes
search:
  keywords:
    - notes
    - notes capture
    - notes capture sync
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Integrate with the notes tool

```text
dot notes <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot notes capture`

Manage the notes capture Worker

```text
dot notes capture <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot notes capture sync`

Sync watched repositories to the notes capture picker

```text
dot notes capture sync [flags]
```

Regenerate the notes capture repository picker from repositories with GitHub notifications enabled in the private dot-git.yml configuration. Updates only CAPTURE_REPOSITORIES in the ignored capture/.env.prod file the capture Alchemy stack reads. When the picker changes, deploys the notes-github stack, which copies it into the repository secret CI deploys with, then the capture stack, and restores the old picker if either deploy fails.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot notes capture sync
```

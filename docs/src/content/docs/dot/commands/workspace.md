---
title: dot workspace
description: "Set up and lay out desktop workspaces"
sidebar:
  label: workspace
search:
  keywords:
    - workspace
    - workspace setup
    - workspace relayout
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Set up and lay out desktop workspaces

```text
dot workspace <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot workspace setup`

Launch or reuse apps and rebuild this machine's workspace layout

```text
dot workspace setup [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--sleep` `<number>` | Wait before running setup logic |
| `--mode` `<choice>` | Use a mode this machine has instead of detecting work time (choices: work, normal) |
| `--list-modes` | Print this machine's modes and do nothing else |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot workspace setup
dot workspace setup --mode=work
dot workspace setup --mode=normal
dot workspace setup --list-modes
```

## `dot workspace relayout`

Apply or capture a Hyprland workspace layout

```text
dot workspace relayout [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--edit` | Capture or overwrite a preset |
| `--help` `-h` | Show help information |

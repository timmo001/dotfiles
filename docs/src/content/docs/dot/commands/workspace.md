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

Launch or reuse desktop apps and rebuild the workspace layout

```text
dot workspace setup [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--sleep` `<number>` | Wait before running setup logic |
| `--mode` `<choice>` | Use the work or normal layout instead of detecting work time (choices: work, normal) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot workspace setup
dot workspace setup --mode=work
dot workspace setup --mode=normal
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

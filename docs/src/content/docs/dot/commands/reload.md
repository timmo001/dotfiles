---
title: dot reload
description: "Reload the desktop shell and services, or selected parts"
sidebar:
  label: reload
search:
  keywords:
    - reload
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Reload the desktop shell and services, or selected parts

```text
dot reload [flags] [<part...>]
```

Reload parts of the desktop that can go stale after suspend or a change. With no parts, reloads everything except agents. agents reloads the OpenCode service's config and, through Herdr, types /reload-plugins into idle Claude Code sessions and /reload into idle Pi sessions; busy sessions are left alone, and dot update runs it after a full update. keyboard re-arms the keyboard backlight. upnext rechecks Up Next sources, restarting its service if the recheck fails while it's running; a stopped one stays stopped. The recheck opens auto-open live channels only while Up Next's auto-open switch is on, and opens none if the switch can't be read. It runs alongside the other parts because the YouTube check takes several seconds. shell stops a dot workspace command stuck on a shell menu, which frees the workspace mutation lock, regenerates shell.json, restarts the Omarchy shell and refreshes shell modules. updates refreshes available updates. doctor starts the dot doctor check.

**Options**

| Option | Description |
| --- | --- |
| `--no-auto-open` | Do not open auto-open live channels during the upnext recheck |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<part>` | Parts to reload (default: all but agents) |

**Examples**

```bash
dot reload
dot reload --no-auto-open
dot reload shell
dot reload shell updates
dot reload agents
```

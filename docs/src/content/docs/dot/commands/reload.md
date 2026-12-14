---
title: dot reload
description: "Reload services, or selected parts"
sidebar:
  label: reload
search:
  keywords:
    - reload
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Reload services, or selected parts

```text
dot reload [flags] [<part...>]
```

Reload parts that can go stale after a change. With no parts, reloads everything except agents. agents reloads the OpenCode service's config and, through Herdr, types /reload-plugins into idle Claude Code sessions and /reload into idle Pi sessions; busy sessions are left alone, and dot update runs it after a full update. updates refreshes available updates. doctor starts the dot doctor check.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<part>` | Parts to reload (default: all but agents) |

**Examples**

```bash
dot reload
dot reload updates
dot reload agents
```

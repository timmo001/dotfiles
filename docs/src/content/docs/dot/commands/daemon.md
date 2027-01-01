---
title: dot daemon
description: "Serve status checks to the bar, OpenCode and the CLI over a Unix socket"
sidebar:
  label: daemon
search:
  keywords:
    - daemon
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Serve status checks to the bar, OpenCode and the CLI over a Unix socket

```text
dot daemon [flags]
```

Run the dot daemon in the foreground, as dot-daemon.service does; dot stow enables that unit, and rebuilding dot through dot up restarts it (after mise run dot:build, restart it with systemctl --user restart dot-daemon.service). It listens on $XDG_RUNTIME_DIR/dot/daemon.sock, mode 0600, and serves over effect/rpc with NDJSON framing: the update status (dot updates status, refresh and watch, and the status dot up saves go through it when it answers), the registered services (dot services status and watch) and the Git panel (dot git watch and refresh). It loads the update status from the cache on start, refreshes it 15 minutes after the last full check and writes the cache after each change; it checks the services and reads the Git panel every minute. It also gives back agent desks (dot agent screen) that show nothing, or only a New Tab page, for about 15 seconds, clearing the page as release does. It also mirrors each status to $XDG_RUNTIME_DIR/dot/status/ (updates.json, updates-bar.json, services.json and git.json) for the bar and the OpenCode footer to watch; the directory only exists while the daemon runs. SIGINT, SIGTERM and SIGHUP stop it cleanly and remove the socket and the status files.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot daemon
```

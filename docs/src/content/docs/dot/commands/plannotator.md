---
title: dot plannotator
description: "Plannotator tooling"
sidebar:
  label: plannotator
search:
  keywords:
    - plannotator
    - plannotator inbox
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Plannotator tooling

```text
dot plannotator <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot plannotator inbox`

Open the Plannotator Inbox in its own window, starting it first when it is stopped

```text
dot plannotator inbox [flags]
```

Runs plannotator inbox --background, which starts a stopped Inbox detached and prints the running one's loopback URL, then opens that address as an Omarchy web app (omarchy-launch-webapp, a Chromium app window). A running window is raised instead of duplicated. --url opens another base address, such as an HTTPS front in front of the Inbox; without it, the window opens the Inbox's own loopback URL, which needs no login. The Inbox is still started first. --thread shows one thread (the Inbox's #thread= fragment); nothing outside Chromium can navigate an app window, so a new window opens at the thread and takes the running one's place (workspace, tiling slot and tags) before the old one closes. The timmo.plannotator-inbox bar plugin, dot workspace setup and the Plannotator Inbox desktop entry run this. Failures are also sent as a desktop notification.

**Options**

| Option | Description |
| --- | --- |
| `--url` `<string>` | Base address the Inbox window opens instead of the Inbox's own loopback URL |
| `--thread` `<string>` | Open one thread by its id |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot plannotator inbox
dot plannotator inbox --thread thr_01
dot plannotator inbox --url https://inbox.plannotator.localhost
```

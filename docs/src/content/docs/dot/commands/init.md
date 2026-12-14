---
title: dot init
description: "Run one-time first-use machine setup"
sidebar:
  label: init
search:
  keywords:
    - init
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Run one-time first-use machine setup

```text
dot init [flags]
```

Run the one-time first-use setup workflow for a fresh machine. Init prepares repos and stow links, checks the app's packages and tools, installs gh extensions, adds the managed Git config include, and trusts mise configs in tracked repos. The app owns the locale, login shell, firewall and services, so init leaves them alone. After init completes, run dot doctor. Before the bounded workflow starts, init updates or clones the optional private overlay according to DOT_ALLOW_PRIVATE. Use dot up for ongoing maintenance.

**Options**

| Option | Description |
| --- | --- |
| `--force` | Re-run init even if the machine looks initialised |
| `--log` `<path>` | Init log path (default: ~/.local/state/dot/init.log) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot init
dot init --force
```

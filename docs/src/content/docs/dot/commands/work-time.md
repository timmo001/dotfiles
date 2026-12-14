---
title: dot work-time
description: "Print whether it's work time now, as JSON"
sidebar:
  label: work-time
search:
  keywords:
    - work-time
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Print whether it's work time now, as JSON

```text
dot work-time [flags]
```

Print {"work": true} during work hours from the private work schedule, unless calendar leave is active, otherwise {"work": false}. A missing schedule counts as outside work time. Notes go to stderr, so stdout is always the JSON line.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot work-time
```

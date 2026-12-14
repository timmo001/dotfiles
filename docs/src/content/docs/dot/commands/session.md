---
title: dot session
description: "Inspect and move agent sessions"
sidebar:
  label: session
search:
  keywords:
    - session
    - session status
    - session watch
    - session send
    - session queue
    - session take
    - session remove
    - session current
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Inspect and move agent sessions

```text
dot session <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot session status`

Query an OpenCode 2 session's model, variant and context pressure

```text
dot session status [flags] [<session-id>]
```

Read-only OpenCode 2 session inspection through the configured launcher. Without a session ID it reads the current session: $OPENCODE_SESSION_ID, which OpenCode sets for its shell and Code Mode tools, else the OpenCode session Herdr reports for this pane. It never guesses from the focused pane or working directory. Reports the selected model and variant, supported variants, model limits, latest completed assistant token measurement, its age, the latest completed compaction, and separately labelled cumulative usage and cost. Context tokens include non-cached input, cache reads and writes, output and reasoning, matching OpenCode's display. Input usage includes non-cached and cached input. Pressure uses whichever percentage is higher: context-window usage or input-limit usage. Current usage is unknown after compaction without a new measurement, after a model/variant switch, or with a staged revert. Later tool results and messages are not counted. Looks back through at most 20 messages per type and marks incomplete lookups. --warn-at defaults to 70 percent: a workflow heuristic, not a proven cognitive degradation threshold. The command does not change models, compact or open sessions.

**Options**

| Option | Description |
| --- | --- |
| `--warn-at` `<number>` | Context or input percentage reported as high pressure (default: 70) |
| `--json` | Print model, limits, context measurement and cumulative usage as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<session-id>` | OpenCode 2 session ID; without it, the current session ($OPENCODE_SESSION_ID, or the one Herdr reports for this pane) |

**Examples**

```bash
dot session status
dot session status ses_example --json
dot session status ses_example --warn-at 80
```

## `dot session watch`

Show an OpenCode 2 session live and read-only

```text
dot session watch [flags] <session-id>
```

Follows a session through the OpenCode service and prints its prompt, thinking, one line per tool call and each reply as rendered markdown, in the style of OpenCode's log view. It never sends input, so it is safe in a side pane. Once the session is idle it prints how to reopen it with opencode2 --session, then exits on any key or after --close-after minutes; if the session starts working again meanwhile, it carries on showing it. The subagent viewer plugin opens it in a narrow Herdr pane for each subagent.

**Options**

| Option | Description |
| --- | --- |
| `--close-after` `<number>` | Minutes to wait for a key once the session is idle before exiting (default: 5) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<session-id>` | OpenCode 2 session ID to show |

**Examples**

```bash
dot session watch ses_example
dot session watch ses_example --close-after 1
```

## `dot session send`

Queue a session on the HA box to pick up on another machine

```text
dot session send [flags] [<session-id>]
```

Exports the session and its subagent sessions with opencode2 session export, adds a patch of uncommitted changes (untracked files included) and uploads them over SSH to the queue folder set in ~/.config/dot/session-queue.yml. Attachments are kept relative to the session's directory, then the home directory, so take restores them to the same place on the other machine without overwriting anything. The original session is left as it is.

**Options**

| Option | Description |
| --- | --- |
| `--attach` `-a` `<path>` | Send this file or folder too, such as screenshots or a scratch folder; repeatable |
| `--json` | Print the queued entry's metadata as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<session-id>` | OpenCode 2 session ID; without it, an agent sends its current session ($OPENCODE_SESSION_ID, or its own Herdr pane's) and a person picks an OpenCode pane from Herdr |

**Examples**

```bash
dot session send
dot session send ses_example --json
dot session send -a /tmp/opencode/my-task -a screenshot.png
```

## `dot session queue`

List sessions waiting in the queue

```text
dot session queue [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print pending entries as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot session queue
dot session queue --json
```

## `dot session take`

Pick up a queued session on this machine

```text
dot session take [flags] [<entry-id>]
```

Claims the entry so no other machine can take it, imports the sessions into this machine's checkout of the same repository, offers to apply the patch when HEAD matches and the tree is clean, then opens the session in its Herdr workspace with a draft prompt pasted in but not sent.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the outcome as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<entry-id>` | Entry ID from dot session queue; without it, pick one |

**Examples**

```bash
dot session take
```

## `dot session remove`

Take sessions out of the queue without picking them up

```text
dot session remove [flags] [<entry-id...>]
```

Moves pending entries to removed/ in the queue folder, so no machine can take them but they can still be recovered by hand. The original sessions are left as they are.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the removed entry IDs as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<entry-id>` | Entry IDs from dot session queue; without them, pick one |

**Examples**

```bash
dot session remove
dot session remove 20261029T165219-laptop-ses_example
```

## `dot session current`

Print the current OpenCode 2 session's ID

```text
dot session current [flags]
```

Reads $OPENCODE_SESSION_ID, which OpenCode sets for its shell and Code Mode tools, else the OpenCode session Herdr reports for this pane. Fails when neither names a session.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the session's ID, title and directory as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot session current
dot session current --json
```

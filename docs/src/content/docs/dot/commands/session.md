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
    - session cancel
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

Move a session to another machine through Upkeep's Move

```text
dot session send [flags] [<session-id>]
```

Runs upkeep moves start, the Move in Upkeep's dashboard: the session goes to the machine you pick with its workers there and every subagent. A running turn is stopped, the checkouts' uncommitted changes and unpushed commits land in fresh worktrees at the same commit, the copy gets a handoff and carries on, and the original is archived. To a machine that's off, the move waits on the Upkeep server and lands when that machine is back; dot session cancel drops it until then. A person sees each step until it lands or waits; an agent or --json gets the move as it starts. Moving an agent's own session stops its turn. Needs upkeep with $UPKEEP_SERVER and $UPKEEP_ADMIN_TOKEN.

**Options**

| Option | Description |
| --- | --- |
| `--to` `<string>` | The machine to move it to, from dot session queue; without it, a person picks one |
| `--json` | Print the move as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<session-id>` | OpenCode 2 session ID; without it, an agent sends its current session ($OPENCODE_SESSION_ID, or its own Herdr pane's) and a person picks an OpenCode pane from Herdr |

**Examples**

```bash
dot session send
dot session send ses_example --to laptop
dot session send --to station --json
```

## `dot session queue`

List the moves going on and the machines to move to

```text
dot session queue [flags]
```

Runs upkeep moves list: each move still moving, waiting for its machine to come back, or landed with only archiving the original left, newest first, and the machines a session can move to.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the moves and machines as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot session queue
dot session queue --json
```

## `dot session cancel`

Cancel a move that waits for its machine

```text
dot session cancel [flags] [<move-id...>]
```

Runs upkeep moves cancel, leaving the originals where they are. Only a move waiting for its machine can be cancelled; one that has started landing finishes.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the cancelled moves as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<move-id>` | Move IDs from dot session queue; without them, a person picks one that waits |

**Examples**

```bash
dot session cancel
dot session cancel mv_example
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

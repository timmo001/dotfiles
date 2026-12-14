---
title: dot herdr
description: "Manage the shared Herdr server and repository workspaces"
sidebar:
  label: herdr
search:
  keywords:
    - herdr
    - herdr start
    - herdr stop
    - herdr restart
    - herdr repo
    - herdr repo open
    - herdr model
    - herdr pane
    - herdr pane move
    - herdr context
    - herdr agents
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Manage the shared Herdr server and repository workspaces

```text
dot herdr <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot herdr start`

Start the default Herdr server with the desktop autostart launch context

```text
dot herdr start [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot herdr stop`

Stop the default Herdr server only when its panes are idle shells. Run outside Herdr; --check also works inside it. Lists active agents, commands, and background jobs, then exits if blocked.

```text
dot herdr stop [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--check` | Report blockers without stopping |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot herdr stop --check
dot herdr stop
```

## `dot herdr restart`

Restart the default Herdr server only when its panes are idle shells. Run outside Herdr; --check also works inside it. Lists active agents, commands, and background jobs, then exits if blocked.

```text
dot herdr restart [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--check` | Report blockers without restarting |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot herdr restart --check
dot herdr restart
```

## `dot herdr repo`

Open repository workspaces

```text
dot herdr repo <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot herdr repo open`

Open or focus a repository workspace in the shared Herdr session, attaching a tiled terminal when needed. Commands reuse an idle shell pane by default, checking the focused pane, other panes in its tab, then other tabs before splitting right. --layout vertical always splits right, horizontal splits below, and tab always opens a new tab. --modifiers selects the same behaviour from Qt click/Enter modifiers, with Ctrl taking priority over Alt, then Shift. Placement flags are mutually exclusive. Use --agent to resolve the launcher, label and kind from dot herdr agents; it cannot be combined with a command or --agent-kind. With --agent opencode2, --model creates an OpenCode session on a uniquely matched model before launching the full TUI and sending any prompt. Agent launches wait for readiness and verify the selected kind before naming or prompting. --prompt-file reads the prompt from a file before anything is launched and cannot be combined with --prompt. --no-focus leaves the current view alone. --after-prefix places a newly created workspace after the last workspace whose label starts with the prefix, keeping related workspaces together. Without it, a new workspace whose label starts with a [tag] joins that tag's group, and one whose label extends an existing one by a whole word (Dotfiles Private after Dotfiles) joins that group. A herdr_after label in dot-git.yml takes priority: the workspace opens straight after the nearest open workspace in its herdr_after chain, or straight before the first open workspace that chains back to it. A linked Git worktree of a checkout opens through Herdr's worktree open instead, grouped under its repository with Herdr's label, and reuses its workspace when already open. --json reports resource IDs, creation flags, agent details, model and whether the prompt was sent. Without a command or --agent, focus the workspace; an empty command opens a shell using the selected layout.

```text
dot herdr repo open [flags] <label> <directory> [<tab-label>] [<command>]
```

**Options**

| Option | Description |
| --- | --- |
| `--layout` `<choice>` | Auto reuses an idle shell pane, otherwise splits right; vertical splits right, horizontal splits below, tab opens a new tab (choices: auto, vertical, horizontal, tab) |
| `--modifiers` `<integer>` | Qt keyboard modifier bitmask: Ctrl new tab, Alt split below, Shift split right, otherwise auto |
| `--prompt` `<string>` | Initial prompt to send through Herdr after the agent is ready |
| `--prompt-file` `<string>` | Read the initial prompt from a file; use for multi-line or shell-sensitive briefs; cannot be combined with --prompt |
| `--agent-kind` `<string>` | Expected Herdr agent kind for an explicit command |
| `--agent` `<string>` | Installed launcher from dot herdr agents, such as opencode2 |
| `--model` `<string>` | OpenCode 2 model or unique name match, optionally with #variant; requires --agent opencode2 |
| `--variant` `<string>` | Model variant such as low; requires --model and cannot be combined with #variant |
| `--agent-name` `<string>` | Unique Herdr agent name, assigned before prompting |
| `--after-prefix` `<string>` | Place a newly created workspace after the last workspace whose label starts with this prefix |
| `--no-focus` | Keep the current view focused without opening a terminal client |
| `--json` | Print resource IDs, creation flags, agent details and prompt status as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<label>` | Herdr workspace label |
| `<directory>` | Repository working directory |
| `<tab-label>` | Optional command tab label; defaults to the selected agent label or Shell |
| `<command>` | Optional command to run |

**Exit codes**

```text
0  Repository workspace focused or opened
1  Herdr operation failed
2  Invalid arguments
```

## `dot herdr model`

Switch the model and variant of an existing Herdr OpenCode 2 agent. Validates the model with opencode2 models and any #variant or --variant against the project's model catalogue before updating the session through the API. Omitting the variant selects the model's default settings. Does not send a prompt or interrupt a request already in progress.

```text
dot herdr model [flags] <target> <model>
```

**Options**

| Option | Description |
| --- | --- |
| `--variant` `<string>` | Model variant such as low; cannot be combined with #variant |
| `--json` | Print the session ID and selected model as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<target>` | Herdr agent name or pane ID |
| `<model>` | OpenCode 2 model or unique name match, optionally with #variant |

## `dot herdr pane`

Move panes between tabs

```text
dot herdr pane <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot herdr pane move`

Move a pane into another tab, beside a chosen pane

```text
dot herdr pane move [flags] [<pane>]
```

Moves the focused pane, or a pane ID or live agent name, into another tab or out into a new tab. On a terminal, anything the flags leave open is asked for: which pane when its tab has several, the destination (filterable across every workspace, current workspace first: each workspace's tabs with their panes and agents, then a new tab there), which pane to split beside when the destination has several, and the split direction, offering first the one that suits that pane's shape. Without a terminal, or with --json, the focused panes are used, --split defaults to auto and --to is required. --to new opens a new tab in the pane's workspace, or in --workspace. Esc, Ctrl+C or Ctrl+D cancels. Moving into another workspace gives the pane a new ID, which the output reports; agent names follow the pane.

**Options**

| Option | Description |
| --- | --- |
| `--to` `<string>` | Destination tab ID, tab number in the pane's workspace, tab label, or new |
| `--workspace` `<string>` | Workspace ID or label for --to new (default: the pane's workspace) |
| `--target` `<string>` | Pane ID or agent name in the destination tab to split beside |
| `--split` `<choice>` | Split direction; auto picks right for wide panes and down for tall ones (choices: auto, right, down) |
| `--no-focus` | Leave focus where it is |
| `--json` | Print the moved pane, tab and split as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<pane>` | Pane ID or agent name to move (default: the focused pane) |

**Examples**

```bash
dot herdr pane move
dot herdr pane move reviewer --to 2 --split auto
dot herdr pane move --to new
dot herdr pane move --to new --workspace Dotfiles
```

## `dot herdr context`

Show context for a locally attached Herdr terminal

```text
dot herdr context [flags]
```

Shows the selected workspace, tab, pane, directory and Git repository while a local foreground terminal client is connected to the selected Herdr session. Desktop window focus is not required. JSON uses attached: false and null context fields when no terminal is attached. Without --session, uses the SDK's HERDR_SOCKET_PATH, HERDR_SESSION and default socket selection. Local Linux process and socket checks do not detect remote clients. Probe failures exit non-zero with an error on stderr. --watch emits changed context as newline-delimited JSON, following workspace, tab and pane events with a 30-second fallback. Send refresh followed by a newline on stdin to collect and emit context even when unchanged. Watch failures emit null and an error on stderr; dropped connections reconnect automatically.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Emit attached-session context as JSON |
| `--watch` | Watch context changes as newline-delimited JSON |
| `--session` `<string>` | Select a Herdr session (use default for the default socket) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot herdr context
dot herdr context --json
dot herdr context --watch --json
dot herdr context --session default
```

## `dot herdr agents`

List installed agent targets shared by repository and release pickers

```text
dot herdr agents [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

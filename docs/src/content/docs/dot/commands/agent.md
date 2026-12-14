---
title: dot agent
description: "Agent harness tooling: instruction sync, linting, tools and detection"
sidebar:
  label: agent
search:
  keywords:
    - agent
    - agent sync
    - agent lint
    - agent oxlint
    - agent browser
    - agent browser on
    - agent browser off
    - agent browser status
    - agent browser shot
    - agent browser record
    - agent screen
    - agent screen on
    - agent screen claim
    - agent screen release
    - agent screen flag
    - agent screen unflag
    - agent screen off
    - agent screen status
    - agent screen view
    - agent screen place
    - agent screen size
    - agent screen opacity
    - agent screen padding
    - agent screen border
    - agent screen label
    - agent screen take
    - agent screen give
    - agent tools
    - agent detect
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Agent harness tooling: instruction sync, linting, tools and detection

```text
dot agent <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot agent sync`

Mirror AGENTS.md to agent harness instruction files

```text
dot agent sync [flags]
```

Mirror ~/.config/opencode/AGENTS.md to each agent harness's instruction file, then trust each tracked repository from private dot-git.yml in Claude Code (~/.claude.json) so it opens without the workspace trust prompt. Each repository is trusted once, the first time its checkout exists; dot remembers it in its state directory, so untrusting it in Claude Code later sticks. Runs as part of dot update and dot init.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent sync
```

## `dot agent lint`

Run the repository's agent_lint commands from private dot-git.yml on changed files

```text
dot agent lint [flags] [<path...>]
```

Collect files changed in the working tree against HEAD, plus untracked files that are not ignored, and run the configured agent_lint commands in parallel from the repository root under dot run --timeout, reporting results in config order. Deleted files and submodule changes are left out. Paths narrow the changed files. --all uses every tracked and untracked file that is not ignored instead, so commands run without changes. --only runs just the named commands and reports only those. A run argument of exactly {files} expands to the changed files matching the command's include globs; commands without it run as they are, but only when a changed file matches. Each result is passed, failed, timed-out or skipped, with the last lines of output for failures. Exits non-zero when any command fails or times out. Repositories without agent_lint print a notice and exit zero.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print one JSON report instead of log lines |
| `--all` | Lint every file, not only changed ones |
| `--only` `<string>` | Run only the command with this name; repeatable |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<path>` | path |

**Examples**

```bash
dot agent lint
dot agent lint --json
dot agent lint src/one.ts src/two.ts --json
dot agent lint --all --only Typecheck --json
```

## `dot agent oxlint`

Run the advisory generic Oxlint pass on JavaScript and TypeScript changes in an opted-in repository. Repository-owned Oxlint takes precedence. Use --changed normally, explicit paths to lint whole files, or --all when explicitly requested. Pass --force to run despite those skips.

```text
dot agent oxlint [flags] [<path...>]
```

Run the generic @timmo001/oxlint-rules recommended config from a dot-managed cache without changing the target repository. The current repository must set agent_oxlint: true in private dot-git.yml. Repositories with their own Oxlint config, dependency, script, or local binary are skipped because their local setup takes precedence. Pass --force to run anyway. Diagnostics are advisory and do not make these personal rules authoritative for the host repository. --changed compares the working tree and untracked files with HEAD, prints only findings on added or modified lines, and exits non-zero when any remain. Paths with --changed limit that comparison to those files or directories. dot git commit runs the same check on the files it commits.

**Modes**

```text
--changed  Lint uncommitted changes, reporting only changed lines; add paths to narrow
<path>...  Lint explicit files or directories in full
--all      Lint the complete repository tree
--force    Run even if opt-in or repository Oxlint would skip
--opt-in   Enable and commit the existing config entry; add paths or --all to also lint
```

**Options**

| Option | Description |
| --- | --- |
| `--all` | Lint the complete repository tree |
| `--changed` | Lint uncommitted changes and report only findings on changed lines; paths narrow the scope |
| `--opt-in` | Enable the existing private config entry and commit the single-line change |
| `--force` | Run even if the repository is not opted in or already has Oxlint |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<path>` | path |

**Opt-in**

```text
--opt-in adds or sets only agent_oxlint: true in an existing private repository entry, preserving all other bytes. If the entry is missing, it offers the repo induct wizard with agent Oxlint prefilled as enabled. Without a terminal it prints induction instructions. The config must be tracked and clean. Active commit hooks are refused rather than bypassed so formatters cannot expand the change. Commits through dot git commit without pushing; unrelated staged files are excluded. An existing opt-in creates no commit.
```

**Examples**

```bash
dot agent oxlint --changed
dot agent oxlint --changed src/example.ts
dot agent oxlint src/example.ts
dot agent oxlint src/one.ts src/two.ts
dot agent oxlint --all
dot agent oxlint --force src/example.ts
dot agent oxlint --opt-in
```

## `dot agent browser`

Station's virtual screen, where agents use browse with the TV off

```text
dot agent browser <subcommand> [flags]
```

Station only. On starts a private D-Bus session, a headless KWin with one 2560x1440 virtual output at scale 1 on the wayland-agent socket, and Chromium on it with its own profile and the unpacked browse extension, each as a transient user unit (agent-browser-bus, agent-browser-kwin, agent-browser-chromium) bound to the one before, then waits for browse to connect. KWin gets its own bus so it can't clash with Plasma's KWin when the TV desktop starts. Browse's own screenshots and recordings capture a page; shot and record capture the whole screen. browse opens its tabs in the background and never focuses them, so give shot or record the agent's tab with --tab: it's brought to the front through Chromium's DevTools port (9223, localhost only) first. Off stops all three.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent browser on
dot agent browser status
dot agent browser shot /tmp/opencode/task/screen.png
dot agent browser off
```

### `dot agent browser on`

Start the virtual screen and Chromium on it, and wait for browse

```text
dot agent browser on [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent browser on
```

### `dot agent browser off`

Stop Chromium, the virtual screen and its bus

```text
dot agent browser off [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent browser off
```

### `dot agent browser status`

Say which parts are running and whether browse is connected

```text
dot agent browser status [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent browser status
```

### `dot agent browser shot`

Save a PNG of the whole virtual screen, browser window included

```text
dot agent browser shot [flags] <file>
```

**Options**

| Option | Description |
| --- | --- |
| `--tab` `<string>` | The browse tab to bring to the front first: its id from navigate or browse status |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<file>` | PNG file to write |

**Examples**

```bash
dot agent browser shot /tmp/opencode/task/screen.png
dot agent browser shot --tab 1681122476 /tmp/opencode/task/screen.png
```

### `dot agent browser record`

Record the whole virtual screen as MP4 for a number of seconds

```text
dot agent browser record [flags] <file>
```

KWin streams the screen through PipeWire and KDE's kpipewire encodes it at the screen's full 2560x1440. KWin only sends a frame when the screen changes, so ffmpeg then fills the recording out to a steady 30 fps and holds the last frame to the full length; a still screen gives a still video rather than a single frame. It fails when nothing was written.

**Options**

| Option | Description |
| --- | --- |
| `--seconds` `<integer>` | How long to record, up to 600 |
| `--tab` `<string>` | The browse tab to bring to the front first: its id from navigate or browse status |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<file>` | MP4 file to write |

**Examples**

```bash
dot agent browser record /tmp/opencode/task/screen.mp4
dot agent browser record --seconds 30 --tab 1681122476 /tmp/opencode/task/screen.mp4
```

## `dot agent screen`

Headless screens where agents' browser windows run without showing

```text
dot agent screen <subcommand> [flags]
```

On adds a headless Hyprland output named AGENT. A window rule in hypr/monitors.lua sends every new browse window there without focus, since browse opens each one as about:blank; page popups that start blank go there too, unless a Chromium window on one of your own workspaces had focus, which sends the popup back there. Claim then moves a session's window to a desk of its own, AGENT-1 to AGENT-6, each a headless output with one workspace, so sessions stay apart and each can be watched. All are 2560x1440 at scale 1.6, far from the real monitors so the cursor can't reach them. Hyprland draws them like real monitors, so the browser keeps rendering, but nothing shows on a real screen. Status lists each screen, who holds it and what's on it. Each screen with windows shows as a translucent corner view on the focused monitor that moves to the other corner when the pointer reaches it; view switches them to tiled windows, full screen, or nothing (Super + Shift + S steps through them). Take moves your pointer and keyboard onto one, for a sign-in or anything else an agent hands over, without moving its window off the desk (Super + Ctrl + S takes it and gives it back). Release frees a session's desk once its tabs are closed, and off removes them all, but both refuse while windows are left, since Omarchy would move them onto a real monitor.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen on
dot agent screen claim
dot agent screen status
dot agent screen view
dot agent screen take
dot agent screen release
dot agent screen off
```

### `dot agent screen on`

Add the agent screen that holds new browse windows off-screen

```text
dot agent screen on [flags]
```

Adds the AGENT headless output that holds new browse windows until a session claims a desk, and switches the agent screen view to the corner overlay, whatever view was left from before.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen on
```

### `dot agent screen claim`

Give a session a desk of its own and move its new browse window there

```text
dot agent screen claim [flags]
```

Run straight after opening the session's first browse tab. The newest window waiting on AGENT moves to the session's desk, a headless output of its own (AGENT-1 to AGENT-6), which is added if needed. A session claiming again moves its next window to the same desk. browse puts every session's tabs in one window, so while another session's window is on a desk, a later session's tabs open there too: claim then says which desk they share and succeeds without moving anything. Who holds each desk is kept in $XDG_RUNTIME_DIR/dot-agent-desks.json.

**Options**

| Option | Description |
| --- | --- |
| `--session` `<string>` | Who the desk is for (default: $OPENCODE_SESSION_ID) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen claim
dot agent screen claim --session ses_123
```

### `dot agent screen release`

Free a session's desk and remove its output, once its tabs are closed

```text
dot agent screen release [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--session` `<string>` | Whose desk to free (default: $OPENCODE_SESSION_ID) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen release
```

### `dot agent screen flag`

Say a session needs you on its desk, such as for a sign-in

```text
dot agent screen flag [flags]
```

Flags the session's desk (AGENT when it has none): its view grows to twice its size, stops dodging the pointer and takes an accent border, and a notification says what to do. A hidden agent view comes back to show it. Taking the desk over, dot agent screen unflag or the desk emptying clears it, and dot agent screen take with no screen goes to a flagged desk first.

**Options**

| Option | Description |
| --- | --- |
| `--session` `<string>` | Whose desk needs you (default: $OPENCODE_SESSION_ID) |
| `--message` `<string>` | What to do there, for the notification |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen flag --message "Sign in to GitHub"
dot agent screen flag --session ses_123
```

### `dot agent screen unflag`

Clear a session's flag once you're no longer needed there

```text
dot agent screen unflag [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--session` `<string>` | Whose desk to clear (default: $OPENCODE_SESSION_ID) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen unflag
```

### `dot agent screen off`

Remove the agent screen and its desks, once nothing is left on them

```text
dot agent screen off [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen off
```

### `dot agent screen status`

Say which agent screens are on, who holds each desk and what's on it

```text
dot agent screen status [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen status
```

### `dot agent screen view`

Show the agent screens in the corner, tiled, full screen, or not at all

```text
dot agent screen view [flags] [<mode>]
```

overlay stacks a translucent view of each agent screen with windows in the corner of the focused monitor, labelled with its desk, and they move to the opposite place when the pointer reaches them (dot agent screen place sets where); it's how they show whenever they're on. Drawn by the timmo.agent-screen Omarchy shell plugin. tile opens a wl-mirror window per screen with windows, tiled like any other, as agent-screen-mirror-<output> user services; each closes once its screen empties. fullscreen fills the focused monitor with them side by side, until Escape or a click. Once every screen is empty, tile and fullscreen go back to overlay. hidden shows nothing until the screens are next turned on. Without a mode it steps overlay, tile, fullscreen, hidden; Super + Shift + S runs that. When they're off it says so in a notification.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<mode>` | overlay, tile, fullscreen or hidden; without it, the next one |

**Examples**

```bash
dot agent screen view
dot agent screen view overlay
dot agent screen view tile
```

### `dot agent screen place`

Move the agent screens' corner views to another place on the monitor

```text
dot agent screen place [flags] <place>
```

The views sit there, stacked, and move to the opposite place while the pointer is over them. When the media screen's view shares a place with them, they stack together. The shell keeps the place across restarts.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<place>` | A corner (top-left, top-right, bottom-left, bottom-right) or the middle of an edge (top, bottom, left, right) |

**Examples**

```bash
dot agent screen place bottom-right
dot agent screen place top
```

### `dot agent screen size`

Make the agent screens' corner views bigger or smaller

```text
dot agent screen size [flags] <size>
```

Each view is that share of the monitor's width, 30% at first; smaller and larger step through round sizes, every 2% from 10% to 30%, every 5% up to 60% and every 10% after, from a size between them to the nearest. A stack that would run off the monitor shrinks to fit. The shell keeps the size across restarts.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<size>` | smaller, larger, or a percentage of the monitor's width from 10 to 100, such as 24 |

**Examples**

```bash
dot agent screen size smaller
dot agent screen size 25
```

### `dot agent screen opacity`

Make the agent screens' corner views more or less see-through

```text
dot agent screen opacity [flags] <opacity>
```

Sets how solid the corner views are, 70% at first; less and more step it by 10. Tile, full screen, takeover and a flagged view are always solid. The shell keeps it across restarts.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<opacity>` | less, more, or a percentage from 20 (mostly see-through) to 100 (solid), such as 70 |

**Examples**

```bash
dot agent screen opacity less
dot agent screen opacity 60
```

### `dot agent screen padding`

Move the agent screens' corner views further from or nearer the monitor's edges

```text
dot agent screen padding [flags] <padding>
```

Sets the gap between the corner views and the monitor's edges, 24px at first, scaled with the shell's spacing; less and more step through 0, 4, 6 and 8, then by 8. It counts from the bar, which they always keep clear of. When the media screen's view shares their place, the stack takes the larger of the two paddings. The shell keeps it across restarts.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<padding>` | less, more, or a number of pixels from 0 to 200, such as 24 |

**Examples**

```bash
dot agent screen padding more
dot agent screen padding 48
```

### `dot agent screen border`

Change the border around the agent screens' views, or take it away

```text
dot agent screen border [flags] <border>
```

Sets the border's width on every agent screen view, corner, full screen and takeover alike, following the theme's border width until set; less and more step it by 1, and default goes back to the theme's. A flagged view still shows its accent border, so it can be seen. The shell keeps it across restarts.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<border>` | none, default (the theme's width), less, more, or a number of pixels from 0 to 12, such as 2 |

**Examples**

```bash
dot agent screen border none
dot agent screen border 2
```

### `dot agent screen label`

Show or hide the desk and session label along the bottom of the agent screens' views

```text
dot agent screen label [flags] <state>
```

On at first. Applies to every agent screen view, corner, full screen and takeover alike. The shell keeps it across restarts.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<state>` | on, off, or toggle |

**Examples**

```bash
dot agent screen label off
dot agent screen label toggle
```

### `dot agent screen take`

Take over an agent screen with your own pointer and keyboard

```text
dot agent screen take [flags] [<screen>]
```

For when an agent hands something over, such as a sign-in or 2FA, or to use what's on the media screen (dot overlay). The pointer and keyboard move onto the screen and focus its newest window, which stays where it is, and the screen shows full screen on the monitor you were on, pointer included. The headless screens sit apart from the real monitors, so the pointer stays there until you give it back. Run again to step to the next screen with windows, the media screen first; after the last it gives it back. Super + Ctrl + S runs it. It also gives it back by itself a moment after the taken screen empties.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<screen>` | The screen to take over, such as AGENT-1 or OVERLAY (the media screen); without it, the first with windows, or the next while taken over |

**Examples**

```bash
dot agent screen take
dot agent screen take AGENT-1
```

### `dot agent screen give`

Give a taken over agent screen back, and your pointer and view with it

```text
dot agent screen give [flags]
```

Puts the pointer, focus and agent screen view back where they were before dot agent screen take. The agent's window stays on its desk.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent screen give
```

## `dot agent tools`

List the dot commands exposed to agents as Code Mode tools

```text
dot agent tools [flags]
```

List the dot commands that the OpenCode cli-tools plugin exposes as typed Code Mode tools under tools.dot.*. The list is opt-in and kept in dot/src/commands/AgentTools.ts; each entry's input schema is generated from the command's arguments and flags. --json prints the manifest the plugin reads: tool name, command path, summary, read or write access, pinned state, timeout, whether the command has --json, the input JSON Schema, and how each input maps back to an argument or flag. Write tools ask for permission through dot.write.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the tool manifest as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent tools
dot agent tools --json
```

## `dot agent detect`

Detect whether an AI coding agent is running dot

```text
dot agent detect [flags]
```

Detect whether dot is running under an agent harness from agent environment variables, falling back to a Linux /proc process-ancestry check. Exits 0 when an agent is detected and 1 otherwise, so scripts can branch with `if dot agent detect`. Set DOT_AGENT=1 to force detection on or DOT_AGENT=0 to force it off.

**Modes**

```text
(default)  Print the detected agent, or a no-agent message
--quiet    Print only the provider id (nothing when no agent)
--json     Print the detection result as JSON
```

**Options**

| Option | Description |
| --- | --- |
| `--quiet` `-q` |  |
| `--json` | Print JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot agent detect
dot agent detect --quiet
dot agent detect --json
dot agent detect && echo running under an agent
```

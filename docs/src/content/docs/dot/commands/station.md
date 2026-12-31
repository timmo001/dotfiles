---
title: dot station
description: "Work with Station from this machine"
sidebar:
  label: station
search:
  keywords:
    - station
    - station desktop
    - station desktop on
    - station desktop off
    - station desktop toggle
    - station desktop status
    - station desktop watch
    - station screen
    - station screen game
    - station screen desktop
    - station screen off
    - station screen moonlight
    - station screen last
    - station screen status
    - station screen keyboard
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Work with Station from this machine

```text
dot station <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station desktop on
dot station screen game
dot station screen status
```

## `dot station desktop`

Use Station's TV as an extra desktop for this machine

```text
dot station desktop <subcommand> [flags]
```

On adds a headless Hyprland output named STATION, whose mode comes from hypr/monitors.lua, makes sure Sunshine is running and can capture the desktop, restarting it once when it started before Hyprland at login or still isn't accepting connections 20 seconds into its run, and waits for it (it streams the output through output_name = STATION in ~/.config/sunshine/sunshine.conf), then runs dot screen moonlight on Station over SSH, to the destination in the private ~/.config/dot/station-screen.yml (ssh: user@host), at the output's size and refresh rate, with sound on both machines. That shows Moonlight full screen in gamescope instead of Station's desktop or gaming mode, which also takes the TV out of HDR, since the stream is SDR. It also starts a watcher that removes the output when Moonlight closes there, such as when another dot screen command takes the TV, or when Station has been unreachable for a minute. Off runs dot screen last on Station while Moonlight is on its TV, which closes it so the TV goes back to what it showed before, stops the watcher and removes the output, so its workspaces move back; the watcher removes it too. Each shows a notification, as does On when it can't reach Station. SSH calls share one connection, kept for 60 seconds after the last.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station desktop on
dot station desktop off
dot station desktop toggle
```

### `dot station desktop on`

Add the Station desktop and show it on Station

```text
dot station desktop on [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station desktop on
```

### `dot station desktop off`

Close Moonlight on Station, back to what it showed, and remove the Station desktop

```text
dot station desktop off [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station desktop off
```

### `dot station desktop toggle`

Turn the Station desktop off when it's on, otherwise on

```text
dot station desktop toggle [flags]
```

The laptop binds it to Super + Alt + S, and the Station Desktop app runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station desktop toggle
```

### `dot station desktop status`

Say whether the Station desktop is on and Moonlight is showing it

```text
dot station desktop status [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station desktop status
```

### `dot station desktop watch`

Remove the Station desktop once Moonlight on Station closes

```text
dot station desktop watch [flags]
```

Run by dot station desktop on as the station-desktop-watch user unit. One SSH connection checks on Station every 2 seconds, since Station's firewall limits new connections; when it drops, it reconnects every 10 seconds rather than taking that as Moonlight closing. Once Station has been unreachable for a minute while this machine was awake, such as when it reboots or shuts down, it removes the desktop too; a suspend here starts the minute again.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station desktop watch
```

## `dot station screen`

Switch what Station's TV shows

```text
dot station screen <subcommand> [flags]
```

Each runs the matching dot screen command on Station over SSH, to the destination in the private ~/.config/dot/station-screen.yml, sharing the Station desktop's SSH connection.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station screen game
dot station screen status
```

### `dot station screen game`

Show Steam's gaming mode on Station's TV

```text
dot station screen game [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station screen game
```

### `dot station screen desktop`

Show the Plasma desktop on Station's TV

```text
dot station screen desktop [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station screen desktop
```

### `dot station screen off`

Close whatever is on Station's TV, leaving it headless

```text
dot station screen off [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station screen off
```

### `dot station screen moonlight`

Show a Moonlight stream full screen on Station's TV

```text
dot station screen moonlight [flags] <host>
```

For any other stream: dot station desktop on already runs this for the Station desktop, and also watches for it closing.

**Options**

| Option | Description |
| --- | --- |
| `--width` `<integer>` | Stream width |
| `--height` `<integer>` | Stream height |
| `--fps` `<integer>` | Stream frame rate, and the TV's |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<host>` | Sunshine host to stream from |

**Examples**

```bash
dot station screen moonlight desktop.local
```

### `dot station screen last`

Switch Station's TV back to what it showed before the latest switch

```text
dot station screen last [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station screen last
```

### `dot station screen status`

Say what's on Station's TV and what its next login starts

```text
dot station screen status [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station screen status
```

### `dot station screen keyboard`

Show or hide Plasma's on-screen keyboard on Station's TV

```text
dot station screen keyboard [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot station screen keyboard
```

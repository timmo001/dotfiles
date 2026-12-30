---
title: dot screen
description: "Switch Station's TV between gaming mode, the desktop, a Moonlight stream and nothing"
sidebar:
  label: screen
search:
  keywords:
    - screen
    - screen game
    - screen desktop
    - screen off
    - screen moonlight
    - screen moonlight-session
    - screen last
    - screen setup
    - screen keyboard
    - screen steam-beta
    - screen steam-beta game
    - screen steam-beta desktop
    - screen sensor
    - screen status
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Switch Station's TV between gaming mode, the desktop, a Moonlight stream and nothing

```text
dot screen <subcommand> [flags]
```

Station boots to a text console, so Plasma Login Manager only runs while a screen is on. game, desktop and moonlight set the session it logs into with CachyOS's steam-set-session, the helper Steam's Switch to Desktop also uses, then restart it, replacing whatever was on screen; off stops it. Each works the same typed on Station or over SSH, and the game, desk and headless commands in /usr/local/bin run them. polkit lets wheel users start, stop and restart the login manager without a password.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen game
dot screen desktop
dot screen off
```

## `dot screen game`

Show Steam's gaming mode on the TV

```text
dot screen game [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen game
game
```

## `dot screen desktop`

Show the Plasma desktop on the TV

```text
dot screen desktop [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen desktop
desk
```

## `dot screen off`

Close whatever is on screen, back to the text console

```text
dot screen off [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen off
headless
```

## `dot screen moonlight`

Show a Moonlight stream full screen on the TV

```text
dot screen moonlight [flags] <host>
```

Logs in to the Moonlight session, which runs Moonlight in gamescope instead of Plasma or Steam, replacing whatever was on screen; closing Moonlight puts that back, or stops the login manager when nothing was on screen. gamescope tells the TV it's SDR, which KWin never does, so a TV that was in HDR on the desktop leaves it. The TV runs at the stream's frame rate in full-range colour, from the modes gaming mode saved in ~/.config/gamescope/modes.cfg, since at 4K 60 Hz Intel's driver otherwise sends limited range that the USB-C to HDMI adapter doesn't tell the TV about. dot station desktop on the laptop runs it. dot up installs the session.

**Options**

| Option | Description |
| --- | --- |
| `--width` `<integer>` | Stream width |
| `--height` `<integer>` | Stream height |
| `--fps` `<integer>` | Stream frame rate, and the TV's |
| `--app` `<string>` | The host's Sunshine app to stream |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<host>` | Sunshine host to stream from |

**Examples**

```bash
dot screen moonlight laptop.local --width 2560 --height 1440
```

## `dot screen moonlight-session`

Run the Moonlight session that dot screen moonlight starts

```text
dot screen moonlight-session [flags]
```

The command the dot-moonlight.desktop login session runs: runs the stream dot screen moonlight asked for, then goes back to what was on screen before. Not for typing.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen moonlight-session
```

## `dot screen last`

Switch back to what was on screen before the latest switch

```text
dot screen last [flags]
```

Each switch (game, desktop, off and moonlight, and a Moonlight stream closing) keeps what was on screen before it in ~/.local/state/dot/screen-last.json, so running it twice swaps between the two. On Moonlight it closes the stream, whose session goes back by itself. The login screen isn't kept.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen last
```

## `dot screen setup`

Make the TV the main screen and turn on HDR, as Plasma does at login

```text
dot screen setup [flags]
```

First reads the EDID again for any connected screen the kernel read none for, which can happen through the USB-C to HDMI link after gaming mode and leaves the TV on 640x480, then tells KWin through udev. Then makes the first connected screen that isn't the laptop's own panel Plasma's main screen (priority 1) at 250%, with the panel and new windows. With the lid shut it switches the laptop's own screen off, since logind and KWin leave it on and Plasma and Big Picture would use it, and with the lid open it switches it back on. Then it runs dot hdr on. With only the panel connected, the main screen stays as it is. Plasma runs this at every login.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen setup
```

## `dot screen keyboard`

Show or hide Plasma's on-screen keyboard

```text
dot screen keyboard [flags]
```

Shows Plasma's on-screen keyboard through KWin's virtual keyboard, or hides it when it's showing. KWin only brings it up by itself after touch input, so this is how a mouse, a controller in Steam's desktop layout, Moonlight or RDP call it up. The On-Screen Keyboard entry in the app menu and on the desktop runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen keyboard
```

## `dot screen steam-beta`

Keep the Steam beta chosen in one mode for the other

```text
dot screen steam-beta <subcommand> [flags]
```

Gaming mode runs the Steam Deck client, whose betas are steamdeck_publicbeta and steamdeck_beta, and the desktop runs the normal client, whose beta is publicbeta. Both keep the choice in ~/.local/share/Steam/package/beta and reset a name they don't know to stable, so a beta chosen in one mode was lost in the other. This rewrites the file into the name the given mode's client understands: publicbeta becomes steamdeck_publicbeta for gaming mode, a Steam Deck beta becomes publicbeta for the desktop, and steamdeck_stable becomes the desktop's stable. steam-launcher.service runs the game form before gaming mode's Steam starts, and the desktop's Steam and Big Picture shortcuts run the desktop form.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen steam-beta game
dot screen steam-beta desktop
```

### `dot screen steam-beta game`

Translate the Steam beta choice for gaming mode's client

```text
dot screen steam-beta game [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen steam-beta game
```

### `dot screen steam-beta desktop`

Translate the Steam beta choice for the desktop's client

```text
dot screen steam-beta desktop [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen steam-beta desktop
```

## `dot screen sensor`

Publish what's on screen to Home Assistant (used by dot-screen-sensor.service)

```text
dot screen sensor [flags]
```

Keeps sensor.station_tv_screen (desktop, game_mode, laptop, other or off) current through ha-bridge and MQTT discovery, following systemd's D-Bus signals and the Moonlight state file. moonlight is laptop when the laptop is streaming and other for any other host. Because every switch restarts the login manager, the last value is held until the new one is up: off shows once the login manager has been down for 12 seconds, or at the login screen for 45. The sensor is unavailable while the service is stopped, and expires 3 minutes after Station stops sending. --remove clears its retained messages.

**Options**

| Option | Description |
| --- | --- |
| `--id` `<string>` | Publish a throwaway sensor with this object id instead |
| `--remove` | Take the sensor out of Home Assistant and exit |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen sensor --remove
```

## `dot screen status`

Say what's on screen and what the next login starts

```text
dot screen status [flags]
```

While the Plasma desktop is on screen it also says whether HDR is on. dot station desktop on the laptop reads the On screen line to know when Moonlight closes.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot screen status
```

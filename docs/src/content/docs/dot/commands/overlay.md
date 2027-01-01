---
title: dot overlay
description: "The media screen: one off-screen screen for videos, cameras, files and apps, shown on your monitor"
sidebar:
  label: overlay
search:
  keywords:
    - overlay
    - overlay on
    - overlay toggle
    - overlay view
    - overlay place
    - overlay size
    - overlay opacity
    - overlay padding
    - overlay border
    - overlay label
    - overlay aspect
    - overlay move
    - overlay close
    - overlay send
    - overlay reload
    - overlay status
    - overlay copy
    - overlay copy workspace
    - overlay copy stop
    - overlay open
    - overlay camera
    - overlay app
    - overlay play-pause
    - overlay volume
    - overlay mute
    - overlay next
    - overlay previous
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

The media screen: one off-screen screen for videos, cameras, files and apps, shown on your monitor

```text
dot overlay <subcommand> [flags]
```

On adds a headless Hyprland output named OVERLAY with one workspace, set up in hypr/monitors.lua beside the agent screens. The timmo.agent-screen Omarchy shell plugin shows it on the focused monitor at one of eight places, see-through at an opacity you set (dot overlay opacity), where it stays put and shows its controls when the pointer reaches it: a ring of arrows that moves it to any place, with step aside in the middle, which sends it to the opposite place until the pointer leaves the area it covered; + and − for its size; ● and ○ for its opacity; tile, full screen, take over, hide, settings (the Overlays panel) and close; previous and next window, mute, volume and play or pause; and, for the window in front, fit, reload, send to desktop and close. Every button says what it does in a tooltip. It keeps clear of the bar. Its bar icon, after the display icon, opens the Overlays panel (Ctrl + Alt + O), which does what the keys do for both kinds of screen. If the agent screens' views share its place, they stack. Take it over with dot agent screen take (Super + Ctrl + S) to use what's on it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay toggle
dot overlay open https://www.twitch.tv/somechannel
dot overlay camera reolink-front-door/1
dot overlay move
dot overlay view
dot overlay place top-right
dot overlay status
dot overlay close
```

## `dot overlay on`

Turn the media screen on, empty, and show it in its corner

```text
dot overlay on [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay on
```

## `dot overlay toggle`

Show or hide the media screen and a copy on it

```text
dot overlay toggle [flags]
```

Super + Alt + O runs it. When the media screen is off it turns it on, empty; when nothing is on it, it turns it off; otherwise it hides it or shows it in its corner again. With a workspace copied (dot overlay copy workspace) a press only ever hides or shows.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay toggle
```

## `dot overlay view`

Show the media screen in its corner, tiled, full screen, or not at all

```text
dot overlay view [flags] [<view>]
```

corner shows it at its place on the focused monitor, where it stays put and shows its controls when the pointer reaches it. tile shows it in a window of the Omarchy shell's, titled Media screen, which Hyprland tiles like any other, with the corner's controls under the pointer. It stays where you put it, at its size, through next and previous and a copy starting or ending, until you pick another view, hide or close the media screen, close the window, or nothing is left on it. While a copied workspace is back on your monitors with nothing else on the media screen, it says which workspace that is. fullscreen fills the focused monitor with it until Escape. hidden shows nothing until Super + Alt + O. Super + Alt + V steps corner, tile, fullscreen. Drawn by the timmo.agent-screen Omarchy shell plugin.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<view>` | corner, tile, fullscreen or hidden; without it, the next of corner, tile and fullscreen |

**Examples**

```bash
dot overlay view
dot overlay view fullscreen
```

## `dot overlay place`

Move the media screen's view to another place on the monitor

```text
dot overlay place [flags] <place>
```

When the agent screens' views share the place, they stack together. The shell keeps the place across restarts. The ring of arrows on the media screen's view moves it too.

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
dot overlay place bottom-left
dot overlay place top
```

## `dot overlay size`

Make the media screen's corner view bigger or smaller

```text
dot overlay size [flags] <size>
```

The view is that share of the monitor's width, 24% at first; smaller and larger step through round sizes, every 2% from 10% to 30%, every 5% up to 60% and every 10% after, from a size between them to the nearest, as its + and − do. The shell keeps the size across restarts.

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
dot overlay size larger
dot overlay size 25
```

## `dot overlay opacity`

Make the media screen's corner view more or less see-through

```text
dot overlay opacity [flags] <opacity>
```

Sets how solid the corner view is, 80% at first; less and more step it by 10, as its ○ and ● do. Its controls stay solid, and tile and full screen are always solid. The shell keeps it across restarts.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<opacity>` | less, more, or a percentage from 20 (mostly see-through) to 100 (solid), such as 80 |

**Examples**

```bash
dot overlay opacity less
dot overlay opacity 100
```

## `dot overlay padding`

Move the media screen's corner view further from or nearer the monitor's edges

```text
dot overlay padding [flags] <padding>
```

Sets the gap between the corner view and the monitor's edges, 24px at first, scaled with the shell's spacing; less and more step through 0, 4, 6 and 8, then by 8. It counts from the bar, which it always keeps clear of. When the agent screens' views share its place, the stack takes the larger of the two paddings. The shell keeps it across restarts.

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
dot overlay padding less
dot overlay padding 0
```

## `dot overlay border`

Change the border around the media screen's view, or take it away

```text
dot overlay border [flags] <border>
```

Sets the border's width on the media screen's view, in its corner, full screen and taken over alike, following the theme's border width until set; less and more step it by 1, and default goes back to the theme's. The shell keeps it across restarts.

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
dot overlay border none
dot overlay border 2
```

## `dot overlay label`

Show or hide the "Media screen" label along the bottom of its view

```text
dot overlay label [flags] <state>
```

Off at first. With it on, the controls at the bottom of the corner view sit above it. The shell keeps it across restarts.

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
dot overlay label on
dot overlay label toggle
```

## `dot overlay aspect`

Change the media screen's shape to fit what's in front, or to a ratio you give

```text
dot overlay aspect [flags] <aspect>
```

Changes the OVERLAY output's mode, kept 1440 high (3840 wide at most), so the window in front and every view of the media screen take that shape; the corner view keeps about the same area. fit takes a screenshot of the media screen and drops the black bars a player puts around its picture, keeping the player's own controls, such as Kestrel's bar along the bottom, so the picture fills the rest edge to edge at whatever shape that takes; it measures again after each change, up to three times, since the controls don't grow with the screen. When there are no bars it keeps the shape it has. The window keeps its shape while it's in front, the link, file or camera page it shows keeps it for next time, and default goes back to 16:9 and forgets it. Other windows come to the front at their own shape.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<aspect>` | fit (the picture in front, edge to edge), default (16:9), or width:height, such as 4:3 or 1824:1440 |

**Examples**

```bash
dot overlay aspect fit
dot overlay aspect 4:3
```

## `dot overlay move`

Move the focused window onto the media screen, or back off it

```text
dot overlay move [flags]
```

Super + O runs it. A window moved there fills the media screen with no bar or gaps, and the media screen shows if it was hidden. While you've taken the media screen over (dot agent screen take), it moves the focused window back to the monitor you came from and gives the screen back.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay move
```

## `dot overlay close`

Close what's on the media screen and turn it off, or close one window

```text
dot overlay close [flags] [<window>]
```

With no window it closes everything on the media screen, then removes it; it stays on if anything refuses to close, since Omarchy would move it onto a real monitor. With a window it closes just that one and fills the screen with the newest left; the media screen view's close this window button runs it with front. The shell runs dot overlay close by itself once the last window on it closes.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<window>` | The address of one window to close, as dot overlay status lists it, or front for the one in front; without it, everything, and the media screen turns off |

**Examples**

```bash
dot overlay close
dot overlay close front
dot overlay close 0x55d0c0a1b2c0
```

## `dot overlay send`

Send a window on the media screen to your desktop

```text
dot overlay send [flags] [<window>]
```

Moves it onto the workspace showing on your focused monitor, or the one you took the media screen over from, as a normal window with focus, and fills the media screen with the newest window left. Unlike dot overlay move it needs no focus on the window. The media screen view's send to desktop button runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<window>` | The address of the window to send, as dot overlay status lists it; without it, the one in front |

**Examples**

```bash
dot overlay send
dot overlay send 0x55d0c0a1b2c0
```

## `dot overlay reload`

Reload what's in front on the media screen

```text
dot overlay reload [flags] [<window>]
```

Sends the window F5 through Hyprland, so a page such as a camera whose stream froze loads again. A browser ignores keys while it doesn't have focus, so the window has focus for a moment, then your focus and pointer go back where they were. Players such as mpv ignore it. The media screen view's reload button runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<window>` | The address of the window to reload; without it, the one in front |

**Examples**

```bash
dot overlay reload
```

## `dot overlay status`

Say whether the media screen is on, how it shows and what's on it

```text
dot overlay status [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay status
```

## `dot overlay copy`

Open what the focused window shows on the media screen, muted, or end it

```text
dot overlay copy <subcommand> [flags]
```

Super + Shift + O runs it. A browser window's page, or a local mpv's file, is opened again on the media screen as dot overlay open would, so everything on the media screen works on it. It starts muted, and the mute button turns its sound on. YouTube plays in mpv, without chat, a video from about where you were. A Twitch channel or video opens in Twitch's pop-out player in your browser. The window you copied is left as it was. While its workspace shows on a monitor, and the copy is the window in front, the copy plays on muted and the corner and full screen views hide; a tile stays. Leaving gives the sound back and brings the view back, unless you've hidden it yourself. Again on the same window, or closing the copy any way, ends it; on another window it switches to that one. If the window closes, the copy stays on the media screen. The address comes from the tabs the Relaunch As App extension records. A window with nothing to open again, such as a terminal, stays where it is: its workspace is copied as dot overlay copy workspace does, and only that window shows. One copy is on at a time: a new one ends a copied workspace, putting it back.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay copy
dot overlay copy workspace
```

### `dot overlay copy workspace`

Show the focused workspace on the media screen while you're elsewhere, or put it back

```text
dot overlay copy workspace [flags]
```

Super + Alt + Shift + O runs it. Nothing moves until you leave the workspace: it then sits on a hidden screen the shape of its monitor, so no window changes size, and the media screen shows it, with the usual view, take over, place, size, opacity, padding and border. Going back to it by any route brings it home, and leaving it shows it again; a tiled view stays where it is meanwhile. Nothing is muted or paused. The key again, or closing it, puts it back and closes none of its windows. Closing or moving away its last window while you're elsewhere ends it. One copy is on at a time: this ends a window's copy. It steps in turn with what else is on the media screen (dot overlay next). It comes back to a monitor if the shell restarts, a monitor is unplugged, the hidden screen goes or the computer is suspended.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay copy workspace
```

### `dot overlay copy stop`

End whichever copy is on

```text
dot overlay copy stop [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay copy stop
```

## `dot overlay open`

Open a link or file on the media screen

```text
dot overlay open [flags] <target>
```

YouTube links, and video, audio and picture files, play in mpv, through yt-dlp for links. A Twitch channel or video opens in Twitch's pop-out player in your browser, so signed in as you are there, with sound if your browser lets player.twitch.tv play it (Allowed to play sound in Chromium's settings); the mute button turns it on otherwise. It has no volume buttons. Anything else, such as a page, a local preview or an HTML file, opens as a web app window. It lands on the media screen without taking focus and fills it, and the media screen shows if it was hidden. Prints the window's address, for dot overlay close.

**Options**

| Option | Description |
| --- | --- |
| `--maximised` | Keep the media screen's bar and gaps instead of filling it |
| `--by` `<string>` | Who opened it, as dot overlay status shows (default: $OPENCODE_SESSION_ID, or you) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<target>` | A link with its scheme, such as https://, or a file |

**Examples**

```bash
dot overlay open https://www.youtube.com/watch?v=dQw4w9WgXcQ
dot overlay open ~/Videos/clip.mkv
dot overlay open http://localhost:4321
```

## `dot overlay camera`

Show a Kestrel camera on the media screen

```text
dot overlay camera [flags] <camera>
```

Opens Kestrel's camera page from $KESTREL_URL (default http://arch-station.local:7380) as a web app window filling the media screen. A camera already there comes to the front instead. Prints the window's address.

**Options**

| Option | Description |
| --- | --- |
| `--hide` `<string>` | Parts of the camera page to leave out, as a comma list, "all" for just the video, or "" for none |
| `--by` `<string>` | Who opened it (default: $OPENCODE_SESSION_ID, or you) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<camera>` | A Kestrel camera id, such as reolink-front-door/1 |

**Examples**

```bash
dot overlay camera reolink-front-door/1
dot overlay camera bambu/camera --hide all
```

## `dot overlay app`

Launch an app onto the media screen

```text
dot overlay app [flags] <command> [<args...>]
```

Runs it with its window on the media screen, filling it, without taking focus. An app that's already running and opens its window from that process lands where it likes, so this waits 10 seconds and gives up. Prints the window's address.

**Options**

| Option | Description |
| --- | --- |
| `--maximised` | Keep the media screen's bar and gaps instead of filling it |
| `--by` `<string>` | Who opened it (default: $OPENCODE_SESSION_ID, or you) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<command>` | The app to run, after -- |
| `<args>` | Its arguments |

**Examples**

```bash
dot overlay app -- btop
dot overlay app --maximised -- obs
```

## `dot overlay play-pause`

Play or pause what's in front on the media screen

```text
dot overlay play-pause [flags]
```

A player in front, such as mpv (with mpv-mpris), goes through playerctl. A web page in front goes through its browser's player when that's playing the page, and otherwise gets Space, as YouTube takes it, through a moment's focus that then goes back, since a browser's windows share one player that could be playing another tab. A Kestrel page always gets Space, and Twitch's player always gets K. The play button on the media screen's view runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay play-pause
```

## `dot overlay volume`

Turn what's in front on the media screen up or down

```text
dot overlay volume [flags] <direction>
```

A player, such as mpv (with mpv-mpris), goes through playerctl. A Kestrel page in front gets Shift+Up or Shift+Down, its volume keys (Kestrel 0.7.53 and later), through a moment's focus that then goes back: louder also turns its sound on, and quieter while it's off leaves it off. Any other browser window in front has no volume of its own to set, Twitch's player included, so it says so. The volume buttons on the media screen's view run it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<direction>` | up or down, by 5% |

**Examples**

```bash
dot overlay volume up
```

## `dot overlay mute`

Mute or unmute what's in front on the media screen

```text
dot overlay mute [flags]
```

A web page in front gets M, as Twitch and YouTube take it, and a Kestrel page gets U, its sound key, through a moment's focus that then goes back. Players have no mute of their own, so muting one sets the volume to 0 and keeps the old one, and unmuting puts it back (full volume when it was muted some other way). The mute button on the media screen's view runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay mute
```

## `dot overlay next`

Bring the next window on the media screen to the front

```text
dot overlay next [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay next
```

## `dot overlay previous`

Bring the previous window on the media screen to the front

```text
dot overlay previous [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay previous
```

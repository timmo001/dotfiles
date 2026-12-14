---
title: dot hdr
description: "Switch the primary monitor between HDR and SDR"
sidebar:
  label: hdr
search:
  keywords:
    - hdr
    - hdr on
    - hdr off
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Switch the primary monitor between HDR and SDR

```text
dot hdr <subcommand> [flags]
```

The primary monitor is HDMI-A-2 on the desktop host and the focused monitor elsewhere. On sets 10-bit output with HDR colour management and doubled SDR brightness, and saves the setting so a Hyprland reload keeps it; off restores 8-bit sRGB. Either does nothing when the monitor is already there. The hdr-on and hdr-off scripts wrap these for launchers that take a script path, such as a desktop entry for a video app. Games use dot game, which turns HDR on as part of gaming mode. On Station, which runs Plasma, it switches HDR and wide colour on every connected screen through kscreen-doctor instead, from any shell or over SSH; on also sets each screen's EDID as its colour profile in SDR and HDR, and a screen without HDR is reported and left alone. Plasma runs dot hdr on at every login through dot screen setup, and gaming mode has its own HDR switch in Steam's display settings.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot hdr on
dot hdr off
```

## `dot hdr on`

Switch the primary monitor to HDR

```text
dot hdr on [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot hdr on
```

## `dot hdr off`

Switch the primary monitor back to SDR

```text
dot hdr off [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot hdr off
```

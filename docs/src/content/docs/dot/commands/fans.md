---
title: dot fans
description: "Control chassis fans from a Home Assistant temperature"
sidebar:
  label: fans
search:
  keywords:
    - fans
    - fans run
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Control chassis fans from a Home Assistant temperature

```text
dot fans <subcommand> [flags]
```

Reads ~/.config/dot/fans.yml: entity (a Home Assistant temperature sensor), device (a liquidctl --match string), channels (a list such as fan1 and fan2), ramp ({ from, to } in °C), speed ({ min, max } in percent) and optionally cpu ({ hwmon, label, ramp }, such as k10temp and Tctl). Watches the entity through ha-bridge and ramps the channels linearly from speed.min at ramp.from to speed.max at ramp.to, in 5% steps. With cpu, it also polls that hwmon temperature every 5 seconds, ramps it on cpu.ramp from the average of the last 60 seconds of readings, and runs the fans at the higher of the two speeds; an unreadable CPU sensor sets speed.max. An unavailable or non-numeric reading, no reading within 30 seconds, or a stopped watcher sets speed.max until readings resume; the watcher restarts after 15 seconds. Health is written to $XDG_STATE_HOME/dot/fans/status.json for the status field of a dot services descriptor. Stopping hands the device back to motherboard control with liquidctl initialize.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot fans run
```

## `dot fans run`

Control chassis fans from a Home Assistant temperature (used by dot-fans.service)

```text
dot fans run [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot fans run
```

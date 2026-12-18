---
title: dot setup
description: "Set up package repositories and Herdr machines"
sidebar:
  label: setup
search:
  keywords:
    - setup
    - setup private
    - setup private repo
    - setup public
    - setup public repo
    - setup herdr
    - setup herdr machines
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Set up package repositories and Herdr machines

```text
dot setup <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot setup private`

Set up private package sources

```text
dot setup private <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot setup private repo`

Sync and register the private pacman repository

```text
dot setup private repo [flags]
```

Sync the private Arch package repo mirror, write the private pacman repo snippet, and add the Include line to /etc/pacman.conf when it is missing. This repairs Omarchy pacman.conf refreshes that remove local repository includes. Privileged writes prefer pkexec and fall back to sudo.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot setup private repo
```

## `dot setup public`

Set up public package sources

```text
dot setup public <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot setup public repo`

Trust and register the public timmo pacman repository

```text
dot setup public repo [flags]
```

Download the public signing key, require its pinned full fingerprint, locally sign it in pacman's keyring, and register the signed [timmo] repository before the other package repositories. The command fails before changing trust or pacman configuration when the repository is unavailable or the downloaded fingerprint does not match.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot setup public repo
```

## `dot setup herdr`

Set up Herdr

```text
dot setup herdr <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot setup herdr machines`

Save the Herdr SSH machines from the private machine list in Herdr and hc

```text
dot setup herdr machines [flags]
```

Sync SSH authorised keys, known hosts and saved `hc` machines from the private ~/.config/dot/herdr-machines.yml. A machine whose host is this device's hostname is left out, so a device never lists itself. Each listed machine hc doesn't have yet is added with `hc machine add --install`, named from its label in lowercase ("[HA] SSH" is ha-ssh), and an ssh:// target with a port goes through --via. A machine that can't be reached is tried again next time. `dot up herdr` runs the same steps and only reports them when they add machines or fail.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot setup herdr machines
```

---
title: dot up
description: "Check everything, pick what to update, then run it."
sidebar:
  label: up
search:
  keywords:
    - up
    - update
    - up dotfiles
    - up skills
    - up repos
    - up stow
    - up tools
    - up plugins
    - up containers
    - up herdr
    - up agents
    - up shell
    - up gh
    - up packages
    - up system
    - up clean
    - up disk
    - up health
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Aliases: `dot update`

Check everything, pick what to update, then run it. The picker lists the stages with work (dotfiles, skills, repos, stow, tools, plugins, containers, herdr, agents, shell), then gh extensions, missing packages, and apt and release packages; each also runs on its own, headless, as `dot up <stage>`, along with the clean, disk and health stages. Phase flags (--pull, --stow, --app) run only those dotfiles phases. Internal --no-self-update, --post-hook-repo, --started-at, --group, --declined and --changed flags carry a run across the self-update restart.

```text
dot up <subcommand> [flags]
```

dot up checks everything it can update or install: the dotfiles and tracked repositories, the skills checkout, global mise tools, pending apt upgrades, packages from the public and private lists that aren't installed, GitHub release packages and gh extensions. It saves the result for the status cache, lists it, then asks which groups to run, offering only those with work, all ticked. --yes runs every group with work. Without a terminal, it still checks first and stops when nothing is pending; with work, it reruns itself in a Herdr tab in the dotfiles workspace and prints the pane to follow, or fails when Herdr can't open one. Groups run in order:

1. Stages: dotfiles, skills, repos, stow, tools, plugins, containers, herdr, agents and shell, as `dot up <stage>` runs them. Containers is offered when podman auto-update --dry-run finds a pending update. A stage that wasn't offered still runs when an earlier one changed something it applies: stow and Herdr after a dotfiles pull that brings new links or Herdr pins, tools after a dotfiles pull that brings mise changes, plugins after a tools upgrade, agents after a dotfiles pull or changed skills or plugins, and the shell after any change; stow, tools, plugins and Herdr are checked again first. A stage offered and left unticked never runs.
2. gh extensions: installs missing ones and upgrades the rest.
3. Missing packages: installs apt packages from the public and private lists.
4. System: installs SMART monitoring (smartd, logging its alerts to the journal) root-owned, then runs apt-get update and upgrade --with-new-pkgs (with -y under --yes), then installs the latest release .deb of each package in .dot-public-deb-releases.yml whose installed version differs.
5. Clean: as `dot up clean`, offered only with --force.
6. Disk space: as `dot up disk`, offered only with --force.

It finishes with a summary of updated repositories, mise tools and every step, then runs dot up --check to report what is still pending. dot up <stage>, the phase flags and --repo end the same way, except with --json.

--check reports everything without changing anything. --check-repos reports only the dotfiles repositories, as the status check uses it. Phase flags (--pull, --stow, --app) run only those dotfiles phases, without the picker.

Use --repo PATH (repeatable) to pull selected repositories, restore their pinned submodules and run configured post-update commands after HEAD changes. Pulled public dotfiles also rebuild dot; stow, agent instructions and the rest of a dotfiles pull are left to dot up, which the closing check lists. Add --pull to only pull and run post-update commands.

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Fast-forward this repository when local work can be preserved, then run its post-update command; repeat for a batch. Pulled dotfiles only rebuild dot, leaving stow and the rest to dot up |
| `--pull` | Run the repository pull phase only |
| `--stow` | Generate completions, sync MCP configs, and stow only |
| `--app` | Install Bun dependencies and rebuild the dot binary only |
| `--check` | Report everything dot up would update or install, without changing anything |
| `--check-repos` | Report only dotfiles pulls, pending pins and stow changes, skipping local work |
| `--check-all` | Also check development repos for pulls, skipping local work |
| `--yes` | Run every group with work without asking, and pass -y to apt-get upgrade |
| `--force` | Offer every group, even with nothing pending |
| `--group` `<choice>` | Internal: the groups picked before a restart handoff (choices: dotfiles, skills, repos, stow, tools, plugins, containers, herdr, agents, shell, gh, packages, system, clean) |
| `--declined` `<choice>` | Internal: the groups offered but not picked before a restart handoff (choices: dotfiles, skills, repos, stow, tools, plugins, containers, herdr, agents, shell, gh, packages, system, clean) |
| `--changed` `<choice>` | Internal: the stages that changed something before a restart handoff (choices: dotfiles, skills, repos, stow, tools, plugins, containers, herdr, agents, shell, gh, packages, system, clean) |
| `--no-self-update` | Skip the internal self-update phase, which pulls the public and private dotfiles |
| `--no-reload` | Skip agent reload and module refresh |
| `--post-hook-repo` `<string>` | Internal post-hook repository |
| `--started-at` `<integer>` | Internal: epoch ms the run started, for the summary timing |
| `--help` `-h` | Show help information |

**Exit codes**

```text
0   Update completed, or nothing to update
1   Fatal workflow failure, or a group failed
2   Update check could not finish
10  Update check found work
```

**Examples**

```bash
dot up
dot up --check
dot up --yes
dot up --stow
```

## `dot up dotfiles`

Pull the public and private dotfiles and their pinned submodules, and rebuild dot when its source moved. Never prompts, so it can run in the background.

```text
dot up dotfiles [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up dotfiles
dot up dotfiles --json
```

## `dot up skills`

Move the skills checkout to the latest main, rebuild skill-maintenance and relink skills. Never prompts, so it can run in the background.

```text
dot up skills [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up skills
dot up skills --json
```

## `dot up repos`

Pull tracked repositories that are behind, leaving any with work in progress alone; name repositories to pull just those. Never prompts, so it can run in the background.

```text
dot up repos [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Repository paths to pull, instead of every safe one |

**Examples**

```bash
dot up repos
dot up repos ~/repos/upkeep
dot up repos --json
```

## `dot up stow`

Generate completions, sync MCP config and skills, and stow. Never prompts, so it can run in the background.

```text
dot up stow [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up stow
dot up stow --json
```

## `dot up tools`

Install missing mise tools, upgrade the rest and prune removed ones. Never prompts, so it can run in the background.

```text
dot up tools [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up tools
dot up tools --json
```

## `dot up plugins`

Update the Pi and OpenCode plugins. Never prompts, so it can run in the background.

```text
dot up plugins [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up plugins
dot up plugins --json
```

## `dot up containers`

Keep Podman Quadlet containers current: podman auto-update pulls the image of each running container marked AutoUpdate=registry, restarts the units whose image changed and rolls back a unit that fails to start, then podman image prune --all --force removes unused images. Each container updated, rolled back or that failed to update gets its own action. It fails only when every pull failed, so one registry being down warns and is tried again next run. Without Podman or marked containers it changes nothing. Pinned images aren't touched; they change through their Quadlet file, which stow applies. Never prompts, so it can run in the background.

```text
dot up containers [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up containers
dot up containers --json
```

## `dot up herdr`

Restore pinned Herdr plugins and sync the saved Herdr and hc machines. Never prompts, so it can run in the background.

```text
dot up herdr [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up herdr
dot up herdr --json
```

## `dot up agents`

Sync agent instructions and reload running agents. Never prompts, so it can run in the background.

```text
dot up agents [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up agents
dot up agents --json
```

## `dot up shell`

Start the doctor check. Never prompts, so it can run in the background.

```text
dot up shell [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up shell
dot up shell --json
```

## `dot up gh`

Install missing gh extensions and upgrade the installed ones. Never prompts, so it can run in the background.

```text
dot up gh [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up gh
dot up gh --json
```

## `dot up packages`

Install the apt packages from the public and private lists that aren't installed, with apt-get install -y through sudo. Changed lists the packages installed. With --json or no terminal it needs passwordless sudo, and skips without it (run dot up packages by hand). Never prompts, so it can run in the background.

```text
dot up packages [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up packages
dot up packages --json
```

## `dot up system`

Set up SMART monitoring (smartd) where sudo needs no password, then upgrade the apt packages headless by running sudo -n /usr/local/sbin/dot-system-upgrade, a root-owned copy of system-upgrade/dot-system-upgrade installed by hand with a sudo rule for that one path: apt-get update, upgrade with new dependencies keeping existing config files, autoremove --purge and autoclean, then the GPU's CDI spec when nvidia-ctk is installed, which a boot unit it sets up refreshes instead when the driver changed. It warns when the installed copy differs from the dotfiles, with the sudo install command to fix it; without the script or its sudo rule it fails naming the fix instead of prompting. Changed reports the package count, and /var/run/reboot-required is a warning. The interactive dot up's System group still prompts for sudo and installs the release packages. Never prompts, so it can run in the background.

```text
dot up system [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up system
dot up system --json
```

## `dot up clean`

Free space without sudo: mise prune --yes, then remove old files from the folders listed in the optional ~/.config/dot/clean.yml (folders: [{ path, olderThan }], such as logs older than 14 days), leaving the folders themselves. Changed reports the space freed. Never prompts, so it can run in the background.

```text
dot up clean [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up clean
dot up clean --json
```

## `dot up disk`

Check every disk against this machine's limits in ~/.config/dot/disk.yml, reading statfs and btrfs's sysfs figures only, never walking a folder. A limit is reported once, again if it worsens from warn to critical, and clears once it has recovered by a margin; what's reported is kept in ~/.local/state/dot/disk-check.json. Changed means a limit was newly crossed, which is also logged to the journal at error priority. Never prompts, so it can run in the background.

```text
dot up disk [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up disk
dot up disk --json
```

## `dot up health`

Report what's newly failing: the registered services listed in the optional ~/.config/dot/health.yml (services and exclude, id patterns) that are failed, stale, stopped or not installed, their backups older than staleAfter, smartd alerts on this machine, and errors from the last dot doctor. Each failure is notable and logged at error priority the run it starts, then stays quiet until it clears. Changed means something new is failing; dot up itself doesn't run this stage. Never prompts, so it can run in the background.

```text
dot up health [flags] [<repo...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the result as JSON on stdout, with the log on stderr |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<repo>` | Not used by this stage |

**Examples**

```bash
dot up health
dot up health --json
```

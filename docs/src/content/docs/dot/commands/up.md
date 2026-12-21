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
    - up first-party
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

Check everything, pick what to update, then run it. The picker lists the stages with work (dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents, shell), then gh extensions, missing packages and the system update; each also runs on its own, headless, as `dot up <stage>`, along with the clean, disk and health stages. Phase flags (--pull, --stow, --app) run only those dotfiles phases. Internal --no-self-update, --post-hook-repo, --started-at, --group, --declined and --changed flags carry a run across the self-update restart.

```text
dot up <subcommand> [flags]
```

dot up checks everything it can update or install: the dotfiles and tracked repositories, the skills checkout, global mise tools, Pi, Plannotator and OpenCode plugins, pending pacman and AUR packages, packages from the public and private lists that aren't installed, Omarchy and gh extensions. It saves the result for the bar, lists it, then asks which groups to run, offering only those with work, all ticked. --yes runs every group with work. Without a terminal, it still checks first and stops when nothing is pending; with work, it reruns itself in a Herdr tab in the dotfiles workspace and prints the pane to follow, or fails when Herdr can't open one. Groups run in order:

1. Stages: dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents and shell, as `dot up <stage>` runs them. First-party offers the pending updates from the [timmo] repository, installing its unit root-owned first, and System takes the rest. Containers is offered when podman auto-update --dry-run finds a pending update. A stage that wasn't offered still runs when an earlier one changed something it applies: stow and Herdr after a dotfiles pull that brings new links or Herdr pins, tools after a dotfiles pull that brings mise changes, plugins after a tools upgrade, agents after a dotfiles pull or changed skills or plugins, and the shell after any change; stow, tools, plugins and Herdr are checked again first. A stage offered and left unticked never runs.
2. gh extensions: installs missing ones and upgrades the rest.
3. Missing packages: installs packages from the public and private lists.
4. System: installs the Omarchy patch hook, the first-party upgrade unit and the LAN-direct routing unit (which sends traffic for networks the machine is on straight there rather than through Tailscale subnet routes) with its systemd-resolved setting for .local names, SMART monitoring (smartd, logging its alerts to the journal), and on a btrfs root the weekly light balance timer (which keeps unallocated space free so metadata can grow) and monthly scrub timer (which waits for mains power) root-owned, and on the laptop a logind setting that suspends on lid close while plugged in, then hands over to omarchy update -y for pacman, AUR and Omarchy updates, skipping its ready prompt and running its later prompts unattended. When a dotfiles patch no longer applies to the pending Omarchy, it holds the system update back and offers a Herdr agent to fix the patch.

It finishes with a summary of updated repositories, mise tools and every step, then runs dot up --check to report what is still pending. dot up <stage>, the phase flags and --repo end the same way, except with --json.

--check reports everything without changing anything. --check-repos reports only the dotfiles repositories, and --check-all every tracked repository, as the status check uses it. Phase flags (--pull, --stow, --app) run only those dotfiles phases, without the picker.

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
| `--yes` | Run every group with work without asking |
| `--force` | Offer every group, even with nothing pending |
| `--group` `<choice>` | Internal: the groups picked before a restart handoff (choices: dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents, shell, gh, packages, system, clean) |
| `--declined` `<choice>` | Internal: the groups offered but not picked before a restart handoff (choices: dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents, shell, gh, packages, system, clean) |
| `--changed` `<choice>` | Internal: the stages that changed something before a restart handoff (choices: dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents, shell, gh, packages, system, clean) |
| `--no-self-update` | Skip the internal self-update phase, which pulls the public and private dotfiles |
| `--no-reload` | Skip agent reload and module refresh |
| `--post-hook-repo` `<string>` | Internal post-hook repository |
| `--started-at` `<integer>` | Internal: epoch ms the run started, for the summary timing |
| `--help` `-h` | Show help information |

**Exit codes**

```text
0   Update completed, or nothing to update
1   Fatal workflow failure, or the system update was held back
2   Update check could not finish
10  Update check found work
11  Legacy Hypr migration is required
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

Update the Pi, Plannotator and OpenCode plugins. Never prompts, so it can run in the background.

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

## `dot up first-party`

Upgrade the packages installed from the signed [timmo] repository through dot-first-party-upgrade@<user>.service, which polkit lets you start without a password, then restart the user units whose main process still runs a replaced binary; any other process still on an old binary, such as one inside the compositor's unit, is only reported. The packages' install scripts restart their own services first, so nothing restarts twice. Only [timmo] is refreshed, so it can't become a partial system upgrade. Does nothing until dot init, or ticking System in dot up, installs the unit. Never prompts, so it can run in the background.

```text
dot up first-party [flags] [<repo...>]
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
dot up first-party
dot up first-party --json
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

Refresh shell modules, start the doctor check and refresh the bar. Never prompts, so it can run in the background.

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

Install the packages from the public and private lists that aren't installed: public ones with omarchy-pkg-aur-add (yay --noconfirm), private ones with pacman --noconfirm. Changed lists the packages installed. With --json or no terminal it needs passwordless sudo, and skips without it (run dot up packages by hand). Never prompts, so it can run in the background.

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

Upgrade headless: apply Station's system settings (lid, boot target, lingering and the rest), the first-party and LAN-direct units, then sudo -n pacman -Syu --noconfirm. It skips, rather than fail or prompt, on an Omarchy machine, where omarchy update runs from dot up's System group, and without passwordless sudo. Changed reports the package count, and a kernel upgrade is a reboot warning. The interactive dot up's System group lists the pending packages before its picker, then runs pacman -Syu --noconfirm through sudo, which can still ask for a password. Never prompts, so it can run in the background.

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

Report what's newly failing: the registered services listed in the optional ~/.config/dot/health.yml (services and exclude, id patterns) that are failed, stale, stopped or not installed, their backups older than staleAfter, smartd alerts and btrfs scrub errors on this machine, and errors from the last dot doctor. Each failure is notable and logged at error priority the run it starts, then stays quiet until it clears. Changed means something new is failing; dot up itself doesn't run this stage. Never prompts, so it can run in the background.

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

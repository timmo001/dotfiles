---
title: Command Reference
description: Every dot command, alias, flag and example, generated from the CLI command tree.
sidebar:
  order: 2
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

This page lists every `dot` command from the same Effect command tree that powers parsing, help, dispatch, and shell completions.

## `dot init`

Run one-time first-use machine setup

```text
dot init [flags]
```

Run the one-time first-use setup workflow for a fresh machine. Init prepares repos, stow links, mise tools, packages, and machine hooks, and trusts mise configs in tracked repos. After init completes, reboot so the Omarchy session picks up host env, then run dot doctor. Before the bounded workflow starts, init updates or clones the optional private overlay according to DOT_ALLOW_PRIVATE. Use dot up for ongoing maintenance.

**Options**

| Option | Description |
| --- | --- |
| `--noninteractive` | Skip the Hypr host questionnaire for this run |
| `--interactive` | Enable the Hypr host questionnaire when no host is selected |
| `--force` | Re-run init even if the machine looks initialised |
| `--host` `<string>` | Hypr host to link before stow |
| `--log` `<path>` | Init log path (default: ~/.local/state/dot/init.log) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot init --noninteractive
dot init --host laptop --noninteractive
dot init --force --noninteractive
```

## `dot install`

Ensure prerequisites, then backup/adopt dotfiles

```text
dot install [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot up`

Aliases: `dot update`

Check everything, pick what to update, then run it. The picker lists the stages with work (dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents, shell), then gh extensions, missing packages and the system update; each also runs on its own, headless, as `dot up <stage>`, along with the clean stage. Phase flags (--pull, --stow, --app) run only those dotfiles phases. Internal --no-self-update, --post-hook-repo, --started-at, --group, --declined and --changed flags carry a run across the self-update restart.

```text
dot up <subcommand> [flags]
```

dot up checks everything it can update or install: the dotfiles and tracked repositories, the skills checkout, global mise tools, Pi, Plannotator and OpenCode plugins, pending pacman and AUR packages, packages from the public and private lists that aren't installed, Omarchy and gh extensions. It saves the result for the bar, lists it, then asks which groups to run, offering only those with work, all ticked. --yes runs every group with work. Without a terminal, it still checks first and stops when nothing is pending; with work, it reruns itself in a Herdr tab in the dotfiles workspace and prints the pane to follow, or fails when Herdr can't open one. Groups run in order:

1. Stages: dotfiles, skills, repos, stow, tools, plugins, first-party, containers, herdr, agents and shell, as `dot up <stage>` runs them. First-party offers the pending updates from the [timmo] repository, installing its unit root-owned first, and System takes the rest. Containers is offered when podman auto-update --dry-run finds a pending update. A stage that wasn't offered still runs when an earlier one changed something it applies: stow and Herdr after a dotfiles pull that brings new links or Herdr pins, tools after a dotfiles pull that brings mise changes, plugins after a tools upgrade, agents after a dotfiles pull or changed skills or plugins, and the shell after any change; stow, tools, plugins and Herdr are checked again first. A stage offered and left unticked never runs.
2. gh extensions: installs missing ones and upgrades the rest.
3. Missing packages: installs packages from the public and private lists.
4. System: installs the Omarchy patch hook, the first-party upgrade unit and the LAN-direct routing unit (which sends traffic for networks the machine is on straight there rather than through Tailscale subnet routes) with its systemd-resolved setting for .local names, and on a btrfs root the monthly light balance timer (which keeps unallocated space free so metadata can grow) root-owned, then hands over to omarchy update -y for pacman, AUR and Omarchy updates, skipping its ready prompt and running its later prompts unattended. When a dotfiles patch no longer applies to the pending Omarchy, it holds the system update back and offers a Herdr agent to fix the patch.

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

### `dot up dotfiles`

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

### `dot up skills`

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

### `dot up repos`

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

### `dot up stow`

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

### `dot up tools`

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

### `dot up plugins`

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

### `dot up first-party`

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

### `dot up containers`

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

### `dot up herdr`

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

### `dot up agents`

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

### `dot up shell`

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

### `dot up gh`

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

### `dot up packages`

Install the packages from the public and private lists that aren't installed, with pacman and yay --noconfirm. Changed lists the packages installed. Never prompts, so it can run in the background.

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

### `dot up system`

Upgrade Station headless: apply its system settings (passwordless sudo, lid, login manager, boot target, lingering and the rest), the first-party and LAN-direct units, then sudo -n pacman -Syu --noconfirm. Without passwordless sudo it fails rather than prompting, and on an Omarchy machine it refuses, since omarchy update runs from dot up's System group. Changed reports the package count, and a kernel upgrade is a reboot warning. The interactive dot up's System group lists the pending packages before its picker, then runs pacman -Syu --noconfirm through sudo, which can still ask for a password. Never prompts, so it can run in the background.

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

### `dot up clean`

Free space without sudo: mise prune --yes, then remove files unchanged for 30 days from ~/.cache and the folders listed in the optional ~/.config/dot/clean.yml (folders: [{ path, olderThan }], such as logs older than 14 days), leaving the folders themselves. Changed reports the space freed, and any disk over 95% full is a warning. Never prompts, so it can run in the background.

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

## `dot run`

Run a command with a deadline and process-group cleanup

```text
dot run [flags] <command> [<args...>]
```

Pass the executable and its arguments after --. Standard input, output and errors are inherited. Completion, timeout and SIGINT/SIGTERM/SIGHUP all release the owned process group, first with SIGTERM and then SIGKILL after the cleanup grace period. Use foreground commands: processes that deliberately leave the group or send work to an existing server are outside this ownership. For isolated OpenCode jobs, pass run --standalone.

**Options**

| Option | Description |
| --- | --- |
| `--timeout` `<string>` | Execution deadline, for example '5 minutes' or '30 seconds' |
| `--kill-after` `<string>` | Cleanup grace period before SIGKILL (default: 5 seconds) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<command>` | Executable to run after -- |
| `<args>` | Arguments passed unchanged to the command |

**Exit codes**

```text
Child exit code on completion
124  Execution deadline exceeded
125  Process execution failed
128 + signal number on interruption
```

**Examples**

```bash
dot run --timeout '5 minutes' -- opencode2 run --standalone 'Process this capture'
```

## `dot http`

Local HTTP helpers

```text
dot http <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot http forward`

Forward HTTP and websockets to another server without proxy headers

```text
dot http forward [flags]
```

Listens on 127.0.0.1 and forwards HTTP requests and websockets to the target origin, dropping Host and X-Forwarded-* headers so a server that doesn't trust this machine as a proxy accepts them. Use it behind a local HTTPS proxy, such as a pitchfork daemon, to reach a plain HTTP server from an HTTPS page. With --cors-origin and --cors-suffix, requests from an HTTPS origin under the suffix reach the target as coming from --cors-origin, and the allowed origin in the response is set back to theirs, for targets whose CORS list only matches exact origins.

**Options**

| Option | Description |
| --- | --- |
| `--port` `<integer>` | Local port to listen on, bound to 127.0.0.1 |
| `--target` `<string>` | Origin to forward to, such as http://host:8123 |
| `--cors-origin` `<string>` | Origin the target allows, presented upstream for origins under --cors-suffix |
| `--cors-suffix` `<string>` | Hostname suffix of HTTPS origins to present as --cors-origin |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot http forward --port 8126 --target http://homeassistant.local:8123
dot http forward --port 8126 --target http://homeassistant.local:8123 --cors-origin https://serve.ha-frontend.localhost --cors-suffix .ha-frontend.localhost
```

## `dot status`

Run work under a pinned terminal status header

```text
dot status <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot status run`

Run a command or pitchfork daemon under a pinned status header

```text
dot status run [flags] [<command...>]
```

Pins a header to the top of the terminal with the state (Setting up, Starting, Running, Done, Stopped or Failed), the URL and the elapsed time, and keeps the terminal title in step with a spinner while work is in progress. --setup runs in an interactive zsh first. With --pitchfork, an already running daemon prompts before restarting (--attach follows it instead), its logs are followed once it is ready, and Ctrl+C stops it. --background returns once the daemon is ready. Without a TTY, state changes print as lines.

**Options**

| Option | Description |
| --- | --- |
| `--title` `<string>` | Name shown in the header and terminal title |
| `--url` `<string>` | URL pinned in the header |
| `--via` `<string>` | What serves the URL when it is not this command, shown beside it |
| `--setup` `<string>` | zsh command run first, under the Setting up state |
| `--pitchfork` `<string>` | Pitchfork daemon to start and follow instead of a command |
| `--conflicts` `<string>` | Pitchfork daemon that cannot run alongside --pitchfork or the command; asks to stop it first. Repeat for more |
| `--attach` | Follow an already running --pitchfork daemon instead of asking to restart it |
| `--background` | Return once the pitchfork daemon is ready, leaving it running |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<command>` | Command and arguments to run after -- |

**Examples**

```bash
dot status run --title 'Lint' -- pnpm lint
dot status run --title 'Core' --url https://dev.example.localhost --setup 'script/bootstrap' --pitchfork core/dev
```

## `dot updates`

Check everything dot up updates, for the status bar and OpenCode

```text
dot updates <subcommand> [flags]
```

Refresh checks the dotfiles and dot-managed repositories, the managed skills checkout against timmo001/skills main, outdated and missing mise tools, every pending pacman and AUR update, packages from the public and private lists that aren't installed, Omarchy, and missing gh extensions and their upgrades. When dot daemon is running it keeps the status, refreshes it 15 minutes after the last full check, and answers status and refresh; watch needs it and exits 1 when it can't reach it or the daemon stops. Without the daemon, status reads the cache immediately and starts a background refresh once it is 15 minutes old, and refresh writes the cache atomically under a shared lock. Either way the cache is kept up to date. The bar's updates widget and the OpenCode skill-updates plugin read the daemon's status files ($XDG_RUNTIME_DIR/dot/status/updates-bar.json and updates.json) and run status or status --json while they are missing. status --json and watch --json print the status, its groups and the bar and footer output. Scheduled refreshes respect AUR HTTP-error backoff; manual refreshes retry immediately. Use --cache-dir and --timeout to override defaults; a custom --cache-dir always refreshes without the daemon.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates status
dot updates refresh
dot updates watch
```

### `dot updates status`

Print cached status-bar JSON and refresh stale data in the background

```text
dot updates status [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print cached dotfiles, skills and package sections, and the bar and footer output, as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates status
dot updates status --json
```

### `dot updates refresh`

Refresh the update status and notify the shell

```text
dot updates refresh [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--cache-dir` `<path>` | Status cache directory (default: XDG status-bar cache) |
| `--timeout` `<integer>` | Maximum seconds for each external check |
| `--scheduled` | Respect the AUR request backoff |
| `--quick` | Skip the package and Omarchy checks, keeping their cached status |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates refresh
dot updates refresh --quick
```

### `dot updates watch`

Print status-bar JSON from the dot daemon, then again after each change

```text
dot updates watch [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the status, its groups, and the bar and footer output, as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot updates watch
dot updates watch --json
```

## `dot daemon`

Serve status checks to the bar, OpenCode and the CLI over a Unix socket

```text
dot daemon [flags]
```

Run the dot daemon in the foreground, as dot-daemon.service does; dot stow enables that unit, and rebuilding dot through dot up restarts it (after mise run dot:build, restart it with systemctl --user restart dot-daemon.service). It listens on $XDG_RUNTIME_DIR/dot/daemon.sock, mode 0600, and serves over effect/rpc with NDJSON framing: the update status (dot updates status, refresh and watch, and the status dot up saves go through it when it answers), the registered services (dot services status and watch) and the Git panel (dot git watch and refresh). It loads the update status from the cache on start, refreshes it 15 minutes after the last full check and writes the cache after each change; it checks the services and reads the Git panel every minute. It also mirrors each status to $XDG_RUNTIME_DIR/dot/status/ (updates.json, updates-bar.json, services.json and git.json) for the bar and the OpenCode footer to watch; the directory only exists while the daemon runs. SIGINT, SIGTERM and SIGHUP stop it cleanly and remove the socket and the status files.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot daemon
```

## `dot services`

Monitor registered systemd user services and timers

```text
dot services <subcommand> [flags]
```

Each job registers itself with a YAML descriptor in ~/.config/dot/services.d/, shipped by the stow package that owns the unit. A descriptor's id, the stable key System Bridge and Home Assistant use, defaults to its file name. Instead of a unit, a descriptor can name a check ({ run, every, timeout, environmentFile }, default every 5 minutes with a 30 second timeout): a command, given as arguments rather than a shell string, that prints a status as JSON, with environmentFile's KEY=value lines added to its environment. dot runs it whenever its last result, cached in ~/.local/state/dot/services/checks/, is older than every; a non-zero exit, a timeout or output that isn't a status is a failed run summarised by stderr, and the dot daemon notifies when a check turns failed. A timer can add busy: true, so it counts as busy while the job it starts runs. actions lists the commands dot services act may run for the item, each with id, label, run (arguments) and an optional confirm question for clients. Status files and check output can add busy, progress (0 to 1), stats ({ id, label, value, unit, kind }), notes, lists ({ id, label, items: [{ label, value }] }) and actions ({ id, disabled }), which can only disable an action the item lists. A timer's status file is read from its latest run, and its busy only counts while that run is active. dot services status --json adds the busy items at the top, and dot services export prints the lot for System Bridge. A descriptor names the unit and its monitoring policy: label, history, failAfter (consecutive failures before a job counts as failed), staleAfter (a duration such as "1 hour", counted from the latest of the last completed run, the last boot or resume, and one interval before the first calendar run due after those, so sleep, power off and gaps in the schedule are not missed runs), restartLimit ({ count, within }) for long-running services, counting only restarts that follow a failed run, notify, logs ({ dir, file }) for jobs that keep their own run logs, and repository (a GitHub owner/repo slug from dot-git.yml) naming the repository that logs and agents open in. A long-running service can add status ({ file }) pointing at a JSON file it writes with health ("ok", "warning", "degraded" or "failed"), summary and updated (epoch milliseconds); while systemd sees the service as healthy, a report from its current run replaces the health and summary. Without repository, the repository containing the unit's executable is used, falling back to the public dotfiles. Optional exitStatuses maps non-zero exit codes to "warning" or "skipped", for example { "2": "warning", "3": "skipped" }. Warnings break the failure streak and count as completed work for staleness; skipped invocations also break the failure streak, but don't count as completed work. dot services dismiss <unit> clears a failure streak by hand. These are monitor classifications; systemd still records non-zero exits. Run history comes from the user journal. A job can summarise each run by printing a line containing "[RESULT] " followed by a short outcome; the last such line per invocation becomes that run's summary in status, run logs, notifications and System Bridge. Units with OnFailure=dot-service-failed@%n.service call dot services notify, which raises a desktop notification once failAfter is reached and has the dot daemon check again. Timer services with ExecCondition=dot services schedule check run only at their calendar times, or within --grace of one, not as later catch-up runs after boot or resume; those runs show as skipped. dot services start always runs them.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services status
dot services logs dot-doctor.timer
```

### `dot services status`

Show the health of registered user services

```text
dot services status [flags]
```

When dot daemon is running it checks the services, so watchers such as dot services watch see the result too; otherwise the check runs here.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the full snapshot as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services status
dot services status --json
```

### `dot services export`

Print the services as System Bridge's provider document

```text
dot services export [flags]
```

Prints JSON in System Bridge's services provider schema, version 1: updated (epoch milliseconds), busy (the items whose work is under way, each with item, label and since), items (each with id, label, kind, health, summary, busy, lastRun, lastSuccess, nextRun, progress, stats, notes, lists and actions, each action with id, label, confirm and disabled) and errors (each descriptor that didn't decode, with source and message). Health keeps dot's nine values. Run history, restart counts and log paths stay in dot services status --json. Reads the dot daemon's snapshot when it runs, otherwise checks here.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services export
```

### `dot services act`

Run one of an item's actions, as System Bridge does

```text
dot services act [flags] <item> <action>
```

Refuses an action the item doesn't list or that is disabled. Built in: start (run a timer's job now, restart a service, or run a check now), stop and dismiss for units, logs (print the recent runs' output) and, on a desktop with Omarchy, investigate (open the first installed Herdr agent briefed on the item). Any other action runs the command its descriptor lists, with its output passed through and its exit code returned.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<item>` | The item's id, or its timer or service unit |
| `<action>` | start, stop, dismiss, logs, investigate, or one of the item's own actions |

**Examples**

```bash
dot services act kopia-offsite-r2 start
dot services act kopia-verify verify
```

### `dot services busy`

Print the items whose work is under way, exiting 1 while any is

```text
dot services busy [flags]
```

A timer is busy while the job it starts runs, when its descriptor says busy: true or its status file says busy. A long-running service or a check is busy while its status says so. Scripts on the machine can wait for it to exit 0 before shutting down.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the busy items as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services busy
dot services busy --json
```

### `dot services probe`

Commands for services.d checks that print a check status

```text
dot services probe <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot services probe syncthing`

Print Syncthing's folders and errors as a check status

```text
dot services probe syncthing [flags]
```

Reads the folders, each folder's state and Syncthing's errors through its REST API, with the address and API key from syncthing cli. Failed when Syncthing doesn't answer, degraded when a folder has errors, a warning with Syncthing errors, otherwise ok.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services probe syncthing
```

#### `dot services probe kopia`

Print a Kopia repository's snapshots and size as a check status

```text
dot services probe kopia [flags]
```

Lists every source's newest snapshot with kopia snapshot list --all, and the repository's size with kopia blob stats, which for an off-site repository is what it uses there. A warning when a source's newest snapshot is older than --max-age, failed when the repository can't be read. A repository server's clients can't list blobs, so they get no size.

**Options**

| Option | Description |
| --- | --- |
| `--config` `<string>` | Kopia config file of the repository (default: Kopia's own) |
| `--max-age` `<string>` | Age of a source's newest snapshot that counts as a warning (default: 2 days) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services probe kopia
dot services probe kopia --config ~/.config/kopia/r2.config
```

#### `dot services probe http`

Print a URL's status code, response time and certificate as a check status

```text
dot services probe http [flags] <url>
```

Sends a HEAD request, or a GET when HEAD isn't allowed, without following redirects, so a site behind a sign-in can expect its redirect. For HTTPS it also reads the certificate's expiry from the TLS handshake. --host sends another Host header, to check a local upstream behind a sign-in answers on the name its proxy forwards. Failed when the URL can't be reached, answers with a status that isn't an --expect, or its certificate has expired; a warning when it's slower than --slow or the certificate expires within --cert-warn.

**Options**

| Option | Description |
| --- | --- |
| `--expect` `<integer>` | Status code that counts as healthy; repeat for several (default: 200) |
| `--slow` `<string>` | Response time that counts as a warning (default: 2 seconds) |
| `--cert-warn` `<string>` | Time left on the certificate that counts as a warning (default: 14 days) |
| `--timeout` `<string>` | How long the request and the TLS handshake may each take (default: 10 seconds) |
| `--host` `<string>` | Host header to send instead of the URL's, such as the name a reverse proxy forwards |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<url>` | URL to check |

**Examples**

```bash
dot services probe http https://photos.timmo.dev/api/server/ping
dot services probe http --expect 302 https://bridge.timmo.dev
dot services probe http --host plannotator.timmo.dev http://127.0.0.1:43007/
```

### `dot services watch`

Print the services snapshot from the dot daemon as JSON, then again after each change

```text
dot services watch [flags]
```

The daemon checks the registered services every minute and whenever dot services status, dot services notify, a tunnel or the fan controller asks it to. Each line is the snapshot dot services status --json prints, which the daemon also keeps in $XDG_RUNTIME_DIR/dot/status/services.json. Exits 1 when the daemon can't be reached or stops.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services watch
```

### `dot services start`

Run a registered job now, or restart a long-running service

```text
dot services start [flags] <unit>
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<unit>` | Registered timer or service unit |

**Examples**

```bash
dot services start dot-doctor.timer
```

### `dot services stop`

Stop a registered job's running service, leaving its timer scheduled

```text
dot services stop [flags] <unit>
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<unit>` | Registered timer or service unit |

**Examples**

```bash
dot services stop ha-bridge.service
```

### `dot services dismiss`

Clear a registered job's failures by hand, until it fails again

```text
dot services dismiss [flags] <unit>
```

Runs that ended before now stop counting towards the job's failure streak, and systemd's failed state for its service is reset, so System Bridge shows it as healthy until the next run fails. A skipped run also clears an earlier failure by itself.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<unit>` | Registered timer or service unit |

**Examples**

```bash
dot services dismiss hass-removal-report.timer
```

### `dot services logs`

Open a registered job's logs in a Herdr tab for the repository that owns it

```text
dot services logs [flags] <unit>
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<unit>` | Registered timer or service unit |

**Examples**

```bash
dot services logs ha-bridge.service
```

### `dot services run`

Inspect a registered job's recent runs

```text
dot services run <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot services run logs`

Print the journal output of a registered job's most recent runs, newest first, with its latest run log

```text
dot services run logs [flags] <unit>
```

**Options**

| Option | Description |
| --- | --- |
| `--count` `<integer>` | Number of recent runs to include |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<unit>` | Registered timer or service unit |

**Examples**

```bash
dot services run logs dot-doctor.timer
dot services run logs dot-doctor.timer --count 5 | wl-copy
```

### `dot services investigate`

Open an agent in a registered job's repository, briefed with its recent runs, logs, file locations and commands to investigate them

```text
dot services investigate [flags] <unit>
```

**Options**

| Option | Description |
| --- | --- |
| `--agent` `<string>` | Installed launcher from dot herdr agents, such as opencode2; required unless --print |
| `--modifiers` `<integer>` | Qt keyboard modifier bitmask, as for dot herdr repo open |
| `--print` | Print the investigation brief instead of opening the agent |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<unit>` | Registered timer or service unit |

**Examples**

```bash
dot services investigate dot-doctor.timer --agent opencode2
```

### `dot services notify`

Notify when a registered job has failed (used by OnFailure=)

```text
dot services notify [flags] <unit>
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<unit>` | Registered timer or service unit |

**Examples**

```bash
dot services notify dot-doctor.service
```

### `dot services schedule`

Timer schedule checks for registered jobs

```text
dot services schedule <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot services schedule check`

Skip a timer's catch-up run after boot or resume (used by ExecCondition=)

```text
dot services schedule check [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--grace` `<string>` | How long after a calendar time a catch-up run still goes ahead (default: 5 minutes) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot services schedule check
dot services schedule check --grace '4 hours'
```

## `dot backup`

Back up with Kopia and test restores

```text
dot backup <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot backup snapshot`

Snapshot folders with Kopia, reporting progress to a status file

```text
dot backup snapshot [flags] <source...>
```

Runs kopia snapshot create for each source in turn, against the repository KOPIA_CONFIG_PATH (or Kopia's default config) is connected to. With --wait it first waits for kopia repository status to answer, and exits 75 when it doesn't, so a unit can count that as skipped. With --status-file it reports busy, which source is running and how far it has got, then each source's size and file count, in the status file shape dot services reads. With --fingerprints it records a fingerprint of each source that backs up, taken just before its snapshot, for dot backup changed. Exits 1 when any source fails.

**Options**

| Option | Description |
| --- | --- |
| `--wait` `<string>` | Wait this long for the repository to answer, then exit 75 |
| `--status-file` `<string>` | Status file to report progress and the result in, for dot services |
| `--fingerprints` `<string>` | File holding each source's fingerprint at its last snapshot |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<source>` | Folders to snapshot, in order |

**Examples**

```bash
dot backup snapshot ~/Pictures ~/Videos
dot backup snapshot --wait '15 minutes' --status-file ~/.local/state/kopia/kopia-snapshot.json ~/.ssh
```

### `dot backup changed`

Check whether folders changed since their last snapshot, without the repository

```text
dot backup changed [flags] <source...>
```

Hashes the path, type, size and modification time of everything under each source and compares it with the fingerprint dot backup snapshot --fingerprints recorded for it. Exits 0 when any source changed, has no fingerprint yet or can't be read, and 75 when none changed. With --status-file a skip says nothing changed, keeping the last backup's size and file counts.

**Options**

| Option | Description |
| --- | --- |
| `--fingerprints` `<string>` | File holding each source's fingerprint at its last snapshot |
| `--status-file` `<string>` | Status file to report progress and the result in, for dot services |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<source>` | Folders the snapshot backs up |

**Examples**

```bash
dot backup changed --fingerprints ~/.local/state/kopia/kopia-snapshot.fingerprints.json ~/Pictures ~/Videos
```

### `dot backup verify`

Read back a share of the repository's files with Kopia

```text
dot backup verify [flags] <percent>
```

Runs kopia snapshot verify --verify-files-percent with the share given, and exits with Kopia's exit code.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<percent>` | Share of the files to read back |

**Examples**

```bash
dot backup verify 10
```

### `dot backup test-restore`

Restore random files from each source's newest snapshot and check them

```text
dot backup test-restore [flags]
```

For each source's newest snapshot, picks --files files at random, no bigger than --max-size, by walking down its directories with kopia show, and restores each with kopia snapshot restore into a scratch directory that is removed afterwards. Each restored file must have the size the snapshot lists. When the original is on this machine with the snapshot's size and modification time, its bytes must match too; otherwise the size is all there is to check. Exits 1 when any file fails.

**Options**

| Option | Description |
| --- | --- |
| `--files` `<integer>` | Files to restore from each source |
| `--max-size` `<integer>` | Largest file to pick, in megabytes |
| `--status-file` `<string>` | Status file to report progress and the result in, for dot services |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot backup test-restore
dot backup test-restore --files 5 --status-file ~/.local/state/kopia/kopia-restore-test.json
```

## `dot fans`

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

### `dot fans run`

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

## `dot hdr`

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

### `dot hdr on`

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

### `dot hdr off`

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

## `dot macropad`

Program and draw the 12-key, 4-knob macro pad

```text
dot macropad <subcommand> [flags]
```

macropad/layout.yaml in the public dotfiles lists what each key (in reading order) and knob (small left, small right, medium, big; each turned left, pressed and turned right) sends, as a wonkey command (key, media or mouse) and its value, and what it does. Apply runs wonkey once per action, so the pad needs its USB cable and udev-rules/60-ch57x-macropad.rules; wonkey is the patched copy vendored in macropad/vendor/wonkey, built by mise run macropad:build. Render draws the pad with those labels for the README, then converts it to PNG with rsvg-convert. Hyprland binds the keys' F13-F24, the middle knob's Ctrl+F16-F18 and the big knob's Ctrl+F13-F15.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot macropad read
dot macropad apply
dot macropad render
```

### `dot macropad read`

Show what the macro pad holds now

```text
dot macropad read [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot macropad read
```

### `dot macropad apply`

Program the macro pad from macropad/layout.yaml

```text
dot macropad apply [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot macropad apply
```

### `dot macropad render`

Draw macropad/layout.svg and layout.png from layout.yaml

```text
dot macropad render [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot macropad render
```

## `dot game`

Pause heavy background services and turn on HDR while gaming

```text
dot game <subcommand> [flags]
```

Gaming mode stops the user units listed in ~/.config/dot/gaming.yml that are running, waiting up to 15 seconds for them to exit, and turns HDR on unless it already is or --sdr is given. It stays on while anything holds it: each dot game run or dot game launch process, or dot game on until dot game off. When the last holder exits it starts the stopped units again and turns HDR off if it turned it on. Holders that died are dropped on the next call, so a killed wrapper can't keep services stopped. State lives in $XDG_RUNTIME_DIR/dot-game.json.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot game launch steam://rungameid/1086940
dot game on
dot game off
```

### `dot game on`

Turn gaming mode on until dot game off

```text
dot game on [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--sdr` | Leave HDR alone, for games that look wrong in it |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot game on
dot game on --sdr
```

### `dot game off`

Turn gaming mode off now and put everything back

```text
dot game off [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot game off
```

### `dot game run`

Run a game's command in gaming mode

```text
dot game run [flags] <command> [<args...>]
```

Gaming mode stays on until the command exits, then everything it changed is put back. dot game run exits with the game's exit code; SIGINT, SIGTERM and SIGHUP are passed on to the game's process group. game-run wraps it for launchers: Heroic's wrapper (dot game sync sets it) and Steam's launch options (game-run %command%).

**Options**

| Option | Description |
| --- | --- |
| `--sdr` | Leave HDR alone, for games that look wrong in it |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<command>` | The game's executable, after -- |
| `<args>` | Arguments passed unchanged to the game |

**Examples**

```bash
dot game run -- %command%
game-run %command%
```

### `dot game launch`

Launch a game by its store URL in gaming mode

```text
dot game launch [flags] <url>
```

Steam games are opened through Steam, and gaming mode is held until Steam's reaper process for the app exits; a game that hasn't started within 10 minutes ends it. Heroic games are only opened, since game-run holds gaming mode for them. Lutris games run through lutris with LUTRIS_SKIP_INIT=1 and hold gaming mode until it exits. An app:<desktop id> URL opens a desktop file marked X-Dot-Game-App=true, such as Moonlight's, through uwsm-app and gtk-launch, outside gaming mode. Game desktop files and the Games panel launch through this.

**Options**

| Option | Description |
| --- | --- |
| `--sdr` | Leave HDR alone, for games that look wrong in it |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<url>` | A steam://rungameid/, heroic://launch? or lutris:rungameid/ URL, or app:<desktop id> for a marked app |

**Examples**

```bash
dot game launch steam://rungameid/1086940
dot game launch "heroic://launch?appName=1495134320&runner=gog"
```

### `dot game list`

List game shortcuts, marked apps and whether gaming mode is on

```text
dot game list [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print JSON for the Games panel |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot game list
dot game list --json
```

### `dot game sync`

Make every game shortcut and Heroic game launch in gaming mode

```text
dot game sync [flags]
```

Rewrites the Steam, Heroic and Lutris game desktop files in ~/.local/share/applications to run dot game launch, keeping the store URL in X-Dot-Game-Url. Sets Heroic's default and per-game wrapper to game-run, and clears hdr-on and hdr-off launch scripts that it replaces. Desktop files marked X-Dot-Game-App=true are left as they are. Only changed files are written. dot-game-sync.path runs it whenever those directories change.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot game sync
```

## `dot station`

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

### `dot station desktop`

Use Station's TV as an extra desktop for this machine

```text
dot station desktop <subcommand> [flags]
```

On adds a headless Hyprland output named STATION, whose mode comes from hypr/monitors.lua, makes sure Sunshine is running and can capture the desktop, restarting it when it started before Hyprland at login, and waits for it (it streams the output through output_name = STATION in ~/.config/sunshine/sunshine.conf), then runs dot screen moonlight on Station over SSH, to the destination in the private ~/.config/dot/station-screen.yml (ssh: user@host), at the output's size and refresh rate, with sound on both machines. That shows Moonlight full screen in gamescope instead of Station's desktop or gaming mode, which also takes the TV out of HDR, since the stream is SDR. It also starts a watcher that removes the output when Moonlight closes there, such as when another dot screen command takes the TV, or when Station has been unreachable for a minute. Off runs dot screen last on Station while Moonlight is on its TV, which closes it so the TV goes back to what it showed before, stops the watcher and removes the output, so its workspaces move back; the watcher removes it too. Each shows a notification, as does On when it can't reach Station. SSH calls share one connection, kept for 60 seconds after the last.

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

#### `dot station desktop on`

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

#### `dot station desktop off`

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

#### `dot station desktop toggle`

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

#### `dot station desktop status`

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

#### `dot station desktop watch`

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

### `dot station screen`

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

#### `dot station screen game`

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

#### `dot station screen desktop`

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

#### `dot station screen off`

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

#### `dot station screen moonlight`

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

#### `dot station screen last`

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

#### `dot station screen status`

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

#### `dot station screen keyboard`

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

## `dot screen`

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

### `dot screen game`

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

### `dot screen desktop`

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

### `dot screen off`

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

### `dot screen moonlight`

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
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<host>` | Sunshine host to stream from |

**Examples**

```bash
dot screen moonlight laptop.local --width 2560 --height 1440
```

### `dot screen moonlight-session`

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

### `dot screen last`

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

### `dot screen setup`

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

### `dot screen keyboard`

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

### `dot screen steam-beta`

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

#### `dot screen steam-beta game`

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

#### `dot screen steam-beta desktop`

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

### `dot screen status`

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

## `dot tunnel`

Run shared Cloudflare tunnels on one machine at a time

```text
dot tunnel <subcommand> [flags]
```

Runs cloudflared with the token in ~/.config/dot/tunnels/<name>.token, checking every 15 seconds which connectors the tunnel has, through the Cloudflare API with the token in ~/.config/dot/tunnels/cloudflare-api-token (Account > Cloudflare Tunnel > Read). The connector whose live connections opened first keeps the tunnel. A machine that finds another connector stops its own cloudflared and waits until none is left, so a laptop that wakes from sleep after another machine took over gives the tunnel back. Health is written to $XDG_STATE_HOME/dot/tunnels/<name>/status.json for the status field of a dot services descriptor: ok while serving, warning while another machine holds the tunnel or the API can't be checked. Without an answer from the API it never starts cloudflared, and keeps a running one going.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot tunnel run timmo
```

### `dot tunnel run`

Run a Cloudflare tunnel on one machine at a time (used by dot-tunnel@<name>.service)

```text
dot tunnel run [flags] <name>
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<name>` | Tunnel name, matching ~/.config/dot/tunnels/<name>.token |

**Examples**

```bash
dot tunnel run timmo
```

## `dot stow`

Re-stow public/private dotfiles

```text
dot stow [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--public` | Stow public dotfiles only |
| `--private` | Stow private dotfiles only |
| `--help` `-h` | Show help information |

## `dot omarchy`

Manage Omarchy plugins and the shell layout

```text
dot omarchy <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot omarchy plugin`

Manage Omarchy plugin submodules. The manage-omarchy-plugin compatibility wrapper may pass trailing 0/1 confirmation and commit-offer values to update and remove.

```text
dot omarchy plugin <subcommand> [flags]
```

Import, update, or remove Omarchy plugins managed as dotfiles submodules. The Omarchy plugin lifecycle hook calls this command through the manage-omarchy-plugin compatibility wrapper.

For a repository that keeps its plugin in a subfolder, pass add --path with that folder. The submodule holds the whole repository, and the registry's path entry tells stow and update which folder to validate and deploy.

The shared panel components come from Groundwork's sync (mise run sync in the groundwork repository), which copies them into omarchy/.config/omarchy/components and each standalone plugin.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Exit codes**

```text
0   Managed operation completed or was skipped
1   Managed operation failed
20  Plugin is unmanaged; continue with Omarchy's normal operation
```

**Examples**

```bash
dot omarchy plugin update timmo.clock --yes
dot omarchy plugin remove timmo.clock
```

#### `dot omarchy plugin add`

Import a validated plugin checkout

```text
dot omarchy plugin add [flags] <id> <url> <checkout>
```

**Options**

| Option | Description |
| --- | --- |
| `--path` `<string>` | Plugin directory inside the checkout, for repositories that keep the plugin in a subfolder |
| `--section` `<choice>` | (choices: left, center, right) |
| `--before` `<string>` | Place before this plugin |
| `--after` `<string>` | Place after this plugin |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<id>` | Plugin ID |
| `<url>` | Plugin Git remote |
| `<checkout>` | Validated live plugin checkout |

#### `dot omarchy plugin update`

Update one or all managed plugins

```text
dot omarchy plugin update [flags] [<id>] [<confirm>]
```

**Options**

| Option | Description |
| --- | --- |
| `--yes` | Update without confirmation |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<id>` | Managed plugin ID |
| `<confirm>` | Compatibility confirmation value |

#### `dot omarchy plugin remove`

Remove a managed plugin

```text
dot omarchy plugin remove [flags] <id> [<confirm>] [<save>]
```

**Options**

| Option | Description |
| --- | --- |
| `--yes` | Remove without confirmation |
| `--no-commit-offer` | Do not offer the optional git commit handoff |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<id>` | Managed plugin ID |
| `<confirm>` | Compatibility confirmation value |
| `<save>` | Compatibility commit-offer value |

### `dot omarchy shell`

Manage the Omarchy shell

```text
dot omarchy shell <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot omarchy shell config`

Regenerate the Omarchy shell layout

```text
dot omarchy shell config [flags]
```

Regenerate ~/.config/omarchy/shell.json from Omarchy's shipped default and the host-specific dotfiles layout without running the full stow flow.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot omarchy shell config
```

## `dot session`

Inspect and move agent sessions

```text
dot session <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot session status`

Query an OpenCode 2 session's model, variant and context pressure

```text
dot session status [flags] [<session-id>]
```

Read-only OpenCode 2 session inspection through the configured launcher. Without a session ID it reads the current session: $OPENCODE_SESSION_ID, which OpenCode sets for its shell and Code Mode tools, else the OpenCode session Herdr reports for this pane. It never guesses from the focused pane or working directory. Reports the selected model and variant, supported variants, model limits, latest completed assistant token measurement, its age, the latest completed compaction, and separately labelled cumulative usage and cost. Context tokens include non-cached input, cache reads and writes, output and reasoning, matching OpenCode's display. Input usage includes non-cached and cached input. Pressure uses whichever percentage is higher: context-window usage or input-limit usage. Current usage is unknown after compaction without a new measurement, after a model/variant switch, or with a staged revert. Later tool results and messages are not counted. Looks back through at most 20 messages per type and marks incomplete lookups. --warn-at defaults to 70 percent: a workflow heuristic, not a proven cognitive degradation threshold. The command does not change models, compact or open sessions.

**Options**

| Option | Description |
| --- | --- |
| `--warn-at` `<number>` | Context or input percentage reported as high pressure (default: 70) |
| `--json` | Print model, limits, context measurement and cumulative usage as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<session-id>` | OpenCode 2 session ID; without it, the current session ($OPENCODE_SESSION_ID, or the one Herdr reports for this pane) |

**Examples**

```bash
dot session status
dot session status ses_example --json
dot session status ses_example --warn-at 80
```

### `dot session watch`

Show an OpenCode 2 session live and read-only

```text
dot session watch [flags] <session-id>
```

Follows a session through the OpenCode service and prints its prompt, thinking, one line per tool call and each reply as rendered markdown, in the style of OpenCode's log view. It never sends input, so it is safe in a side pane. Once the session is idle it prints how to reopen it with opencode2 --session, then exits on any key or after --close-after minutes; if the session starts working again meanwhile, it carries on showing it. The subagent viewer plugin opens it in a narrow Herdr pane for each subagent.

**Options**

| Option | Description |
| --- | --- |
| `--close-after` `<number>` | Minutes to wait for a key once the session is idle before exiting (default: 5) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<session-id>` | OpenCode 2 session ID to show |

**Examples**

```bash
dot session watch ses_example
dot session watch ses_example --close-after 1
```

### `dot session send`

Queue a session on the HA box to pick up on another machine

```text
dot session send [flags] [<session-id>]
```

Exports the session and its subagent sessions with opencode2 session export, adds a patch of uncommitted changes (untracked files included) and uploads them over SSH to the queue folder set in ~/.config/dot/session-queue.yml. Attachments are kept relative to the session's directory, then the home directory, so take restores them to the same place on the other machine without overwriting anything. The original session is left as it is.

**Options**

| Option | Description |
| --- | --- |
| `--attach` `-a` `<path>` | Send this file or folder too, such as screenshots or a scratch folder; repeatable |
| `--json` | Print the queued entry's metadata as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<session-id>` | OpenCode 2 session ID; without it, an agent sends its current session ($OPENCODE_SESSION_ID, or its own Herdr pane's) and a person picks an OpenCode pane from Herdr |

**Examples**

```bash
dot session send
dot session send ses_example --json
dot session send -a /tmp/opencode/my-task -a screenshot.png
```

### `dot session queue`

List sessions waiting in the queue

```text
dot session queue [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print pending entries as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot session queue
dot session queue --json
```

### `dot session take`

Pick up a queued session on this machine

```text
dot session take [flags] [<entry-id>]
```

Claims the entry so no other machine can take it, imports the sessions into this machine's checkout of the same repository, offers to apply the patch when HEAD matches and the tree is clean, then opens the session in its Herdr workspace with a draft prompt pasted in but not sent.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the outcome as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<entry-id>` | Entry ID from dot session queue; without it, pick one |

**Examples**

```bash
dot session take
```

### `dot session remove`

Take sessions out of the queue without picking them up

```text
dot session remove [flags] [<entry-id...>]
```

Moves pending entries to removed/ in the queue folder, so no machine can take them but they can still be recovered by hand. The original sessions are left as they are.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the removed entry IDs as JSON |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<entry-id>` | Entry IDs from dot session queue; without them, pick one |

**Examples**

```bash
dot session remove
dot session remove 20261029T165219-laptop-ses_example
```

### `dot session current`

Print the current OpenCode 2 session's ID

```text
dot session current [flags]
```

Reads $OPENCODE_SESSION_ID, which OpenCode sets for its shell and Code Mode tools, else the OpenCode session Herdr reports for this pane. Fails when neither names a session.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print the session's ID, title and directory as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot session current
dot session current --json
```

## `dot snapshot`

Save a CPU and memory snapshot with process rankings

```text
dot snapshot [flags]
```

Print a Markdown CPU and memory summary with a usage-filtered process tree. --sort mem defaults to an 80 MiB measured subtree PSS cutoff; --sort cpu defaults to 1% of one core. Adjust these with --min-memory-mib and --min-cpu. Each tree row shows aligned memory and CPU totals beside the process name. Totals include hidden children, so small workers can qualify together; parent and child totals overlap. Expand the largest remaining qualifying branch until --limit visible processes are reached (default: 40, including ancestors). Zero-usage branches are omitted. The saved report adds CPU, memory and process-name rankings with the same cutoffs and per-table limit, plus pressure measurements. Interactive human runs open it in $EDITOR (vi if unset). The internal dot agent detect check automatically selects JSON. JSON retains all sampled processes and the complete processTree, and reportSelection identifies visible PIDs, cutoffs, the limit and omitted count. Missing measurements are null; unavailable parents are marked. CPU is sampled over approximately one second; 100% per process means one logical CPU. PSS divides shared pages between processes. Reports are saved in the system temporary directory ($TMPDIR, normally /tmp), named dot-snapshot-<timestamp>.md or .json. Existing output files are never overwritten.

**Options**

| Option | Description |
| --- | --- |
| `--sort` `<choice>` | Sort the process tree and JSON process list by CPU or memory (choices: cpu, mem) |
| `--limit` `<integer>` | Maximum visible tree processes, including parents, and entries per ranking table |
| `--min-memory-mib` `<number>` | Minimum measured subtree PSS in MiB for memory sorting (default: 80) |
| `--min-cpu` `<number>` | Minimum measured subtree CPU percentage for CPU sorting (default: 1; 100% = one core) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot snapshot
dot snapshot --sort cpu
dot snapshot --limit 40
dot snapshot --min-memory-mib 50
```

## `dot work-time`

Print whether it's work time now, as JSON

```text
dot work-time [flags]
```

Print {"work": true} during work hours from the private work schedule, unless calendar leave is active, otherwise {"work": false}. A missing schedule counts as outside work time. Notes go to stderr, so stdout is always the JSON line.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot work-time
```

## `dot firewall`

Reconcile managed ufw firewall rules

```text
dot firewall [flags]
```

Ensure the managed ufw allow rules are present with their exact source, destination, interface/direction, and purpose comment. Missing rules are added, stale-comment rules are deleted and re-added, then ufw is reloaded once. A source-restricted rule does not satisfy a managed any-source rule.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot firewall
```

## `dot doctor`

Run parallel health checks for dependencies, repositories, stow integrity, services, packages, browser configuration, hardware video, firewall rules, and OpenCode/Herdr integration. A timestamped report is always written under ~/.local/state/dot/logs/.

```text
dot doctor [flags]
```

Run health checks on the dotfiles system. All checks run in parallel and each section streams to the terminal as it finishes, followed by a grouped summary. A timestamped log is always written under ~/.local/state/dot/logs/.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Checks performed**

```text
Dependencies and configured gh extensions
Repositories, origin HEAD, git config, and stow integrity
OpenCode, Herdr, notifications, timers, and UWSM integration
Omarchy host links, browser flags/extensions, and hardware video
Public/private packages, pacman hooks, and managed firewall rules
```

**Exit codes**

```text
0  No critical errors (warnings may still be present)
1  One or more critical errors found
```

## `dot clean`

Unstow managed dotfiles

```text
dot clean [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot agent`

Agent harness tooling: instruction sync, linting, tools and detection

```text
dot agent <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot agent sync`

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

### `dot agent lint`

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

### `dot agent oxlint`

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

### `dot agent browser`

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

#### `dot agent browser on`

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

#### `dot agent browser off`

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

#### `dot agent browser status`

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

#### `dot agent browser shot`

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

#### `dot agent browser record`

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

### `dot agent screen`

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

#### `dot agent screen on`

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

#### `dot agent screen claim`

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

#### `dot agent screen release`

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

#### `dot agent screen flag`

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

#### `dot agent screen unflag`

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

#### `dot agent screen off`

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

#### `dot agent screen status`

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

#### `dot agent screen view`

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

#### `dot agent screen place`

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

#### `dot agent screen size`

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

#### `dot agent screen opacity`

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

#### `dot agent screen padding`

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

#### `dot agent screen border`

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

#### `dot agent screen label`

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

#### `dot agent screen take`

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

#### `dot agent screen give`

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

### `dot agent tools`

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

### `dot agent detect`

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

## `dot overlay`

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

### `dot overlay on`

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

### `dot overlay toggle`

Show or hide the media screen, turning it on or off when empty

```text
dot overlay toggle [flags]
```

Super + Alt + O runs it. When the media screen is off it turns it on, empty; when nothing is on it, it turns it off; otherwise it hides it or shows it in its corner again.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay toggle
```

### `dot overlay view`

Show the media screen in its corner, tiled, full screen, or not at all

```text
dot overlay view [flags] [<view>]
```

corner shows it at its place on the focused monitor, where it stays put and shows its controls when the pointer reaches it. tile opens a wl-mirror window of it, tiled like any other, as the dot-overlay-mirror user service. fullscreen fills the focused monitor with it until Escape. hidden shows nothing until Super + Alt + O. Super + Alt + V steps corner, tile, fullscreen. Drawn by the timmo.agent-screen Omarchy shell plugin.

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

### `dot overlay place`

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

### `dot overlay size`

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

### `dot overlay opacity`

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

### `dot overlay padding`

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

### `dot overlay border`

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

### `dot overlay label`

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

### `dot overlay aspect`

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

### `dot overlay move`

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

### `dot overlay close`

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

### `dot overlay send`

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

### `dot overlay reload`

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

### `dot overlay status`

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

### `dot overlay open`

Open a link or file on the media screen

```text
dot overlay open [flags] <target>
```

YouTube and Twitch links, and video, audio and picture files, play in mpv, through yt-dlp for links. Anything else, such as a page, a local preview or an HTML file, opens as a web app window. It lands on the media screen without taking focus and fills it, and the media screen shows if it was hidden. Prints the window's address, for dot overlay close.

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

### `dot overlay camera`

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

### `dot overlay app`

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

### `dot overlay play-pause`

Play or pause what's in front on the media screen

```text
dot overlay play-pause [flags]
```

A player in front, such as mpv (with mpv-mpris), goes through playerctl. A web page in front gets Space, as Twitch and YouTube take it, through a moment's focus that then goes back, since a browser's windows share one player that could be playing another tab. The play button on the media screen's view runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay play-pause
```

### `dot overlay volume`

Turn what's in front on the media screen up or down

```text
dot overlay volume [flags] <direction>
```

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

### `dot overlay mute`

Mute or unmute what's in front on the media screen

```text
dot overlay mute [flags]
```

A web page in front gets M, as Twitch and YouTube take it, through a moment's focus that then goes back. Players have no mute of their own, so muting one sets the volume to 0 and keeps the old one, and unmuting puts it back (full volume when it was muted some other way). The mute button on the media screen's view runs it.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot overlay mute
```

### `dot overlay next`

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

### `dot overlay previous`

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

## `dot notes`

Integrate with the notes tool

```text
dot notes <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot notes capture`

Manage the notes capture Worker

```text
dot notes capture <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot notes capture sync`

Sync watched repositories to the notes capture picker

```text
dot notes capture sync [flags]
```

Regenerate the notes capture repository picker from repositories with GitHub notifications enabled in the private dot-git.yml configuration. Updates only CAPTURE_REPOSITORIES in the ignored capture/.env.prod file the capture Alchemy stack reads. When the picker changes, deploys the notes-github stack, which copies it into the repository secret CI deploys with, then the capture stack, and restores the old picker if either deploy fails.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot notes capture sync
```

## `dot setup`

Set up package repositories, Herdr machines and Station's system

```text
dot setup <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot setup private`

Set up private package sources

```text
dot setup private <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot setup private repo`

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

### `dot setup public`

Set up public package sources

```text
dot setup public <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot setup public repo`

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

### `dot setup herdr`

Set up Herdr

```text
dot setup herdr <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot setup herdr machines`

Save the Herdr SSH machines from the private machine list in Herdr and hc

```text
dot setup herdr machines [flags]
```

Write the machines in the private ~/.config/dot/herdr-machines.yml into Herdr's saved-machine catalog (~/.local/state/herdr/client/endpoints.json), in the list's order and with its profile IDs, labels, SSH targets and sessions, so every device has the same machines. A machine whose host is this device's hostname is left out, so a device never lists itself. Herdr keeps the catalog in client state rather than config, so dot stow can't link it. A machine this device already has keeps its enabled state, so toggles survive; enabled in the list only applies when it's added. Machines the list doesn't name are kept after it. Open Herdr clients pick up the change. When the Herdr app's core (hc) is installed, it also adds each listed machine hc doesn't have yet with hc machine add --install, named from its label in lowercase ("[HA] SSH" is ha-ssh), and an ssh:// target with a port goes through --via. A machine that can't be reached is tried again next time. dot update runs the same steps and only reports them when they save or add machines or fail, so a device without the list, or whose machines already match, sees nothing. Host keys and remote installs for Herdr stay with Herdr: run herdr machine reconnect <label> once for a new machine.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot setup herdr machines
```

### `dot setup station`

Apply Station's system setup

```text
dot setup station [flags]
```

Install Station's root-owned files when they differ: passwordless sudo for this user (checked with visudo first), the logind lid settings, the polkit rule for dot screen, Plasma Login Manager's autologin and the game, desk and headless commands in /usr/local/bin, with the Moonlight login session dot screen moonlight uses. Then set the boot target to multi-user.target, turn on lingering, move Kestrel's recordings into their own btrfs subvolume so snapper's root snapshots leave them out (stopping Kestrel while they move), and enable KRdp and Sunshine so they start with a screen session (their logins are set in System Settings › Remote Desktop and Sunshine's web UI), pick Plasma's on-screen keyboard as KWin's input method, make Chromium the default browser for xdg-settings and Plasma, and turn on KWin's game controller plugin, which moves the pointer with a controller while no app has it open. dot init runs it, and dot up runs it before the system upgrade.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot setup station
```

## `dot secrets`

Write other machines' secret files from this desktop

```text
dot secrets <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot secrets push aidan@arch-station.local
```

### `dot secrets push`

Write another machine's secret files from this desktop's 1Password

```text
dot secrets push [flags] <target>
```

Reads the target's own descriptors from ~/.config/dot/secret-files.d/ over SSH, so it gets exactly its host's files, fills in their {{ op://... }} references with op on this machine, where 1Password unlocks through its app, and copies each file over with mode 0600. Only files that are missing or whose template changed are written, unless --force. Each written file is recorded in the target's ~/.local/state/dot/secret-files.json with the hash dot stow uses, so the target's own stow treats it as current and never needs op, and its units are enabled and restarted.

**Options**

| Option | Description |
| --- | --- |
| `--force` | Write every file, even ones whose template hasn't changed |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<target>` | SSH destination of the machine, such as aidan@arch-station.local |

**Examples**

```bash
dot secrets push aidan@arch-station.local
dot secrets push --force aidan@nas.local
```

## `dot git`

Work across tracked Git repositories

```text
dot git <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot git diff`

Show repository change state across all tracked repositories.

```text
dot git diff [flags]
```

**Modes**

```text
(default)       Text summary of repos with changes
--bar-json      JSON output for status bars
--panel-json    Full JSON panel snapshot
```

**Options**

| Option | Description |
| --- | --- |
| `--bar-json` | JSON output for status bars and shell modules |
| `--panel-json` | Full JSON snapshot for the native shell panel |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git diff
dot git diff --bar-json
dot git diff --panel-json
```

### `dot git log`

Show recent commits across managed repositories

```text
dot git log <subcommand> [flags]
```

Lists the latest commits on each managed checkout's branch, including fetched upstream commits that are not pulled yet. Results are cached per repository and only re-read when HEAD or the upstream ref moves; --refresh re-reads everything.

**Options**

| Option | Description |
| --- | --- |
| `--refresh` | Re-read every repository, ignoring the cache |
| `--panel-json` | Return managed repositories and their recent commits as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git log
dot git log --panel-json
dot git log show --path ~/repos/example --sha abc1234
dot git log show --path ~/repos/example --from def5678 --sha abc1234
dot git log show --path ~/repos/example --changes uncommitted
```

#### `dot git log show`

Return changed files and a diff preview as JSON for the Git panel, for one commit, a commit range or a repository's local changes

```text
dot git log show [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--path` `<string>` | Managed repository checkout path |
| `--sha` `<string>` | Full or abbreviated commit SHA |
| `--from` `<string>` | Show the net changes to --sha from this earlier commit, or from the empty tree with root |
| `--file` `<string>` | Repository-relative file to limit the result to; repeatable |
| `--changes` `<choice>` | Preview uncommitted changes including untracked files, commits not pushed upstream, or fetched commits not pulled yet (choices: uncommitted, unpushed, incoming) |
| `--help` `-h` | Show help information |

### `dot git web`

Open a Git web action using the repository's configured browser

```text
dot git web [flags]
```

Resolves repository browser settings from dot-git.yml, including linked worktrees. URL-only actions use the GitHub repository in the URL. Named browsers are argument lists under browsers; each repository can select one with browser, or work-time for links.work during work hours and links.personal otherwise. When links is set, links.sites rules come first and unselected links follow the same routing as dot link open. Without links or a selection, uses the desktop default, and --work-time selects the work browser during work hours outside calendar leave. --browser overrides the selection. The Git panel uses --work-time for web actions and --browser work for Alt+Enter and Alt+click.

**Options**

| Option | Description |
| --- | --- |
| `--path` `<string>` | Repository directory; defaults to the current directory when no URL is supplied |
| `--url` `<string>` | Web URL; defaults to the repository's GitHub page |
| `--browser` `<string>` | Override the repository browser with a name from dot-git.yml |
| `--work-time` | Use the work browser during work time, otherwise the desktop default |
| `--actions` | Open the repository's GitHub Actions page |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git web
dot git web --browser work
dot git web --url https://github.com/example/project/issues/1
```

### `dot git commit`

Commit staged changes through the guarded gateway. Subjects must be one line, have no trailing full stop, and stay within the hard length limit. Explicit --path scopes never imply git add -A; --amend keeps the existing message unless --message is supplied.

```text
dot git commit [flags]
```

Create a commit through dot's guarded gateway instead of raw git commit. The subject is validated as a single line with no trailing full stop and a length limit, then the staged set (or an explicit --path scope) is committed. It never runs git add -A.

Pass --amend to rewrite the previous commit instead of creating a new one; it keeps the existing message unless you pass --message. With --push, an amend force-pushes with --force-with-lease, never a plain force.

After a push to a branch other than the default, and with upkeep installed, the pull request gh finds for the branch, or else the branch until its pull request opens, is handed to Upkeep's Shepherd, with an export of the OpenCode session in $OPENCODE_SESSION_ID, that session's newest Plannotator Inbox thread and this machine. Someone else's pull request goes with --theirs. Pass --no-shepherd to skip it; it never fails the commit or push.

In repositories opted into agent Oxlint, the files being committed are linted and only findings on added or modified lines are reported. Warnings print and the commit continues; errors refuse the commit until they are fixed or --skip-agent-oxlint is passed. Agents are routed here by the dot-git-commit skill and blocked from raw git commit in the OpenCode permission config.

**Modes**

```text
(default)  Commit the staged set
--path     Commit only named files
--amend    Rewrite the previous commit
--dry-run  Preview the plan without changes
```

**Options**

| Option | Description |
| --- | --- |
| `--message` `-m` `<string>` | Single-line commit subject |
| `--path` `<path>` | Commit only this file; repeatable |
| `--amend` | Amend the previous commit |
| `--push` | Push after committing |
| `--dry-run` | Preview without changing anything |
| `--skip-agent-oxlint` | Commit despite agent Oxlint errors on changed lines |
| `--no-shepherd` | Push without handing the pull request to Upkeep's Shepherd |
| `--help` `-h` | Show help information |

**Message guards**

```text
Single line      Rejects multi-line messages
No em/en-dash    Rejects em/en-dashes; use a hyphen
No full stop     Rejects a trailing full stop
Warn over 60     Warns on stderr, still commits
Reject over 120  Fails; shorten the subject
```

**Base branch guard**

```text
Refuses commits to the base branch of a repo you do not own.
Owners you control are listed in git config dot.owner. Work on a feature branch.
For a maintained fork with an owned origin, opt in one exact branch with git config --local dot.maintainedForkBranch <branch>.
The exception requires owned origin fetch and push targets; global settings are ignored.
```

**Examples**

```bash
dot git commit -m "Add commit gateway"
dot git commit -m "Scope to one file" --path src/git/commands/Status.ts
dot git commit -m "Commit and push" --push
dot git commit -m "Push without Shepherd" --push --no-shepherd
dot git commit --amend
dot git commit --amend -m "Reword the previous commit"
dot git commit -m "Preview only" --dry-run
```

### `dot git notifications`

Open the authenticated GitHub notification inbox. Without output, query or action flags, this opens the Omarchy shell panel. --all and --participating return filtered bar JSON.

```text
dot git notifications <subcommand> [flags]
```

**Modes**

```text
(default)       Open the shell notification panel
--bar-json      Status-bar JSON
```

**Options**

| Option | Description |
| --- | --- |
| `--bar-json` | JSON output for status bars and shell modules |
| `--all` | Include read notifications |
| `--participating` | Only participating threads |
| `--mark-read` `<string>` | Mark a thread as read |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git notifications
dot git notifications --bar-json
dot git notifications --participating
dot git notifications dismiss --dry-run
dot git notifications --mark-read 12345
```

#### `dot git notifications dismiss`

Show a coloured repository summary, then review merged dependencies followed by remaining unread notifications. Done queues work in the background while progress appears above the next choices. Every repository offers Done, Open on GitHub, Skip and Stop. Stop ends the questions and finishes queued work before a completion and issues summary. --repo selects a single notification stack. Bar hiding preferences do not restrict this inbox.

```text
dot git notifications dismiss <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Configured repository name/path or GitHub owner/repository |
| `--dry-run` | Print repository batches and reasons without changing notifications |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git notifications dismiss
dot git notifications dismiss --repo owner/repository
dot git notifications dismiss --dry-run
dot git notifications dismiss dependencies --mode all
dot git notifications dismiss remaining
```

#### `dot git notifications dismiss dependencies`

Review unread merged Renovate/Dependabot updates regardless of CI results. All-mode excludes unverifiable CI and exits 2 when some notifications could not be inspected but nothing failed. Opening GitHub returns to the review without dismissing anything. Upkeep's notifications job runs all-mode every 15 minutes; upkeep run notifications queues it now.

```text
dot git notifications dismiss dependencies [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Configured repository name/path or GitHub owner/repository |
| `--dry-run` | Print repository batches and reasons without changing notifications |
| `--mode` `<choice>` | Mark all verified dependencies done, or prompt per repository; omit to choose (choices: all, repos) |
| `--help` `-h` | Show help information |

#### `dot git notifications dismiss remaining`

Review all other unread notifications per repository, including PRs with unresolved CI and their reasons. This pass always requires a choice before dismissal.

```text
dot git notifications dismiss remaining [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Configured repository name/path or GitHub owner/repository |
| `--dry-run` | Print repository batches and reasons without changing notifications |
| `--help` `-h` | Show help information |

### `dot git issues`

Track open issues for enabled repositories, independently of GitHub notifications

```text
dot git issues [flags]
```

Opt in with issues.enabled in private dot-git.yml. Open issues exclude pull requests and are ordered by latest update. Rules under the top-level issues.exclude list hide matching issues, such as a Dependency Dashboard; each rule matches when every field it sets (title, author, label and optional repo) matches, case-insensitively. Queries fetch at most every five minutes unless --refresh is supplied. Failed fetches retain the last successful list and report an error.

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Select an enabled repository by name or GitHub slug |
| `--refresh` | Fetch now instead of using the five-minute cache |
| `--open` | Open the tracked issue page in the Git panel |
| `--panel-json` | Return enabled repositories and their open issues as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git issues --panel-json
dot git issues --refresh
dot git issues --open
```

### `dot git watch`

Print the Git panel's state from the dot daemon as JSON, then again after each part changes

```text
dot git watch [flags]
```

The daemon reads the Git panel's parts every minute: diff (as dot git diff --bar-json prints it), panel (dot git diff --panel-json), notifications (dot git notifications --bar-json), pullRequests (dot pr list --panel-json), issues (dot git issues --panel-json) and log (dot git log --panel-json). Each is { value } or { error }, and is missing until it has been read once. Each part is published as soon as it is read, and the daemon also keeps the whole snapshot in $XDG_RUNTIME_DIR/dot/status/git.json for the Git panel. Exits 1 when the daemon can't be reached or stops.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git watch
```

### `dot git refresh`

Ask the dot daemon to read the Git panel's state again

```text
dot git refresh [flags]
```

Returns once every part has been read; dot git watch prints the changes. Exits 1 when the daemon can't be reached.

**Options**

| Option | Description |
| --- | --- |
| `--force` | Fetch pull requests and issues and re-read the commit log instead of using their caches |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot git refresh
dot git refresh --force
```

## `dot link`

Route links to the work or personal browser, or to the Git panel

```text
dot link <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot link open`

Open a link in the work or personal browser, or a dot:// link in the Git panel

```text
dot link open [flags] [<args...>]
```

Routes a single HTTP or HTTPS link using links in dot-git.yml: the first matching links.sites rule, then the browser of the tracked repository a GitHub link belongs to, otherwise links.personal. A site rule or repository can select work-time, which opens links.work during work time outside calendar leave and links.personal otherwise. A site rule can be limited to some OMARCHY_HOST values with hosts, and can set a Hyprland workspace: the link opens in the browser's window there that was focused last, found by its links.window_classes pattern, or in a new window moved there. With --background, a link placed on a workspace leaves focus and the cursor where they were; link-open-background runs this for PLANNOTATOR_BROWSER, so reviews Plannotator opens by itself don't pull focus. Anything else, including no arguments, goes to links.personal unchanged. The link-browser desktop entry runs this as the default web browser, so xdg-open and Omarchy's browser launcher use it. A dot://git/issue/<owner>/<repo>/<number> or dot://git/pull/... link opens that item in the Git panel when the panel lists it, and its GitHub page through the same routing otherwise; the dot-link desktop entry handles the dot:// scheme. Failures are also sent as a desktop notification.

**Options**

| Option | Description |
| --- | --- |
| `--background` | Leave focus and the cursor where they are, for links opened by tools rather than by you |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<args>` | One link, or browser arguments passed after -- |

**Examples**

```bash
dot link open https://github.com/home-assistant/frontend
dot link open --background http://localhost:38080/
dot link open dot://git/issue/timmo001/dotfiles/1076
dot link open -- --incognito
```

### `dot link git`

Print the dot:// links that open GitHub issues and pull requests in the Git panel

```text
dot link git [flags] <urls...>
```

Read-only. For each URL, reports the dot://git/<issue|pull>/<owner>/<repo>/<number> link (null when the URL isn't a GitHub issue or pull request), whether the Git panel lists the item, read from the panel's cache, and, when it does, a Markdown icon link to put after the GitHub link. Agents add that icon link wherever they share GitHub issue and pull request links. Prints JSON with --json or when run under an AI agent, otherwise one line per URL.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print JSON (the default under an AI agent) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<urls>` | GitHub issue or pull request URLs |

**Examples**

```bash
dot link git https://github.com/timmo001/dotfiles/issues/1079
dot link git https://github.com/timmo001/dotfiles/pull/1080 --json
```

### `dot link native-host`

Native messaging host for the dot links Chromium extension

```text
dot link native-host [flags] [<origin...>]
```

Chromium runs this through the link-native-host wrapper; it isn't for running by hand. Reads one length-prefixed JSON request on stdin: resolve {url} replies with the page's dot:// link, whether the Git panel lists it, counting a pull request's tabs such as /changes, and the name of its tracked checkout, open {url} opens it in the Git panel and fails rather than opening the browser when the panel doesn't list it, review {url} opens a pull request, from any of its tabs, in a Plannotator review through uwsm-app, agent {url} starts an OpenCode agent on an issue or pull request in its tracked checkout through dot herdr repo open, with a prompt that loads the repository's matching skills and differs for items you opened, are assigned or (for issues) own the repository of, and clear-deps queues a run of upkeep's notifications job now instead of waiting for its schedule, and route {url} opens any web link through dot link open, for links clicked in web app windows. dot stow builds the extension in chromium-extension/ and writes the host manifest into each browser in links.extension.user_data_dirs in dot-git.yml.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<origin>` | The calling extension's origin, which Chromium passes and this ignores |

## `dot mcp`

Serve dot's agent tools over MCP, or manage agent MCP server configs

```text
dot mcp <subcommand> [flags]
```

With no subcommand, serve the commands from dot agent tools as MCP tools on stdio. Read commands are read-only tools, commands that always ask in Code Mode are marked destructive, and job-only commands are left out. Each call runs the dot command and returns its exit code, output (parsed JSON for --json commands) and stderr.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot mcp
dot mcp sync
```

### `dot mcp sync`

Regenerate MCP configs for all harnesses from the spec

```text
dot mcp sync [flags]
```

Regenerate each active harness's native MCP config from the private spec (mcp.yml). Repository opencode_mcp maps in dot-git.yml turn named servers on (true) or off (false) for that checkout using generated, Git-ignored .opencode/opencode.jsonc files; unlisted servers keep their mcp.yml default. Repository opencode_skills maps allow (true) or deny (false) named skills in the same file, so skills denied globally can be listed only where they are useful. Removing every override removes the generated config. Existing unowned or tracked configs are preserved and reported as conflicts. Global configs are written into the stowed private source tree; run dot stow after. Claude Code's user scope is updated through the claude CLI instead of a file. Some agent harnesses are documented stubs and are not written.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot mcp sync
```

## `dot private`

Work with the private package repository

```text
dot private <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot private pkg`

Manage private packages

```text
dot private pkg <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot private pkg publish`

Build and publish a private package

```text
dot private pkg publish [flags] <package-name>
```

Build and publish a mapped private package into the private pacman repo.

**Options**

| Option | Description |
| --- | --- |
| `--no-git` | Skip package repo commit and push |
| `--skip-build` | Publish an existing artifact |
| `--install` | Install after publishing |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<package-name>` | Mapped private package name |

**Examples**

```bash
dot private pkg publish my-package --install
dot private pkg publish --skip-build --no-git my-package
```

## `dot skills`

Maintain imported agent skills

```text
dot skills <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot skills validate`

Validate the standalone skills repository

```text
dot skills validate [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot skills import`

Import or refresh a reviewed skill snapshot

```text
dot skills import [flags] <name>
```

**Options**

| Option | Description |
| --- | --- |
| `--apply` | Apply a clean imported snapshot |
| `--metadata-only` | Materialise metadata only |
| `--reviewed-sha` `<string>` | Set the reviewed upstream SHA |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<name>` | Imported skill name |

### `dot skills updates`

Check/apply imported skill updates

```text
dot skills updates [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--check` | Check only |
| `--update` | Apply clean updates |
| `--json` | Report as JSON |
| `--skill` `<string>` | Limit to one skill |
| `--no-commit` | Apply without committing |
| `--skip-review` | Skip local-edit review |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot skills updates --json
dot skills updates --update --skill agentic-workflows --no-commit
```

### `dot skills check`

Check adapted imports against upstream

```text
dot skills check [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--open-opencode` | Attempt OpenCode analysis |
| `--diff-origin` | Diff against upstream origins |
| `--skill` `<string>` | Check one skill |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot skills check --skill agentic-workflows
```

### `dot skills consumers`

Manage repositories that receive shared skill copies

```text
dot skills consumers <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot skills consumers add`

Share skills with a repository through consumers.yml, push the change and install them there straight away

```text
dot skills consumers add [flags] <skill...>
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | owner/name of the consumer repository (default: the current directory's GitHub repository) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<skill>` | Skills to share with the repository |

**Examples**

```bash
dot skills consumers add code-review testing
dot skills consumers add --repo timmo001/ha-bridge writing-style
```

#### `dot skills consumers remove`

Stop sharing skills with a repository through consumers.yml, push the change and remove the copies there straight away. Dropping the last skill, or --all, also drops its entry.

```text
dot skills consumers remove [flags] [<skill...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | owner/name of the consumer repository (default: the current directory's GitHub repository) |
| `--all` | Stop sharing every skill, remove the copies now and drop the repository |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<skill>` | Skills to stop sharing with the repository |

**Examples**

```bash
dot skills consumers remove writing-style
dot skills consumers remove --repo timmo001/ha-bridge --all
```

## `dot completions`

Generate shell completions

```text
dot completions [flags] [<shell>]
```

Generate the managed dot and skill-maintenance completion files for the selected shell so the next dot stow installs them.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<shell>` | Shell to generate completions for |

**Examples**

```bash
dot completions zsh
dot completions bash
dot completions fish
```

## `dot repo`

List, induct and run hooks for tracked repositories in private dot-git.yml

```text
dot repo <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot repo list`

List tracked repositories and shortcuts from private dot-git.yml

```text
dot repo list [flags] [<query>]
```

Read-only lookup of the repositories and path shortcuts configured in private dot-git.yml, the same list behind the prefix+s picker and repository shortcuts. Reads the config directly, so it does not depend on the generated picker cache. Each entry reports name, path, github (null for shortcuts and repositories not on GitHub), aliases, kind, whether the checkout exists and whether it is the deepest tracked path containing the working directory. Each entry also reports herdr: live state from the shared Herdr server (HERDR_SOCKET_PATH or the default socket), with open, the workspaces labelled with the repository name or inside its worktrees (id, label, focused, tabCount, paneCount, agentStatus, checkoutPath, linkedWorktree), and the agents running in them (name, agent, status, workspaceId, paneId, focused, cwd). herdr is null when the server cannot be reached; agent status is a snapshot. A query matches name, aliases, GitHub slug or repository name, and path, case-insensitively, with exact matches first. --open keeps only repositories with an open Herdr workspace, and fails when the Herdr server cannot be reached. Prints JSON with --json or when run under an AI agent, otherwise an aligned table. Exits 1 when a query matches nothing, and fails when private config is unavailable or invalid.

**Options**

| Option | Description |
| --- | --- |
| `--open` | Only list repositories open in Herdr |
| `--json` | Print JSON (the default under an AI agent) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<query>` | Filter by name, alias, GitHub slug or path (exact matches first) |

**Examples**

```bash
dot repo list
dot repo list notes
dot repo list arch-repo --json
dot repo list --open --json
```

### `dot repo search`

Fuzzy-search tracked repositories and shortcuts

```text
dot repo search [flags] <query...>
```

Ranks tracked repositories from private dot-git.yml by fuzzy match on name, aliases, GitHub repository name, GitHub slug, directory name and path (path matches count for less). Each whitespace-separated term must match some field, with typo and partial-word tolerance loose enough for ambiguous queries, though a term found only inside other words (her in weather) scores lower; matches under 40 or more than 20 points below the best are dropped. Returns the top 5 by default; use --limit to change that or --all for every close match, such as a whole group of repositories. Results carry the same fields as dot repo list, including herdr, plus score (1 to 100) and matched (the fields that matched), highest score first. JSON is { results, hint }, where hint says how many more matches --limit or --all would show and is omitted when there are none; the table ends with the same hint. Prints JSON with --json or when run under an AI agent, otherwise an aligned table. Exits 1 when nothing matches.

**Options**

| Option | Description |
| --- | --- |
| `--limit` `<integer>` | Maximum results (default: 5) |
| `--all` | Return every close match instead of the top 5 |
| `--json` | Print JSON (the default under an AI agent) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<query>` | Fuzzy terms matched against name, aliases, GitHub repository name and slug, directory and path |

**Examples**

```bash
dot repo search pacman
dot repo search omarchy clock
dot repo search notse --limit 3 --json
dot repo search ha --all
```

### `dot repo induct`

Induct a local repository into private dot git config with a preview before committing

```text
dot repo induct [flags] [<path>]
```

The terminal wizard asks for Normal (first and default) or Home Assistant, then every repository field using private dot-git-presets.yml defaults and local Git identity. Flags prefill the wizard. With --noninteractive, flags override preset defaults and the command only previews; repeat the reviewed options with --commit to save. Each run validates the complete config and shows the exact diff. The config must be tracked and clean; active commit hooks are refused. Existing entries and formatting are preserved. Commits through dot git commit without pushing or including unrelated staged files. Repositories already inducted are rejected; use dot agent oxlint --opt-in to enable their agent pass.

**Options**

| Option | Description |
| --- | --- |
| `--preset` `<choice>` | Private preset (default: normal) (choices: normal, home-assistant) |
| `--name` `<string>` | Friendly repository label |
| `--github` `<string>` | GitHub owner/repository (default: origin remote when it's on GitHub, otherwise none) |
| `--aliases` `<string>` | Space- or comma-separated aliases; empty for none |
| `--post-update` `<string>` | Post-update command; empty for none |
| `--agent-oxlint` | Enable agent Oxlint; --no-agent-oxlint disables it |
| `--activity-enabled` | Enable activity checks; --no-activity-enabled disables them |
| `--activity-schedule` `<string>` | Activity schedule: five-field cron or work |
| `--notifications-enabled` | Enable notifications; --no-notifications-enabled disables them |
| `--notifications-schedule` `<string>` | Notification schedule: five-field cron or work |
| `--ignore-bot-activity` | Filter bot-only activity; --no-ignore-bot-activity shows it |
| `--pull-requests` | Show open pull requests in the Git panel; --no-pull-requests hides them |
| `--issues` | Show open issues in the Git panel; --no-issues hides them (default: the preset, for repositories you own with GitHub issues enabled) |
| `--browser` `<string>` | Named browser from dot-git.yml; empty for the desktop default |
| `--herdr-after` `<string>` | Herdr workspace to open after; empty for none (default: last entry with the preset prefix) |
| `--machines` `<string>` | Space- or comma-separated machines that want the repository; empty for none (default: the preset's) |
| `--notes-remote` `<string>` | Git remote for notes; empty for none (default: upstream when present) |
| `--agent-lint` `<string>` | Agent lint command, split on spaces; empty for none |
| `--opencode-mcp` `<string>` | Space- or comma-separated OpenCode MCP overrides: name turns a server on, !name turns it off; empty for none |
| `--noninteractive` | Use flags and preset defaults without questions; preview by default |
| `--commit` | Commit the proposed entry with --noninteractive after reviewing its preview |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<path>` | path |

**Examples**

```bash
dot repo induct
dot repo induct ~/repos/example --noninteractive --preset normal --name Example --aliases example
dot repo induct ~/repos/example --noninteractive --preset normal --name Example --aliases example --commit
```

### `dot repo hook`

Offer to run a tracked repository's post-update command

```text
dot repo hook [flags] [<path>]
```

Looks up the repository containing path (default: the working directory) in private dot-git.yml and, when it has a post_update command, asks whether to run it from the repository root, as dot up does after pulling. With --from, does nothing when HEAD still matches that revision. Untracked repositories and ones without a post_update command exit quietly. Outside a terminal or under an AI agent it only prints the command. The gpu shell function and lazygit's p binding run it after a plain git pull.

**Options**

| Option | Description |
| --- | --- |
| `--from` `<string>` | HEAD before the pull; skip when the pull did not move it |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<path>` | path |

**Examples**

```bash
dot repo hook
before=$(git rev-parse HEAD); git pull && dot repo hook --from "$before"
```

## `dot pr`

Watch, list, read reviews on and queue pull requests

```text
dot pr <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot pr reviews`

Print a pull request's reviews and review threads once

```text
dot pr reviews [flags] [<pr...>]
```

Fetch each pull request's latest reviews, every review thread with its comments, and bot reviews still requested, then exit. Watching a pull request is Upkeep's: upkeep shepherd watch. The Markdown lists reviews newest first, unresolved threads with every comment in full, and resolved or minimized threads with only their replies. --branch finds the open pull request whose head is that branch of the repository (not a fork's) in the same GraphQL query as its reviews, for pollers that would otherwise look the pull request up first; with no open pull request it prints none and exits 0. --json prints { pullRequests } with number, title, url, owner, name, repo, head, openThreads, botRequests, reviews and threads for each pull request (empty when --branch has no open pull request). Read-only; exits 1 when a pull request cannot be resolved or fetched.

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Repository slug when the PRs are elsewhere |
| `--branch` `<string>` | Read the open pull request with this head branch instead |
| `--json` | Print the review state as JSON instead of Markdown |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<pr>` | Pull request numbers (default: the current branch's pull request) |

**Examples**

```bash
dot pr reviews
dot pr reviews --json
dot pr reviews 54322 54325 --repo home-assistant/frontend
dot pr reviews --branch fix-logs --repo home-assistant/frontend --json
```

### `dot pr queue`

List reviewable pull requests and what was opened, merged or closed recently

```text
dot pr queue [flags]
```

Run the repository's review_search from private dot-git.yml (or --search) and classify each pull request deterministically: size from changed lines, failing and pending checks, latest reviews, review decision, unresolved review threads by author, labels, comment count and first-time contributors. --reviewable searches beyond the saved filter, includes PR descriptions, recent comments and thread text, and leaves judgement of those comments to the reviewer. --threads adds each unresolved thread's comments for the saved search. Effort groups are small (up to 150 changed lines), medium (up to 400) and large; a failing check or requested changes makes a pull request not ready. The activity window lists every pull request merged, closed without merging or opened since --since, newest first, with size and labels, plus the net change in open pull requests. Read-only.

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Repository slug (default: the current checkout) |
| `--search` `<string>` | Pull request search overriding review_search from private dot-git.yml |
| `--reviewable` | Search open non-draft PRs beyond the saved review search and include descriptions, review and PR comment text |
| `--since` `<string>` | Activity window start: today, yesterday, YYYY-MM-DD (local midnight), an ISO timestamp, or an age such as 12h, 3d or 1w |
| `--sort` `<choice>` | Queue order: effort groups (small, medium, large, not ready), or one table by updated, created or size (choices: effort, updated, created, size) |
| `--only` `<choice>` | Print only the review queue or only the activity window (choices: queue, activity) |
| `--limit` `<integer>` | Maximum queue pull requests |
| `--json` | Print JSON instead of Markdown |
| `--threads` | Include the comments of unresolved review threads for queue pull requests |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot pr queue
dot pr queue --only queue --reviewable --json
dot pr queue --only activity --since 2026-09-19
dot pr queue --sort updated --since 3d --json
```

### `dot pr list`

Track open pull requests for enabled repositories, independently of GitHub notifications

```text
dot pr list [flags]
```

Opt in with pull_requests.enabled in private dot-git.yml. Open PRs include drafts and automation, ordered by latest update. Use --repo <repository> --ignore <number> to hide a PR locally from the panel and all PR counters. Successful refreshes remove ignored entries once they close, merge or disappear. A non-draft PR is ready when at least one CI check passes and none fail, remain pending or are cancelled; failed check names are shown in the panel. Queries fetch at most every five minutes unless --refresh is supplied. Failed fetches retain the last successful list and ignore entries, and report an error.

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | Select an enabled repository by name or GitHub slug |
| `--refresh` | Fetch now instead of using the five-minute cache |
| `--open` | Open the tracked pull request page in the Git panel |
| `--ignore` `<integer>` | Hide a PR locally from the panel and counters; requires --repo |
| `--panel-json` | Return enabled repositories and their open pull requests as JSON |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot pr list --panel-json
dot pr list --refresh
dot pr list --open
```

## `dot report`

Configurable reports from code scans, GitHub searches and file checks

```text
dot report <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot report run`

Run a report and post it to the Plannotator Inbox

```text
dot report run [flags] <name>
```

Read ~/.config/dot/reports/<name>.yml and run its sections in order. A code section keeps a shallow clone of a GitHub repository under the dot cache, tests each included file against named regexes, puts it in the first bucket whose patterns match, and counts per-file metrics. A github section runs a GitHub issue or pull request search, with {since} set to the last run's date, and can drop results the decision model in models.decision finds irrelevant. A checks section tests whether a file still matches a pattern and shows each finding while it holds. The run is compared with the last one, an optional OpenCode model in models.summary writes a short paragraph about what changed, and the page is saved under ~/.local/state/dot/reports/<name>/ and attached to a message in the report's Inbox thread. The message ends with a question so it waits in the Inbox, and the next run withdraws it if it's still open. With work_time_only, a real run outside work time (days off, out of hours or calendar leave) posts nothing and exits 3.

**Options**

| Option | Description |
| --- | --- |
| `--dry-run` | Print the Inbox message and write the page without posting or saving state |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<name>` | Report file name in ~/.config/dot/reports, without .yml |

**Examples**

```bash
dot report run hass-removal
dot report run hass-removal --dry-run
```

### `dot report list`

List report files and whether they're valid

```text
dot report list [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot report list
```

## `dot launch`

Launch desktop apps

```text
dot launch <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot launch floating`

Launch floating windows

```text
dot launch floating <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot launch floating webapp`

Launch one Omarchy webapp and place its new window in the target monitor's bottom-right corner, or reposition an existing window with --address. Width and height must be positive integers; margins must be non-negative.

```text
dot launch floating webapp [flags] [<url>]
```

**Options**

| Option | Description |
| --- | --- |
| `--monitor` `<string>` | Target monitor |
| `--workspace` `<string>` | Target workspace |
| `--width` `<integer>` | Window width |
| `--height` `<integer>` | Window height |
| `--right-margin` `<integer>` | Right margin |
| `--bottom-margin` `<integer>` | Bottom margin |
| `--address` `<string>` | Existing window address |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<url>` | Webapp URL to launch |

**Exit codes**

```text
0  Window placed and its address printed
1  Launch detection, Hyprland query, or placement failed
2  Invalid arguments
```

## `dot plannotator`

Plannotator tooling

```text
dot plannotator <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot plannotator inbox`

Open the Plannotator Inbox in its own window, starting it first when it is stopped

```text
dot plannotator inbox [flags]
```

Runs plannotator inbox --background, which starts a stopped Inbox detached and prints the running one's loopback URL, then opens that address as an Omarchy web app (omarchy-launch-webapp, a Chromium app window). A running window is raised instead of duplicated. --url opens another base address, such as an HTTPS front in front of the Inbox; without it, the window opens the Inbox's own loopback URL, which needs no login. The Inbox is still started first. --thread shows one thread (the Inbox's #thread= fragment); nothing outside Chromium can navigate an app window, so a new window opens at the thread and takes the running one's place (workspace, tiling slot and tags) before the old one closes. The timmo.plannotator-inbox bar plugin, dot workspace setup and the Plannotator Inbox desktop entry run this. Failures are also sent as a desktop notification.

**Options**

| Option | Description |
| --- | --- |
| `--url` `<string>` | Base address the Inbox window opens instead of the Inbox's own loopback URL |
| `--thread` `<string>` | Open one thread by its id |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot plannotator inbox
dot plannotator inbox --thread thr_01
dot plannotator inbox --url https://inbox.plannotator.localhost
```

## `dot herdr`

Manage the shared Herdr server and repository workspaces

```text
dot herdr <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot herdr start`

Start the default Herdr server with the desktop autostart launch context

```text
dot herdr start [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot herdr stop`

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

### `dot herdr restart`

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

### `dot herdr repo`

Open repository workspaces

```text
dot herdr repo <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot herdr repo open`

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

### `dot herdr model`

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

### `dot herdr pane`

Move panes between tabs

```text
dot herdr pane <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot herdr pane move`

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

### `dot herdr context`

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

### `dot herdr agents`

List installed agent targets shared by repository and release pickers

```text
dot herdr agents [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot homeassistant`

Aliases: `dot ha`

Run Home Assistant Core and frontend dev servers

```text
dot homeassistant <subcommand> [flags]
```

Runs the pitchfork daemons and frontend suites behind the Home Assistant dev setup, configured in $XDG_CONFIG_HOME/dot/homeassistant.yml. Interactive runs go through dot status run and, under Herdr, open in the repository's workspace. Under an agent, commands skip setup, Herdr and prompts: they reuse a running daemon and fail with a message instead of stopping a conflicting one. Commands act on the frontend checkout they run in: in a linked worktree, core, build and serve are that worktree's own daemons, under the pitchfork namespace ha-frontend-<worktree> from a generated, untracked pitchfork.local.toml, and stop with no targets only stops those. status with no targets also lists every worktree's daemons.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot ha c dev
dot ha f serve prod
dot ha status
```

### `dot homeassistant core`

Aliases: `dot homeassistant c`

Run Home Assistant Core

```text
dot homeassistant core <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot homeassistant core dev`

Run Core serving the local frontend build

```text
dot homeassistant core dev [flags]
```

Runs setup, then starts the Core pitchfork daemon, which starts the frontend build it depends on. Stops the frontend serve daemon first after asking. Under an agent, it skips setup, Herdr and prompts, and only starts the daemon when nothing conflicts; --latest there fast-forwards Core's dev to upstream/dev and runs script/bootstrap, without pushing, and fails instead when Core has local changes, isn't on dev, has commits upstream/dev lacks or is already running from the old dev. In a linked frontend worktree, it starts a throwaway Core dev instance for that worktree instead, at https://dev.<worktree>.ha-frontend.localhost: Core from the Core checkout's virtual environment, serving the worktree's own watch build, with its config in <worktree>/.ha-dev/config copied from frontend.worktree.config, and onboarding done with the user dev and password dev. It runs in the background, and --latest is refused there.

**Options**

| Option | Description |
| --- | --- |
| `--latest` | Rebase dev onto upstream/dev and push it during setup. Under an agent, fast-forward dev to upstream/dev without pushing, or fail |
| `--fresh` | In a frontend worktree, throw its dev instance's config away and start again |
| `--onboarding` | In a frontend worktree, leave its dev instance's onboarding for you to do |
| `--background` | Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot homeassistant core dev
dot ha c dev --latest --background
dot ha c dev --fresh
```

#### `dot homeassistant core setup`

Update Core's dev branch and bootstrap its virtual environment

```text
dot homeassistant core setup [flags]
```

On a clean tree, switches to dev, pulls it and fetches upstream/dev; --latest also rebases onto upstream/dev and pushes. Then creates the virtual environment if needed and runs script/bootstrap. Refuses to run under an agent.

**Options**

| Option | Description |
| --- | --- |
| `--latest` | Rebase dev onto upstream/dev and push it after pulling |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot homeassistant core setup --latest
```

### `dot homeassistant frontend`

Aliases: `dot homeassistant f`

Run Home Assistant frontend builds and dev servers

```text
dot homeassistant frontend <subcommand> [flags]
```

Every command here takes the frontend's build lock, so each stops the frontend pitchfork daemons first after asking. Lint, format, type checks and unit tests don't take the lock; run them with pnpm directly.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot homeassistant frontend dev`

Run the frontend watch build that Core serves

```text
dot homeassistant frontend dev [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--background` | Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds |
| `--attach` | Follow an already running build instead of asking to restart it |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot homeassistant frontend dev
dot ha f dev --background
```

#### `dot homeassistant frontend serve`

Run the frontend dev server against another Core

```text
dot homeassistant frontend serve [flags] [<target>]
```

Writes the Core URL for the serve daemon, starts the target's own daemon when it has one, then starts the serve daemon. Stops the frontend build daemon first after asking. In a linked frontend worktree, it starts that worktree's own serve daemon at https://serve.<worktree>.ha-frontend.localhost.

**Options**

| Option | Description |
| --- | --- |
| `--background` | Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<target>` | Serve target from homeassistant.yml, or a Core URL |

**Examples**

```bash
dot ha f serve prod
dot ha f serve https://core.example.com --background
```

#### `dot homeassistant frontend build`

Run the frontend production build

```text
dot homeassistant frontend build [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot ha f build
```

#### `dot homeassistant frontend gallery`

Run the frontend gallery dev server

```text
dot homeassistant frontend gallery [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--background` | Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot ha f gallery --background
```

#### `dot homeassistant frontend demo`

Run the frontend demo dev server

```text
dot homeassistant frontend demo [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--background` | Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot ha f demo --background
```

#### `dot homeassistant frontend e2e`

Run the frontend e2e app dev server

```text
dot homeassistant frontend e2e [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--background` | Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot ha f e2e --background
```

#### `dot homeassistant frontend test`

Run frontend tests

```text
dot homeassistant frontend test <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

#### `dot homeassistant frontend test e2e`

Run the frontend e2e tests

```text
dot homeassistant frontend test e2e [flags] [<suite>]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<suite>` | Suite to test (default: all) |

**Examples**

```bash
dot ha f test e2e
dot ha f test e2e app
```

### `dot homeassistant dev`

Run Core and the frontend build in their Herdr workspaces

```text
dot homeassistant dev [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--background` | Return once it is ready, leaving it running. Under Herdr, it runs in a pane split off this one, which closes once it succeeds |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot ha dev
dot ha dev --background
```

### `dot homeassistant status`

Show the Home Assistant dev servers

```text
dot homeassistant status [flags] [<target...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<target>` | core, build, serve, a serve target with a daemon, gallery, demo or e2e (default: all) |

**Examples**

```bash
dot ha status
dot ha status core serve
```

### `dot homeassistant stop`

Stop Home Assistant dev servers

```text
dot homeassistant stop [flags] [<target...>]
```

With no targets, or all, stops every server the checkout owns. Under an agent, the targets must be named, or all given, so a bare stop can't take down every server.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<target>` | core, build, serve, a serve target with a daemon, gallery, demo, e2e, or all |

**Examples**

```bash
dot ha stop
dot ha stop gallery
dot ha stop all
```

### `dot homeassistant logs`

Print or follow a Home Assistant dev server's logs

```text
dot homeassistant logs [flags] <target>
```

**Options**

| Option | Description |
| --- | --- |
| `--follow` | Follow the logs |
| `--lines` `<integer>` | Recent lines to print |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<target>` | core, build, serve, a serve target with a daemon, gallery, demo or e2e |

**Examples**

```bash
dot ha logs core
dot ha logs serve --follow
```

## `dot reload`

Reload the desktop shell and services, or selected parts

```text
dot reload [flags] [<part...>]
```

Reload parts of the desktop that can go stale after suspend or a change. With no parts, reloads everything except agents. agents reloads the OpenCode service's config and, through Herdr, types /reload-plugins into idle Claude Code sessions and /reload into idle Pi sessions; busy sessions are left alone, and dot update runs it after a full update. keyboard re-arms the keyboard backlight. upnext rechecks Up Next sources, restarting its service if the recheck fails; it runs alongside the other parts because the YouTube check takes several seconds. shell clears a workspace mutation lock left by a dot workspace command stuck on a shell menu, regenerates shell.json, restarts the Omarchy shell and refreshes shell modules. updates refreshes available updates. doctor starts the dot doctor check.

**Options**

| Option | Description |
| --- | --- |
| `--no-auto-open` | Do not open auto-open live channels during the upnext recheck |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<part>` | Parts to reload (default: all but agents) |

**Examples**

```bash
dot reload
dot reload --no-auto-open
dot reload shell
dot reload shell updates
dot reload agents
```

## `dot workspace`

Set up and lay out desktop workspaces

```text
dot workspace <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot workspace setup`

Launch or reuse desktop apps and rebuild the workspace layout

```text
dot workspace setup [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--sleep` `<number>` | Wait before running setup logic |
| `--mode` `<choice>` | Use the work or normal layout instead of detecting work time (choices: work, normal) |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot workspace setup
dot workspace setup --mode=work
dot workspace setup --mode=normal
```

### `dot workspace relayout`

Apply or capture a Hyprland workspace layout

```text
dot workspace relayout [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--edit` | Capture or overwrite a preset |
| `--help` `-h` | Show help information |

## `dot help`

Show this help menu

```text
dot help [flags] [<command...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<command>` | Command path to show help for |

**Examples**

```bash
dot help
dot help git commit
```

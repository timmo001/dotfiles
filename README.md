# Dotfiles

![Dotfiles](.github/social-preview.png)

> [!IMPORTANT]
> This is the `distro/cloud` branch: the [Ubuntu server build](https://github.com/timmo001/dotfiles/tree/distro/ubuntu-server) with a layer for cloud agent environments, starting with Claude Code cloud sessions. Set a cloud environment's setup script to:
>
> ```bash
> curl -fsSL https://raw.githubusercontent.com/timmo001/dotfiles/distro/cloud/cloud/setup.sh | bash
> ```
>
> It builds `dot` and sets up Claude Code's user settings, instructions and skills in the session VM. See [Cloud](https://cloud.dotfiles.timmo.dev/cloud/overview/). The rest of this README describes the server base.

Personal dotfiles for a headless Ubuntu server, managed with [GNU Stow](https://www.gnu.org/software/stow/) and the `dot` command.

> [!NOTE]
> This is the `distro/ubuntu-server` branch: a headless Ubuntu server build with the terminal and service tooling only, and a Herdr server for remote clients. The desktop setup lives on `distro/arch-omarchy-quattro`.

**Docs:** <https://ubuntu-server.dotfiles.timmo.dev> (desktop: <https://dotfiles.timmo.dev>)

> [!CAUTION]
> This repository is for reference. The configs are tuned for my machines, with a private overlay that is not public, so installation is not recommended. Have your agents borrow the pieces you want instead.

## Quick start

```bash
# Public source of truth; stow packages live under this checkout
git clone --branch distro/ubuntu-server git@github.com:timmo001/dotfiles.git ~/.config/dotfiles

# Private overlay clone during init needs an authenticated gh
gh auth status || gh auth login

cd ~/.config/dotfiles

# Allow this repo's mise.toml, then install the pinned toolchain
mise trust
mise install

# Build the checked-out binary before it is on PATH
mise run dot:build

# First-use setup (pulls private overlay when gh auth works)
~/.config/dotfiles/scripts/.local/bin/dot init
```

Ongoing: `dot doctor` (health checks), `dot up` (check and apply every update).

## Docs map

Each section has a tab on the site; its landing page links the rest.

- [Home](https://ubuntu-server.dotfiles.timmo.dev/) · [getting started](https://ubuntu-server.dotfiles.timmo.dev/getting-started/) · [configuration](https://ubuntu-server.dotfiles.timmo.dev/configuration/) · [stow packages](https://ubuntu-server.dotfiles.timmo.dev/stow/) · [distros](https://ubuntu-server.dotfiles.timmo.dev/distros/)
- [`dot`](https://ubuntu-server.dotfiles.timmo.dev/dot/) · [commands](https://ubuntu-server.dotfiles.timmo.dev/dot/commands/) · [agent tools](https://ubuntu-server.dotfiles.timmo.dev/dot/agents/)
- [Server](https://ubuntu-server.dotfiles.timmo.dev/server/) · [Herdr](https://ubuntu-server.dotfiles.timmo.dev/server/herdr/) · [changes from the desktop](https://ubuntu-server.dotfiles.timmo.dev/server/changes/)
- [Agents](https://ubuntu-server.dotfiles.timmo.dev/agents/) · [skills](https://ubuntu-server.dotfiles.timmo.dev/agents/skills/) · [Pi](https://ubuntu-server.dotfiles.timmo.dev/agents/pi/) · [OpenCode](https://ubuntu-server.dotfiles.timmo.dev/agents/opencode/)
- [Development](https://ubuntu-server.dotfiles.timmo.dev/development/) · [Home Assistant](https://ubuntu-server.dotfiles.timmo.dev/development/home-assistant/)

Detail lives in code and `--help`. The site stays a short what-and-why reference.

## Layout

- `dot/` — `dot` CLI source
- `docs/` — docs site
- `agents/` — OpenCode config
- Stow packages for shell, editor, and related tools

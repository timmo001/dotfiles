# Dotfiles

![Dotfiles](.github/social-preview.png)

Personal dotfiles for Station, an always-on [CachyOS](https://cachyos.org) server and TV games console, managed with [GNU Stow](https://www.gnu.org/software/stow/) and the `dot` command.

**Docs:** <https://arch-station.dotfiles.timmo.dev>

> [!CAUTION]
> This repository is for reference. The configs are tuned for Station and a private overlay that is not public, so installation is not recommended. Have your agents borrow the pieces you want instead.

## Quick start

```bash
# Public source of truth; stow packages live under this checkout
git clone --branch distro/arch-station git@github.com:timmo001/dotfiles.git ~/.config/dotfiles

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

- [Guide](https://arch-station.dotfiles.timmo.dev/) · [getting started](https://arch-station.dotfiles.timmo.dev/getting-started/) · [configuration](https://arch-station.dotfiles.timmo.dev/configuration/) · [stow packages](https://arch-station.dotfiles.timmo.dev/stow/) · [distros](https://arch-station.dotfiles.timmo.dev/distros/)
- [`dot`](https://arch-station.dotfiles.timmo.dev/dot/) · [commands](https://arch-station.dotfiles.timmo.dev/dot/commands/) · [agent tools](https://arch-station.dotfiles.timmo.dev/dot/agents/)
- [Station](https://arch-station.dotfiles.timmo.dev/station/) · [TV and screen modes](https://arch-station.dotfiles.timmo.dev/station/screens/) · [system setup and services](https://arch-station.dotfiles.timmo.dev/station/system/) · [Herdr](https://arch-station.dotfiles.timmo.dev/station/herdr/) · [Ghostty](https://arch-station.dotfiles.timmo.dev/station/ghostty/) · [changes from the desktop](https://arch-station.dotfiles.timmo.dev/station/changes/)
- [Agents](https://arch-station.dotfiles.timmo.dev/agents/) · [skills](https://arch-station.dotfiles.timmo.dev/agents/skills/) · [Pi](https://arch-station.dotfiles.timmo.dev/agents/pi/) · [OpenCode](https://arch-station.dotfiles.timmo.dev/agents/opencode/)
- [Development](https://arch-station.dotfiles.timmo.dev/development/) · [Home Assistant](https://arch-station.dotfiles.timmo.dev/development/home-assistant/)

Detail lives in code and `--help`. The site stays a short what-and-why reference.

## Layout

- `dot/`: `dot` CLI source
- `docs/`: docs site
- `agents/`: OpenCode config
- `station/`: system settings and screen commands
- `plasma--station/`, `systemd--station/`: Plasma settings and user services
- Stow packages for shell, editor, and related tools

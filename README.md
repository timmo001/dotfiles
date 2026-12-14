# Dotfiles

![Dotfiles](.github/social-preview.png)

Personal dotfiles for the OpenCode app on Home Assistant, managed with [GNU Stow](https://www.gnu.org/software/stow/) and the `dot` command.

> [!NOTE]
> `distro/opencode-app` is based on the [Ubuntu server](https://ubuntu-server.dotfiles.timmo.dev/) branch. The app runs as root in a Debian container without systemd. The app installs packages and tools on start. `dot` checks the options and links the config.

**Docs:** <https://opencode-app.dotfiles.timmo.dev> (desktop: <https://dotfiles.timmo.dev>)

> [!CAUTION]
> This repository is for reference. The configs are tuned for my machines, with a private overlay that is not public, so installation is not recommended. Have your agents borrow the pieces you want instead.

## Quick start

Add the entries from `.dot-public-packages` and `.dot-public-tools` to the app's [options](https://opencode-app.dotfiles.timmo.dev/app/options/), restart the app and use its terminal:

```bash
# Keep the checkout under $HOME so it survives a restart
git clone --branch distro/opencode-app https://github.com/timmo001/dotfiles.git ~/.config/dotfiles

# Private overlay clone during init needs an authenticated gh
gh auth status || gh auth login

cd ~/.config/dotfiles

# Allow this repo's mise.toml
mise trust

# Build the checked-out binary before it is on PATH
mise run dot:build

# First-use setup (pulls private overlay when gh auth works)
~/.config/dotfiles/scripts/.local/bin/dot init
```

Ongoing: `dot doctor` (health checks), `dot up` (check and apply every update).

## Docs map

Each section has a tab on the site. Its landing page links the rest.

- [Home](https://opencode-app.dotfiles.timmo.dev/) · [getting started](https://opencode-app.dotfiles.timmo.dev/getting-started/) · [configuration](https://opencode-app.dotfiles.timmo.dev/configuration/) · [stow packages](https://opencode-app.dotfiles.timmo.dev/stow/) · [distros](https://opencode-app.dotfiles.timmo.dev/distros/)
- [`dot`](https://opencode-app.dotfiles.timmo.dev/dot/) · [commands](https://opencode-app.dotfiles.timmo.dev/dot/commands/) · [agent tools](https://opencode-app.dotfiles.timmo.dev/dot/agents/)
- [OpenCode app](https://opencode-app.dotfiles.timmo.dev/app/) · [storage](https://opencode-app.dotfiles.timmo.dev/app/storage/) · [options](https://opencode-app.dotfiles.timmo.dev/app/options/) · [what's off](https://opencode-app.dotfiles.timmo.dev/app/limits/) · [changes from the desktop](https://opencode-app.dotfiles.timmo.dev/app/changes/)
- [Agents](https://opencode-app.dotfiles.timmo.dev/agents/) · [OpenCode](https://opencode-app.dotfiles.timmo.dev/agents/opencode/) · [skills](https://opencode-app.dotfiles.timmo.dev/agents/skills/)
- [Development](https://opencode-app.dotfiles.timmo.dev/development/) · [Home Assistant](https://opencode-app.dotfiles.timmo.dev/development/home-assistant/)

Detail lives in code and `--help`. The site stays a short what-and-why reference.

## Layout

- `dot/`: `dot` CLI source
- `docs/`: docs site
- `agents/`: OpenCode config
- Stow packages for shell, editor, and related tools

---
name: omarchy-shell-quickshell
description: "Design, customise, test, review and reload the Omarchy shell (Quickshell) and its plugins, in dotfiles or a plugin repository. Use for panels, bar widgets, plugin QML, shell.json or its generator, omarchy plugin or restart shell commands, a shell change not showing up, or before pushing a shell plugin change."
metadata:
  author: timmo001
---

# Omarchy Shell (Quickshell)

## Upstream contract

- The Omarchy shell is one long-running Quickshell process that hosts the bar, panels, overlays, menus, notifications, lock surface, and shell services as plugins.
- This work targets the `quattro` branch of `omacom/omarchy`. Use the advertised `omarchy` reference for current source and compare its revision with `origin/quattro` when recency matters.
- `$OMARCHY_PATH` owns the installed Omarchy source, normally `/usr/share/omarchy`. Treat it as read-only because package updates replace it.
- Use the advertised `quickshell` reference for backend implementation details and compare its revision with upstream `master` when recency matters. The installed runtime version and revision are reported by `qs --version`.

Read the owning sources before relying on remembered plugin or backend behaviour:

- `docs/omarchy-shell.md` in the `omarchy` reference (the package does not install `docs/`) and `$OMARCHY_PATH/shell/README.md` for the shell and plugin contracts.
- `$OMARCHY_PATH/default/agents/skills/omarchy/shell.md` and `$OMARCHY_PATH/default/agents/skills/omarchy-make-plugin/SKILL.md` for current end-user operations and plugin authoring (Omarchy 4.5 has `omarchy/plugins.md` instead).
- `$OMARCHY_PATH/shell/services/PluginRegistry.qml` for manifest validation and discovery behaviour.
- `$OMARCHY_PATH/shell/plugins/` for how built-ins handle manifests, loading, IPC and lifecycle. Inspect them rather than copying them; how a panel looks and works comes from Groundwork (Panel and widget design).
- `$OMARCHY_PATH/bin/omarchy-launch-shell`, `$OMARCHY_PATH/bin/omarchy-restart-shell`, and `$OMARCHY_PATH/bin/omarchy-shell` for lifecycle and IPC behaviour.
- The `quickshell` reference source for `WlrLayershell`, `IpcHandler`, reload semantics, and CLI behaviour.

## Source of truth (never edit live)

Repo paths below are relative to the dotfiles checkout at `~/.config/dotfiles`.

- Custom shell content ships as **user plugins**. Plugins that live in dotfiles are edited at the stow source `omarchy/.config/omarchy/plugins/<id>/` (stows to `~/.config/omarchy/plugins/<id>/`).
- Managed plugins (`"managed": true` in `omarchy-plugins.json`) are edited only in their actual source repository: the repository an entry's `repository` names (in its `path` folder when set), the publishing repo's `omarchy-plugin/` folder for a published submodule, otherwise the plugin repository itself. Find the local checkout with `dot repo search`, and ask before cloning if there is none. Never edit, commit in, or push from a submodule checkout, and never copy plugin files between the source repo, a submodule, and the live directory by hand. Changes reach the bar only through the flow below.
- `~/.config/omarchy/shell.json` is **generated, not hand-edited**. It is rendered by `dot` from `dot/src/lib/omarchyShellConfig.ts` (`mergeOmarchyShellConfig`), starting from Omarchy's default and inserting personal modules. Edit the generator, rebuild `dot`, then `dot stow` regenerates the file. The live file is mode `0600` and tracked by neither dotfiles repo.

## Panel and widget design

The user's panels and bar widgets follow Groundwork, both the plugins in dotfiles and those in their own repositories. Before changing or reviewing how one looks or works:

1. Load `groundwork-interfaces`, and read Groundwork's Omarchy panels page fresh: `/platforms/desktop/panels` through the `docs-groundwork` MCP server, or `docs/src/content/docs/platforms/desktop/panels.md` in a Groundwork checkout. It has the interface rules as they apply in QML, such as keyboard reach, Left and Right on settings, corners and grouping.
2. Pick each control in this order: a Groundwork QML component, then the Omarchy control that page names for the need, with the properties it gives (`ToggleSwitch` with `rounded: true`, for example), then one of your own that follows the same page.
3. Components are synced copies, listed in the repository's `sync.json` (in dotfiles, `omarchy/.config/omarchy/components/`). Add a missing one with Groundwork's sync command, from its `/workflow/sync` page. Don't edit a copy: set its properties or wrap it, and raise anything it can't do as a Groundwork change (`groundwork-changes`).

When it's finished, check the panel against that page: look at it drawn, and go through every control with the keyboard as well as the pointer. `qmllint` only checks syntax.

## Plugin workflow

- Confirm the current manifest contract in `PluginRegistry.qml` and inspect how the nearest built-in under `$OMARCHY_PATH/shell/plugins/` is wired up before creating or changing a plugin.
- Keep third-party ids namespaced outside the reserved `omarchy.*` namespace.
- Reach the palette through `import qs.Commons as Commons` and `Commons.Color`, including `Connections.target`. Since Qt 6.12, QtQuick's own `Color` type shadows a bare `Color` reference, which breaks the plugin. Keep the plain `qs.Commons` import for `Style`, `Util` and `Border`.
- Use Omarchy's `omarchy plugin` and `omarchy bar` commands (or the matching `omarchy` Code Mode tools) when they cover the operation. They own validation, enabled state, placement, and persisted layout.
- For a new manually installed plugin, run `dot stow`, rescan plugins, then enable the plugin. Rescanning discovers code but does not enable it.
- Omarchy watches user-plugin files, but dotfiles requires an explicit restart after edits to verify the final stowed state.
- From Omarchy 4.6, `omarchy-shell shell rescanPlugins` only adds and drops plugins and never reloads a loaded plugin's code; the `reloadPlugins` IPC (which 4.5 lacks) or a shell restart does.
- From Omarchy 4.6.0-rc2, an enabled bar widget's QML only compiles once it is placed on the bar, so its QML errors show only after `omarchy bar put` or `omarchy plugin enable --section`. `omarchy agent look plugin <dir>` renders it without placing it.
- From Omarchy 4.6.0-rc3, the bar fades `bar.barForeground` itself on theme and wallpaper changes. A widget takes that colour as it comes; a `Behavior on color` of its own on it trails behind the rest of the bar.
- Plugins run unsandboxed in the shell process. Review all plugin code before enabling it.

Each plugin in `~/.config/omarchy/plugins/` is a real directory. A stowed plugin's files are symlinks into dotfiles, so a new stowed plugin is invisible until `dot stow` creates them, and existing files are already live. A managed plugin is a real-file copy that `dot stow` deploys.

## Working in a plugin's source repository

- The bar runs a copy that dotfiles deploys from pushed commits, so `dot stow` and `dot reload shell` do not show an uncommitted or unpushed source edit. It goes live only after it is pushed (and, for a submodule plugin, published and bumped) through the flow below.
- Run and test the plugin with the repository's own workflow from its `AGENTS.md` or mise tasks (upnext, for example, runs a development panel with `mise run dev:start`). Do not copy files into dotfiles or the live plugin directory to try a change.
- Lint with the repository's own QML check (for example the qmllint step in its `publish-omarchy-plugin.yml`), falling back to dotfiles' `.github/workflows/quickshell-lint.yml` when it has none.
- Follow the repository's own versioning rules for the plugin manifest; publishing usually depends on them.

## After pushing a shell plugin change

Managed plugins in dotfiles' `omarchy-plugins.json` come in two kinds:

- **Tracked:** the entry names a `repository` (GitHub `owner/repo`), plus `path` when the plugin sits in a subfolder such as `omarchy-plugin`. `dot stow` exports that folder from the tracked checkout's remote default branch, so a push needs no dotfiles commit.
- **Submodule:** listed in `.gitmodules` under `omarchy/.config/omarchy/plugins/`. Some are published from another repository: a source repo with `.github/workflows/publish-omarchy-plugin.yml` copies its `omarchy-plugin/` folder into the `repository:` that workflow names. Others are the plugin repository itself.

Whenever an authorised push lands a change to a managed plugin, follow through. This usually starts from the plugin's source repository, so check before pushing there:

1. Map the pushed repo to its plugin ID. An `omarchy-plugins.json` entry whose `repository` is the pushed repo makes it tracked; otherwise match the publish target (or the repo itself) against the submodule URLs in `.gitmodules`. Stop if it is neither.
2. For a tracked plugin, once the push lands on the repository's default branch, run `dot omarchy plugin update <id>` from `~/.config/dotfiles`. It fetches that branch, then validates and deploys the plugin, with nothing to commit. If it reports the plugin is up to date, the push didn't change the plugin folder; say so. Then `dot reload shell` and stop. The steps below are for submodule plugins only.
3. Settle permission for the dotfiles bump in the same turn as the source push, before waiting. It is granted when the user's request already covers it (for example "push and bump dotfiles" or "ship it to the bar"). Otherwise ask once (see `asking-questions`): commit, commit and push, or leave the bump unstaged. A push to the source repo alone does not authorise a dotfiles commit.
4. For published plugins, check the pushed commits touched the workflow's `paths` on its publish branch; if not, nothing is published, so stop. Otherwise wait for the run in a background shell and carry on with other work:

   ```bash
   dot run --timeout '30 minutes' -- bash -c 'until id=$(gh run list -R <owner/source-repo> --workflow publish-omarchy-plugin.yml --commit <sha> --event push --json databaseId -q ".[0].databaseId") && [ -n "$id" ]; do sleep 10; done; gh run watch "$id" -R <owner/source-repo> --exit-status'
   ```

   Plugin repositories that are the submodule itself need no wait.
   `<sha>` must be the full commit hash. A run that already finished is reported straight away.
5. If the run fails, report it with the failing job and stop. On success, run `dot omarchy plugin update <id> --yes` from `~/.config/dotfiles`. It validates, deploys and rescans the plugin, leaving the bump unstaged. If it reports the plugin is up to date, the publish was a no-op; say so and stop.
6. Then `dot reload shell` and act on the permission from step 3 through the `dot-git-commit` skill, scoped with `--path omarchy/.config/omarchy/plugins/<id>`.

## Reload matrix (dotfiles changes)

The `dot` Code Mode tools for these are `stow` and `reload` (`part: ["shell"]`).

| Change | Action |
| --- | --- |
| `shell.json` layout/settings, existing modules only | `dot stow`, then `dot reload shell` |
| User plugin QML edited | `dot stow`, then `dot reload shell` |
| New manual plugin added | `dot stow`, rescan, enable, then `dot reload shell` |
| Rescan or automatic reload cannot recover | `dot reload shell` |

`dot reload shell` reloads only the shell: it clears a stuck workspace lock, regenerates `shell.json`, runs `omarchy restart shell` (the fresh shell scans its plugins on start) and refreshes shell modules. Bare `dot reload` also re-arms the keyboard backlight, rechecks upnext, refreshes updates and starts a doctor check; reload only the parts a change needs.

Use the reference's `docs/omarchy-shell.md` for current IPC method names and return values. A full `omarchy restart shell` protects an active lock session, stops matching Quickshell instances, and asks Hyprland to launch the replacement with the canonical session environment.

## Shell lifecycle

- Do not recreate shell launch or termination logic. Use `dot reload shell`, which wraps `omarchy restart shell`, and inspect the current launch scripts when diagnosing lifecycle behaviour.
- Current Quattro launches the replacement through Hyprland so it inherits the session environment rather than transient terminal, SSH, or agent variables.
- Omarchy disables Quickshell's whole-config file watcher for the packaged shell and restarts deliberately during lifecycle operations. Shell-owned `FileView` and plugin-directory watchers still handle `shell.json` and user-plugin updates.
- `dot update` restarts the shell only when the generated `shell.json` changed. Standalone `dot stow` does not restart it.

## Lint

After every final QML edit, lint the touched files with the Qt 6 `qmllint`. In dotfiles, use `.github/workflows/quickshell-lint.yml` as the source of truth for the binary, import path, warning policy, and CI backend version. The workflow deliberately performs a syntax-focused check because Omarchy's private `qs.*` modules are not packaged with the stable Quickshell syntax proxy. Lint must exit successfully before a QML change is done.

## Verify

- After a change to how a panel or widget looks or works, do the check in Panel and widget design. Groundwork's `mise run look:panel` draws a panel's content offscreen, when that's kept apart from its bar button and popup.
- Use the current `omarchy plugin` command help to confirm registration, enabled state, and validation behaviour. Validation rejects symlinks inside plugin directories, which is expected for stowed plugins.
- Inspect the reference's `docs/omarchy-shell.md` and `$OMARCHY_PATH/shell/shell.qml` for available shell IPC diagnostics before invoking them.
- Use compositor layer inspection and a targeted screenshot when visual geometry matters; confirm that the bar remains a layer-shell surface after any full restart.
- After editing the generator: `mise run dot:check`.

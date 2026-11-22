# DOTFILES AGENTS

Repository-specific instructions for coding agents working in this public dotfiles repo.

Keep shared cross-project agent behaviour in the global `~/.config/opencode/AGENTS.md`. This file should only describe this repo's source layout, stow workflow, repo-local commands, and validation expectations. Don't catalogue skills or commands here: skills self-document via their injected `description`, commands via their frontmatter and the generated docs reference. Keep only repo facts and routing those don't capture.

## Scope

- Make changes here (not in `~/.config/*` live paths directly).
- Treat private overlays as optional and separate (`~/.config/dotfiles-private`).
- When following `@` project references, look for the matching checkout under `~/repos` before editing. If it exists there, that is the correct source path to change.
- The standalone `context` and `notes` repositories are independent products. Dotfiles may install them and consume their public CLI/MCP interfaces, but must not add dotfiles-owned behaviour, analytics, environment variables, or integration contracts to those repositories. Keep observation and orchestration in dotfiles unless a change is independently justified by the standalone product itself.

## Private Repositories

- Optional private config drives per-user behaviour; shared code must not hardcode it. `dot-git-presets.yml` holds induction defaults. `dot-git.yml` holds repositories, browser selections, opt-in `links`, `pull_requests` and `issues` tracking, and `opencode_mcp` per-repository MCP and `opencode_skills` skill on and off overrides (rendered by `dot mcp sync` into Git-ignored `.opencode/opencode.jsonc`).
- `link-browser.desktop` is the default web browser and runs `dot link open`; `dot doctor` warns when it drifts.

## Key Paths

- Main entrypoint: `scripts/.local/bin/dot` (compiled binary from `dot/src/`)
- Source: `dot/` (Bun + Effect v4 CLI; excluded from stow)
- TypeScript tests: `dot/tests/` (excluded from stow; mostly Tear tests in `dot/tests/tear/`)
- Docs site: `docs/` (Blume, bun; excluded from stow; deploys to `dotfiles.timmo.dev`)
- Stow config: `.stowrc`
- Readme: `README.md` (slim pointer; links to the docs site, which is the canonical human documentation)
- OpenCode config source: `agents/.config/opencode/`
- Skills source: [`timmo001/skills`](https://github.com/timmo001/skills), cloned by `dot` to `~/.local/share/dot/skills` (detached at the latest `main`) and linked into `~/.agents/skills/`

## Tooling

- The whole project is driven by **mise**. The single root `mise.toml` pins the toolchain (`node`, `bun`) and defines every dev task, including the root `lint` task and project namespaces (`dot:*` and `docs:*`), plus `format`, `test` and `build`. Prefer `mise run <task>` (for example `mise run lint`, `mise run dot:build`, `mise run docs:check`, or `mise run dot:check`) as the canonical interface; `mise tasks` lists them.
- `mise.toml` is the source of truth for tool versions: without mise, still use the pinned versions and the commands each task wraps.
- The package manager and runtime is **bun** for every JS/TS package (`dot/` and `docs/`). Do not use npm, pnpm, or yarn for install, lockfile, or script commands. Use `bun install`, `bun add`, `bun update`, `bun run`, and `bunx` (or the `mise run` task wrappers).
- The tracked lockfile is `bun.lock` in each package (`dot/bun.lock`, `docs/bun.lock`); commit it after any dependency change. CI runs `bun install --frozen-lockfile` against it.
- Keep Renovate update grouping limited to standard presets except for the coordinated Effect runtime and OpenCode 2 packages in `renovate.json`. Keep Effect compiler tooling outside the runtime group.
- `tooling.yml` records the releases of the third-party tools the configuration, custom plugins, Code Mode `cli-tools` and `dot` code were last reviewed against; a newly wrapped third-party CLI gets an entry there; Upkeep's [`drift` job](https://upkeep.timmo.dev/running#drift) checks it for new releases. Record a review by setting `reviewed` in `tooling.yml` and pushing.

## OpenCode Assets

- Prefer UK spelling in human-written command names and prose; keep upstream names unchanged.
- `agents/.config/opencode/` is the shared OpenCode config source. Relative plugin imports from `lib/` must resolve before publication.
- Shared skills come from `timmo001/skills` `main` (see Key Paths); `dot up skills` refreshes and relinks them. `.agents/skills/` holds this repo's own skills (also linked from `.claude/skills`), and `dotfiles-skills/.agents/skills/` holds global skills tied to dotfiles paths or commands. Public `SKILL.md` files must satisfy the [Agent Skills](https://agentskills.io/specification) frontmatter rules.
- `herdr/.config/herdr/` stows the main Herdr config and selected plugin config; runtime state stays untracked.
- `dot agent sync` mirrors the private global AGENTS source into harness instruction files; `dot update` and `dot init` run it.
- Pin private OpenCode packages through the npm regex custom manager in `dotfiles-private/renovate.json`.
- Only add a command when it must force an agent profile or carry explicit authorisation (`/commit`, `/commit-push`). Everything else is a skill.

## Omarchy Host Overrides

- Hyprland config is the stowed `hypr/.config/hypr/` package, with host overrides under `hosts/$OMARCHY_HOST` selected by the `~/.config/hypr/host` symlink that `dot stow` maintains. Ghostty uses `config.$OMARCHY_HOST` the same way, and UWSM overrides live in `uwsm/.config/uwsm/env.d/90-dotfiles`.
- `dot stow` and `dot install` never unstow `hypr` first, so its symlinks can't vanish mid-reload and drop Hyprland into emergency mode. Keep that in `dot/src/commands/{Stow,Install}.ts`.
- Custom Omarchy shell plugin IDs, directories, QML `moduleName` values and IPC targets use the `timmo.` prefix. `omarchy-shell-quickshell` owns validation and restarts.
- If this layout changes, update this file and the owning skill.

## Stow Rules

- Repo root is a stow package root targeting `~/`.
- Anything at the repo root that shouldn't be stowed (top-level docs, tooling, new directories such as `docs/`) needs a `.stowrc` ignore.
- Apply packages with `dot stow` (or `dot update`, which refreshes stow), never GNU `stow` directly from the repo root: `dot` applies the adopt/no-folding flow and public-then-private ordering.

## Dot Command

`dot/` is the compiled CLI for the dotfiles manager, built with Bun and Effect v4 (`bun build --compile` to a single binary). It is excluded from stow via `--ignore=^/dot`; the binary outputs to `scripts/.local/bin/dot`, stowed to `~/.local/bin/dot`.

### Skills And Patterns

- Apply `effect` and `types-enforce-ts` when editing code under `dot/`.
- All exported functions, classes, interfaces, types, and interface members need JSDoc. Use single-line JSDoc for simple members and multi-line for complex behaviour. Effect service tags reference the underlying service interface via `{@link}`.
- Services use `Context.Service` with a static `layer` property. Use `Effect.fn("Name")` for effectful functions with arguments, and `Effect.gen` with `Effect.withSpan("Name")` for named zero-argument effects.
- Use `Clock.currentTimeMillis` for testable timestamps. Top-level execution uses `Effect.runPromise`.
- Logging: section headings in Title Case, uppercase labels (`[INFO]`, `[WARN]`, `[ERROR]`), sentence-case messages.
- Debug startup logging with `DOT_DEBUG=1 dot 2>/tmp/dot.log`; debug lines are prefixed with `[dot]`.

### Layout

`cli/spec.ts` defines typed arguments, flags, handlers, aliases, and subcommands; `index.ts` runs that tree with the shared Effect and Node layers. Bare `dot` and `dot --help` print root help. Commands use `Launcher`, `CommandExecutor`, and `OutputLog` for process and output handling.

### Command Changes

- When changing a command, alias, or flag: update `dot/src/cli/spec.ts`, rebuild with `mise run dot:build`, run `dot stow` to generate and apply completions, then regenerate the command reference with `mise run docs:gen:cli` (`docs/src/content/docs/dot/commands/` and `docs/dot-commands.json`; the `dot-build` workflow checks it is current).
- `dot update` compiles to a temporary path and atomically renames the result over the running binary to avoid `ETXTBSY`. Keep that behaviour when changing self-update code.
- Bounded external jobs use `ProcessRunner` through `dot run --timeout <duration> -- <command> [args...]`. Keep caller-specific arguments and permissions in the caller; the runner owns the deadline, signals, and process-group cleanup.
- Generated `dot` and `skill-maintenance` completions are ignored by Git. Public `dot stow`, `dot install` (including `dot init`), and `dot update` generate them before stowing. Keep hand-written completions tracked; use package-provided completions for external tools such as `context`.
- The Omarchy bar `shell.json` is generated by `dot/src/lib/omarchyShellConfig.ts`. Preserve `dot update`'s changed-file restart condition; `omarchy-shell-quickshell` owns lifecycle details.
- Dependency updates for this repository and the private overlay come from Upkeep's `deps` job, not from `dot`.
- A managed Omarchy plugin whose `omarchy-plugins.json` entry names a `repository` (GitHub `owner/repo`, tracked in private `dot-git.yml`) deploys from that checkout's remote default branch, so pushes need no commit here. Other managed plugins, including those added through `omarchy plugin add`, are Git submodules under `omarchy/.config/omarchy/plugins/`. `omarchy-plugins.json` owns their persistent bar placement. Add, update, and remove leave ordinary unstaged changes for review.
- A registry `path` deploys a plugin from a subfolder of its repository or submodule (`dot omarchy plugin add --path` for a submodule); `onlyHosts` limits an entry to the listed hosts in the generated layout.
- `dot stow` deploys managed plugins as validated real-file copies because Omarchy rejects symlinks inside plugin directories. A tracked repository's plugin is exported from the committed branch, never its working tree; for a submodule, build any required ignored executable in the source first. Changed live directories are backed up under the owning repo's `backup/omarchy-plugins/`; unchanged deployments are left in place.

## Documentation

`docs/` is the Blume site at `dotfiles.timmo.dev`: a short reference for what each major part is and why. Default to no docs update; `dotfiles-docs` owns when a page changes, and `docs/AGENTS.md` owns generated catalogues. `README.md` stays a slim pointer.

## Script Configuration Policy

- Non-trivial scripting goes in `dot/` (TypeScript and Effect), not Python or other languages. Plain shell is fine for simple wrappers.
- New config files read by `dot` use YAML (`Bun.YAML.parse` plus Schema). Leave existing JSON formats alone unless migrating them.
- Prefer explicit CLI flags over environment-variable toggles. Use environment variables only for standard process context, secrets, or existing compatibility shims.

## Testing

Personal dotfiles: don't aim for coverage and don't add tests. There is no regression suite: validate by building, typing, formatting and running the changed command. Don't grow `dot/tests` to mirror `dot/src` or invent happy-path coverage.

The exception is Tear tests in `dot/tests/tear/`: property tests (`*.test.ts`, run by `mise run dot:test`) and model tests (`*.tear.ts`, run by `mise run dot:tear`) that hunt for real bugs in locks, queues, races and edge cases. Add one when it targets a likely bug, keep each quick and small, and keep a model's state to what the code can't show. Each must have been seen to fail on a planted bug.

## Validation

- Run only the checks the change needs, and run them in parallel. Pick the narrowest tasks that cover the touched files and pass them to a single `mise run`, separated by `:::` (for example `mise run lint:yaml ::: lint:actions` after a workflow edit). Don't run aggregate tasks such as `check` to cover a narrow change.
- After changing `dot/`, format first (it writes files), then check:

  ```bash
  mise run dot:format
  mise run dot:check
  ```

- After changing OpenCode plugins, run `mise run lint:oxlint`; `dot:format` covers only `dot/`.

- Run the changed command's relevant help or behaviour check.
- `hk.pkl` runs the lint, `dot:typecheck` and `dot:format:check` tasks for changed file types on pre-push (hk's global hooks, installed by `dot update`). Run them by hand with `hk check`.
- Basic health check: `dot doctor`. `mise tasks` lists every task.
- MCP config sync: `dot mcp sync` renders every harness's MCP config from private `dotfiles-private/mcp.yml`; `dot update` runs it, and a manual sync needs `dot stow` after.

## Rollout

This repository pushes first, with a separate review after the push. The private overlay and `~/repos/skills` keep review before push; their own Rollout sections say how.

- Research only as far as the change needs, make it and run its checks. Then commit the session's own changes through `dot git commit`, leaving other sessions' work alone, push, and run the matching `dot up` stage below. There's no guided review or approval before the push, unless the user asks to see the change first.
- After the push, start a `reviewer` subagent on the pushed commits. It reads them for what they could break and may run checks, but edits nothing; the session then runs a light regression check of the affected suites (`testing`). Fix what it finds and push again, without another review unless the fixes were large.
- Say what landed and what the review found. A change paired with the overlay or skills pushes here straight away, unless this half breaks without theirs; then it waits until their part is approved.
- Don't ask whether to push. Make a sensible call, then say what you did and why.
- New branches, pull requests and releases still wait for the user to ask.

## Applying Changes

- When a change only takes effect on this machine through `dot up`, run the narrowest stage yourself once checks pass, without offering it: `dot up stow` (stow, completions, MCP sync), `dot up tools` (mise), `dot up plugins` (Pi, Plannotator and OpenCode plugins), `dot up herdr` (Herdr plugins and machines) or `dot agent sync` (agent instructions). These stages are headless and apply the local checkout, so they need no commit or push. `mise run dot:build` already installs a rebuilt `dot`.
- `dot up dotfiles` and `dot up skills` read the remote, so only run them after a push; on other machines they arrive through their own `dot up`.
- Leave `dot up agents`, which reloads running agents, and the full interactive `dot up` to the user.

## Updating From The Desktop Branch

`distro/arch-station` is Station's branch: the desktop branch with Station's own changes on top. It rebases onto `origin/distro/arch-omarchy-quattro`, and Upkeep's [`branch-drift` job](https://upkeep.timmo.dev/running#branch-drift) has an agent do it when the branch falls behind, following these steps.

1. Fetch, then rebase with `git rebase origin/distro/arch-omarchy-quattro` (enable `rerere` so repeat resolutions replay).
2. On a conflict, keep Station's change on top of the desktop's: take the desktop side, then reapply what Station's commit was for. Ask before dropping a Station change.
3. Check with `mise run dot:check`, and fix what the rebase broke in the commit it came from.

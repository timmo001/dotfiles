# Dotfiles Docs

The [dotfiles](https://github.com/timmo001/dotfiles) documentation site, built with Blume and Astro.

## Site

The site is available at <https://ubuntu-server.dotfiles.timmo.dev>. The desktop build publishes its own copy at <https://dotfiles.timmo.dev>.

## Site structure

The Guide tab opens the home page. The dot, Server, Agents and Development tabs each open a section's `index.mdx` in `src/content/docs/`. The Server tab covers remote Herdr sessions, their configuration and the changes from the desktop. `blume.config.ts` sets the tabs, sidebar and redirects.

Regenerate these pages from their sources rather than editing them by hand:

- `bun run gen:cli` reads `dot/src/cli/spec.ts` to write `src/content/docs/dot/commands/` (one page per top-level command and an index) and `dot-commands.json` (the sidebar groups). It also writes `src/content/docs/dot/agents.md` from `AgentTools.ts`.
- `bun run gen:opencode` writes `src/content/docs/agents/opencode/{commands,plugins}.md` from the server's OpenCode assets. Skills are catalogued in [timmo001/skills `SKILLS.md`](https://github.com/timmo001/skills/blob/main/SKILLS.md#skills-catalogue).
- `bun run gen:distro-diff` compares the server with the desktop in Git and writes `src/content/docs/server/changes.md`.

## Commands

All commands run from this `docs/` directory:

- `bun install`
- `bun run dev` (runs the generators first via `predev`)
- `bun run build`
- `bun run check`
- `bun run validate`
- `bun run preview`
- `bun run gen` (regenerate the dot and OpenCode references)
- `bun run gen:distro-diff` (refresh the server changes page)
- `bun run og` (regenerate the legacy shared Open Graph image)

## Deployment

The site deploys to Cloudflare Workers with Blume's Astro server bundle. Server output provides the hosted read-only MCP endpoint and Markdown content negotiation; Ask AI is disabled and no model binding or API key is required.

`alchemy.run.ts` is the Alchemy stack: one Worker per distro branch, picked by stage, built from what Blume writes to `dist/server/`. The Deploy docs workflow runs `mise run docs:deploy` on pushes to each distro branch with that branch's stage. Run `mise run docs:plan` (with `ALCHEMY_STAGE` for a stage other than `prod`) to see what a deploy would change.

# Dotfiles Docs

The [dotfiles](https://github.com/timmo001/dotfiles) documentation site, built with Blume and Astro.

## Site

The Cloud site is at <https://cloud.dotfiles.timmo.dev>. The [Ubuntu server](https://ubuntu-server.dotfiles.timmo.dev) and [desktop](https://dotfiles.timmo.dev) builds publish their own copies.

## Project Structure

Content lives in `src/content/docs/`. The Guide tab holds the home page and the other top-level pages. The dot, Claude Code and Agents tabs open `dot/index.mdx`, `claude/index.mdx` and `agents/index.mdx`. OpenCode sits under Agents. `blume.config.ts` sets the tabs, sidebar and redirects.

Regenerate these files rather than editing them by hand:

- `bun run gen:cli` writes `src/content/docs/dot/commands/` (one page per top-level command and an index), `dot-commands.json` (sidebar groups) and `src/content/docs/dot/agents.md` (agent tools).
- `bun run gen:opencode` writes `src/content/docs/agents/opencode/{commands,plugins}.md` from the OpenCode assets. Skills are catalogued in [timmo001/skills `SKILLS.md`](https://github.com/timmo001/skills/blob/main/SKILLS.md#skills-catalogue).
- `bun run gen:distro-diff` writes `src/content/docs/changes.md` from the difference between Cloud and its last shared commit with the desktop. The Distro diff workflow refreshes it on push.

## Commands

All commands run from this `docs/` directory:

- `bun install`
- `bun run dev` (runs the generators first via `predev`)
- `bun run build`
- `bun run check`
- `bun run validate`
- `bun run preview`
- `bun run gen` (regenerate the generated reference pages)
- `bun run og` (regenerate the legacy shared Open Graph image)

## Deployment

The site deploys to Cloudflare Workers with Blume's Astro server bundle. Server output provides the hosted read-only MCP endpoint and Markdown content negotiation; Ask AI is disabled and no model binding or API key is required.

`alchemy.run.ts` is the Alchemy stack: one Worker per distro branch, picked by stage, built from what Blume writes to `dist/server/`. The Deploy docs workflow runs `mise run docs:deploy` on pushes to each distro branch with that branch's stage. Run `mise run docs:plan` (with `ALCHEMY_STAGE` for a stage other than `prod`) to see what a deploy would change.

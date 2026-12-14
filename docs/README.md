# Station docs

The [dotfiles](https://github.com/timmo001/dotfiles) documentation site, built with Blume and Astro.

## Site

The site is available at <https://arch-station.dotfiles.timmo.dev>. The Guide links to the four other tabs: dot, Station, Agents and Development. Each has a landing page with cards linking to its topics.

## Project structure

Content lives in `src/content/docs/`. File names set the routes and `blume.config.ts` sets the tabs, sidebar and redirects. Regenerate these pages from source rather than editing them:

- `src/content/docs/dot/commands/` and `dot-commands.json`: a page per top-level command, its index and their sidebar groups, generated from `dot/src/cli/spec.ts` by `bun run gen:cli`, which also writes `src/content/docs/dot/agents.md`.
- `src/content/docs/agents/opencode/{commands,plugins}.md`: generated from the OpenCode assets by `bun run gen:opencode`. Skills are catalogued in [timmo001/skills `SKILLS.md`](https://github.com/timmo001/skills/blob/main/SKILLS.md#skills-catalogue).
- `src/content/docs/station/changes.md`: `bun run gen:distro-diff` compares Station with the desktop branch from their last shared commit.

## Commands

All commands run from this `docs/` directory:

- `bun install`
- `bun run dev` (runs the generators first via `predev`)
- `bun run build`
- `bun run check`
- `bun run validate`
- `bun run preview`
- `bun run gen` (regenerate the generated reference pages)
- `bun run gen:distro-diff` (refresh Station's comparison after the other generators)
- `bun run og` (regenerate the legacy shared Open Graph image)

## Deployment

The site deploys to Cloudflare Workers with Blume's Astro server bundle. Server output provides the hosted read-only MCP endpoint and Markdown content negotiation; Ask AI is disabled and no model binding or API key is required.

`alchemy.run.ts` is the Alchemy stack: one Worker per distro branch, picked by stage, built from what Blume writes to `dist/server/`. The Deploy docs workflow runs `mise run docs:deploy` on pushes to each distro branch with that branch's stage. Run `ALCHEMY_STAGE=arch-station mise run docs:plan` to see what a Station deploy would change.

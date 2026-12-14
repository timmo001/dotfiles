# Dotfiles docs

The [dotfiles](https://github.com/timmo001/dotfiles) documentation site, built with Blume and Astro.

## Site

The OpenCode app site is at <https://opencode-app.dotfiles.timmo.dev>. The [Ubuntu server](https://ubuntu-server.dotfiles.timmo.dev/) and [desktop](https://dotfiles.timmo.dev/) have their own sites.

## Project structure

Content lives in `src/content/docs/`. The Guide home page links to the dot, OpenCode app, Agents and Development sections. Each has a tab, a landing page and a flat sidebar in `blume.config.ts`. File names set the routes. Regenerate these pages rather than editing them by hand:

- `src/content/docs/dot/commands/` and `dot-commands.json`: a page per top-level command, the index and sidebar groups, generated from `dot/src/cli/spec.ts` by `bun run gen:cli`, which also writes `src/content/docs/dot/agents.md`.
- `src/content/docs/agents/opencode/{commands,plugins}.md`: generated from the OpenCode assets by `bun run gen:opencode`. Skills are catalogued in [timmo001/skills `SKILLS.md`](https://github.com/timmo001/skills/blob/main/SKILLS.md#skills-catalogue).
- `src/content/docs/app/changes.md`: the comparison with the desktop, generated from Git by `bun run gen:distro-diff`.

## Commands

All commands run from this `docs/` directory:

- `bun install`
- `bun run dev` (runs the generators first via `predev`)
- `bun run build`
- `bun run check`
- `bun run validate`
- `bun run preview`
- `bun run gen` (regenerate the dot and OpenCode references)
- `bun run gen:distro-diff` (refresh the app comparison)
- `bun run og` (regenerate the legacy shared Open Graph image)

## Deployment

The site deploys to Cloudflare Workers with Blume's Astro server bundle. Server output provides the hosted read-only MCP endpoint and Markdown content negotiation; Ask AI is disabled and no model binding or API key is required.

`alchemy.run.ts` is the Alchemy stack: one Worker per distro branch, picked by stage, built from what Blume writes to `dist/server/`. The Deploy docs workflow runs `mise run docs:deploy` on pushes to each distro branch with that branch's stage. Run `mise run docs:plan` (with `ALCHEMY_STAGE` for a stage other than `prod`) to see what a deploy would change.

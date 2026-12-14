---
name: dotfiles-docs
description: Author and maintain Station's Blume docs site (docs/, arch-station.dotfiles.timmo.dev). Use when editing or pruning docs pages, blume.config.ts navigation, README docs links or docs/AGENTS.md, or deciding whether a change needs a docs edit.
metadata:
  author: timmo001
---

# Dotfiles docs

Repo-local contract for `docs/` (Blume site at `arch-station.dotfiles.timmo.dev`). Reinforces the Documentation section in repo-root `AGENTS.md`; does not replace `docs/AGENTS.md` toolchain notes.

Load this whenever the work touches hand-written documentation in this repository. Pair with `maintain-docs` when catching docs up to code; this skill owns the local density and privacy rules that flow must follow here.

## Purpose

Short personal reference: what each major part of **these** dotfiles is, and why it exists. Not a product manual, install guide for others, or catalogue of every binding, flag, quirk, or script.

## When to edit

1. **Default: no hand-written update.** Ordinary behaviour changes do not need a page edit.
2. **Update a hand-written page only when a whole section's purpose changes** (major area added, removed, or renamed), not when an implementation detail changes.
3. **Do not add a page** for every new script, binding, layout, app, or one-off tool.
4. **Bare pages:** fill with unique local customisations when a section would otherwise be empty, without expanding into keybindings, close-first rules, edge cases, or runbooks that already live in source or `--help`.
5. **Done when:** the page states what-and-why for this setup, links upstream for product behaviour, and stays short.

## Upstream vs local

- Do **not** rewrite upstream product manuals (Herdr, Hyprland, Ghostty, Omarchy, OpenCode, Quickshell, etc.).
- Link to official docs for product behaviour; document only local customisations, package layout, and how this repo wires them.
- Name external applications with an upstream link. Use plain Markdown links (`[Name](https://example.com)`); `markdown.externalLinks` opens them in a new tab, so do not write HTML anchors.

## Private overlay

- Do **not** document private overlay apps, plugins, or config by name or personal detail.
- Broad wording only (for example: "a private overlay can add or override plugins").
- Exception: plain display output names (`HDMI-A-2`, `eDP-1`, `DP-1`) are fine.

## Generated catalogues

- Stay generated; never hand-edit:
  - `docs/src/content/docs/dot/commands/` (a page per top-level command and the `index.mdx` that groups them) and `docs/dot-commands.json` (their sidebar groups) ← `dot/src/cli/spec.ts`. A new top-level command needs a group in the map in `docs/scripts/generate-cli-reference.ts`, or the generator fails.
  - `docs/src/content/docs/dot/agents.md` ← `dot/src/commands/AgentTools.ts`
  - `docs/src/content/docs/agents/opencode/{commands,plugins}.md` ← OpenCode assets
  - `docs/src/content/docs/station/changes.md` ← the diff from the desktop merge base, via `mise run docs:gen:distro-diff` after the other generators
- Shared skills are catalogued in [timmo001/skills](https://github.com/timmo001/skills/blob/main/SKILLS.md#skills-catalogue) (`SKILLS.md`). Document them on `/agents/skills` (link the catalogue, then list repo-local `.agents/skills/` only). Do not ship or regenerate `reference/skills`.
- After that link, optionally list **repo-local** skills under `.agents/skills/` only (name + short role from each `SKILL.md` description). Do not catalogue the shared skills or `dotfiles-skills/` there.
- After OpenCode or `dot` sources change: `mise run docs:gen` and commit the result.
- Station has no Cursor page. Link desktop-only topics through `/distros`.
- `README.md` stays a slim pointer to the docs site.
- Each `distro/*` branch publishes its own docs site. Follow `docs/AGENTS.md` (Distro Sites) when adding a distro or editing `distros.ts`, `current-distro.ts` or `alchemy.run.ts`.

## Sections and pages

The site follows [Groundwork's docs](https://groundwork.timmo.dev) layout. Keep `blume.config.ts`, the home page, each section's landing page and the README docs map aligned with it:

- **A tab per section** in `navigation.tabs`: Guide (`/`: the home page, getting started, configuration, stow, distros), dot (`/dot`), Station (`/station`), Agents (`/agents`) and Development (`/development`). Under a tab the sidebar shows only that section's groups, so a section's name is never stacked over its groups' names.
- **Each section is a sidebar group with a `root`** (its `index.mdx` landing page) that matches the tab's path. Groups inside it are flat, never `display: "group"`: folding groups put a link inside a `<summary>`, which axe fails.
- **The home page is the hub**: a heading per section linking its landing page, each with `<PageCards paths={[...]} />` for its main pages. A landing page opens with a short intro and cards for its pages, grouped under task headings rather than one long list.
- **A page per topic.** Split a page that grows several distinct topics into a folder with an `index.mdx` (it keeps the old route), and add `<MovedSections sections={{ anchor: "/new/page" }} />` to the index so old `#anchor` links still land. A page that moves to a new route gets a `redirects` entry in `blume.config.ts`.
- **Every page has a one-line `description`** saying what the reader gets from it (cards show it), and `search.keywords` as a block list of terms not already in its title.
- Station covers screens, system settings, Herdr, Ghostty and the changes from the desktop. OpenCode lives under `/agents/opencode/*` with Pi and skills beside it. Development holds Home Assistant and its pitchfork config. Machine-readable docs URLs live on the home page.

## Voice and shape

- Prefer short sections with a blurb and/or a table.
- Spell out opaque jargon and abbreviations (for example write "mouse acceleration profile", not a bare acronym readers must decode).
- Prefer UK spelling in human-written docs prose; keep upstream product names unchanged.
- Include a personal-setup caution where install or cloning is discussed: this repo is for reference; wholesale installation on other machines is not recommended.

## Station pages

Keep the TV sessions and the always-on server separate. Link to `/dot/commands/screen` for flags and examples. The CLI still includes desktop helpers, so check what Station stows before describing a desktop feature here.

## Verify

After hand-written docs edits that should ship: `mise run docs:check` (or the narrower validate/build tasks in `docs/AGENTS.md`). Report drift on generated pages rather than patching them by hand.

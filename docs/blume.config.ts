import { docsConfig } from '@timmo001/docs-kit/blume';
import { defineConfig } from 'blume';
import { currentDistro } from './current-distro';
import dotCommandGroups from './dot-commands.json';
import { distroById, distroSelector } from './distros';

const distro = distroById(currentDistro);

export default defineConfig(
  docsConfig({
    title: 'Dotfiles',
    description: 'An always-on Arch server that doubles as a TV games console, with a shared OpenCode setup.',
    site: distro.site,
    github: {
      owner: 'timmo001',
      repo: 'dotfiles',
      branch: distro.branch,
    },
    // The repository doesn't cut releases, so there's no changelog to read
    releases: false,
    search: {
      // Commands and their flags are mostly in code
      indexing: { includeCodeBlocks: true },
      popular: [
        { href: '/getting-started', icon: 'rocket', label: 'Getting started' },
        { href: '/dot/commands', icon: 'terminal', label: 'Commands' },
        { href: '/dot/commands/up', icon: 'refresh-cw', label: 'dot up' },
        { href: '/station/screens', icon: 'monitor', label: 'TV and screen modes' },
        { href: '/agents/opencode', icon: 'bot', label: 'OpenCode' },
        { href: '/development/home-assistant', icon: 'house', label: 'Home Assistant' },
      ],
    },
    navigation: {
      selectors: [distroSelector(distro)],
      // A tab per section. Under a tab the sidebar shows only that section's
      // groups, matched on the tab's path, so a section's name is never
      // stacked over its groups' names; Guide shows the pages under no tab
      tabs: [
        { label: 'Guide', path: '/' },
        { label: 'dot', path: '/dot' },
        { label: 'Station', path: '/station' },
        { label: 'Agents', path: '/agents' },
        { label: 'Development', path: '/development' },
      ],
      sidebar: {
        // Flat groups: Blume's folding `group` display puts each group's
        // link inside the <summary> that folds it, which axe fails as
        // nested controls
        items: [
          '/',
          '/getting-started',
          '/configuration',
          '/stow',
          '/distros',
          {
            label: 'dot',
            root: '/dot',
            // The command groups are written by `mise run docs:gen:cli`
            items: ['/dot/commands', '/dot/agents', ...dotCommandGroups],
          },
          {
            label: 'Station',
            root: '/station',
            items: [
              '/station/screens',
              '/station/system',
              '/station/herdr',
              '/station/herdr/mods',
              '/station/ghostty',
              '/station/changes',
            ],
          },
          {
            label: 'Agents',
            root: '/agents',
            items: [
              '/agents/skills',
              '/agents/pi',
              {
                label: 'OpenCode',
                root: '/agents/opencode',
                items: ['/agents/opencode/setup', '/agents/opencode/commands', '/agents/opencode/plugins'],
              },
            ],
          },
          {
            label: 'Development',
            root: '/development',
            items: [
              {
                label: 'Home Assistant',
                root: '/development/home-assistant',
                items: [
                  '/development/home-assistant/commands',
                  '/development/home-assistant/behaviour',
                  '/development/home-assistant/worktrees',
                  '/development/home-assistant/proxy',
                  '/development/home-assistant/pitchfork',
                  '/development/home-assistant/pitchfork/core',
                  '/development/home-assistant/pitchfork/frontend',
                  '/development/home-assistant/pitchfork/worktrees',
                  '/development/home-assistant/dot-config',
                ],
              },
            ],
          },
        ],
      },
    },
    redirects: [
      // Each section's overview became its landing page
      { from: '/dot/overview', to: '/dot', status: 301 },
      { from: '/station/overview', to: '/station', status: 301 },
      { from: '/agents/overview', to: '/agents', status: 301 },
      { from: '/agents/opencode/overview', to: '/agents/opencode', status: 301 },
      { from: '/opencode', to: '/agents/opencode', status: 301 },
      { from: '/opencode/overview', to: '/agents/opencode', status: 301 },
      { from: '/opencode/agents', to: '/agents/opencode', status: 301 },
      { from: '/opencode/profiles', to: '/agents/opencode', status: 301 },
      { from: '/agents/opencode/agents', to: '/agents/opencode', status: 301 },
      { from: '/opencode/commands', to: '/agents/opencode/commands', status: 301 },
      { from: '/opencode/plugins', to: '/agents/opencode/plugins', status: 301 },
      { from: '/reference/agents', to: '/agents/opencode', status: 301 },
      { from: '/reference/commands', to: '/agents/opencode/commands', status: 301 },
      { from: '/reference/plugins', to: '/agents/opencode/plugins', status: 301 },
      { from: '/other-agents/pi', to: '/agents/pi', status: 301 },
      { from: '/other-agents/cursor', to: '/distros', status: 301 },
      { from: '/other-agents/agents-llms', to: '/', status: 301 },
      { from: '/agents/agents-llms', to: '/', status: 301 },
      { from: '/pi', to: '/agents/pi', status: 301 },
      { from: '/cursor', to: '/distros', status: 301 },
      { from: '/agents/cursor', to: '/distros', status: 301 },
      { from: '/agents-llms', to: '/', status: 301 },
      { from: '/ghostty', to: '/station/ghostty', status: 301 },
      { from: '/desktop/ghostty', to: '/station/ghostty', status: 301 },
      { from: '/herdr', to: '/station/herdr', status: 301 },
      { from: '/desktop/herdr', to: '/station/herdr', status: 301 },
      { from: '/hyprland', to: '/distros', status: 301 },
      { from: '/uwsm', to: '/distros', status: 301 },
      { from: '/omarchy-shell', to: '/distros', status: 301 },
      { from: '/desktop/hyprland', to: '/distros', status: 301 },
      { from: '/desktop/uwsm', to: '/distros', status: 301 },
      { from: '/desktop/omarchy-shell', to: '/distros', status: 301 },
    ],
    seo: {
      og: {
        palette: {
          accent: '#d97706',
          background: '#18181b',
          border: '#3f3f46',
          foreground: '#fafafa',
          muted: '#a1a1aa',
        },
      },
    },
  }),
);

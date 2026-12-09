import { docsConfig } from '@timmo001/docs-kit/blume';
import { defineConfig } from 'blume';
import { currentDistro } from './current-distro';
import { distroById, distroSelector } from './distros';

const distro = distroById(currentDistro);

export default defineConfig(
  docsConfig({
    title: 'Dotfiles',
    description: 'The OpenCode app container on Home Assistant, set up with my dotfiles.',
    site: distro.site,
    github: {
      owner: 'timmo001',
      repo: 'dotfiles',
      branch: distro.branch,
    },
    navigation: {
      selectors: [distroSelector(distro)],
      sidebar: [
        '/',
        '/getting-started',
        '/configuration',
        '/distros',
        {
          label: 'dot',
          items: [
            '/dot/overview',
            '/dot/commands',
            '/dot/agents',
          ],
        },
        {
          label: 'App',
          items: [
            '/app/overview',
            '/server/changes',
          ],
        },
        '/stow',
        {
          label: 'Development',
          items: [
            '/development/home-assistant',
          ],
        },
        {
          label: 'Agents',
          items: [
            '/agents/overview',
            '/agents/skills',
          ],
        },
        {
          label: 'OpenCode',
          display: 'group',
          collapsed: false,
          items: [
            '/agents/opencode/overview',
            '/agents/opencode/commands',
            '/agents/opencode/plugins',
          ],
        },
      ],
    },
    redirects: [
      { from: '/dot', to: '/dot/overview', status: 301 },
      { from: '/agents', to: '/agents/overview', status: 301 },
      { from: '/opencode', to: '/agents/opencode/overview', status: 301 },
      { from: '/opencode/overview', to: '/agents/opencode/overview', status: 301 },
      { from: '/opencode/agents', to: '/agents/opencode/overview', status: 301 },
      { from: '/opencode/profiles', to: '/agents/opencode/overview', status: 301 },
      { from: '/agents/opencode/agents', to: '/agents/opencode/overview', status: 301 },
      { from: '/opencode/commands', to: '/agents/opencode/commands', status: 301 },
      { from: '/opencode/plugins', to: '/agents/opencode/plugins', status: 301 },
      { from: '/reference/agents', to: '/agents/opencode/overview', status: 301 },
      { from: '/reference/commands', to: '/agents/opencode/commands', status: 301 },
      { from: '/reference/plugins', to: '/agents/opencode/plugins', status: 301 },
      { from: '/other-agents/pi', to: '/agents/overview', status: 301 },
      { from: '/other-agents/cursor', to: '/distros', status: 301 },
      { from: '/other-agents/agents-llms', to: '/', status: 301 },
      { from: '/agents/agents-llms', to: '/', status: 301 },
      { from: '/pi', to: '/agents/overview', status: 301 },
      { from: '/cursor', to: '/distros', status: 301 },
      { from: '/agents/cursor', to: '/distros', status: 301 },
      { from: '/server', to: '/app/overview', status: 301 },
      { from: '/server/overview', to: '/app/overview', status: 301 },
      { from: '/server/herdr', to: '/app/overview', status: 301 },
      { from: '/agents/pi', to: '/agents/overview', status: 301 },
      { from: '/agents-llms', to: '/', status: 301 },
      // Desktop pages only exist on the desktop build; the Distros page links there.
      { from: '/hyprland', to: '/distros', status: 301 },
      { from: '/ghostty', to: '/distros', status: 301 },
      { from: '/uwsm', to: '/distros', status: 301 },
      { from: '/omarchy-shell', to: '/distros', status: 301 },
      { from: '/desktop/hyprland', to: '/distros', status: 301 },
      { from: '/desktop/ghostty', to: '/distros', status: 301 },
      { from: '/desktop/uwsm', to: '/distros', status: 301 },
      { from: '/desktop/omarchy-shell', to: '/distros', status: 301 },
      { from: '/herdr', to: '/app/overview', status: 301 },
      { from: '/desktop/herdr', to: '/app/overview', status: 301 },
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

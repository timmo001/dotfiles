// Generates the command reference from the executable Effect command tree.
import { Effect } from 'effect';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { commandDocs, commandHelp, dotCommand } from '../../dot/src/cli/spec.ts';
import { agentToolManifest } from '../../dot/src/commands/AgentTools.ts';
import { checking, removeGenerated, writeGenerated } from './generated-files.ts';

type AnyCommand = (typeof dotCommand.subcommands)[number]['commands'][number];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const commandsDir = path.join(root, 'src/content/docs/dot/commands');
const generated =
  'Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand.';
const groupMap = {
  Setup: [
    'init',
    'install',
    'up',
    'stow',
    'clean',
    'setup',
    'secrets',
    'completions',
    'doctor',
    'help',
  ],
  Repositories: ['git', 'repo', 'pr', 'private', 'app-written', 'homeassistant'],
  Desktop: [
    'omarchy',
    'reload',
    'workspace',
    'launch',
    'link',
    'overlay',
    'hdr',
    'game',
    'macropad',
    'screen',
  ],
  Agents: ['agent', 'mcp', 'skills', 'session', 'plannotator', 'herdr'],
  Machine: [
    'status',
    'updates',
    'daemon',
    'services',
    'run',
    'http',
    'snapshot',
    'backup',
    'firewall',
    'fans',
    'tunnel',
    'station',
    'work-time',
    'cloud',
  ],
};

const code = (text: string) => `\`${text}\``;
// Blume reads `{{ ... }}` in prose as a template tag, so show it as code
const prose = (text: string) => text.replace(/\{\{.*?\}\}/g, (tag) => code(tag));
const route = (name: string) => `/dot/commands/${name}`;
const shortDescription = (command: AnyCommand) =>
  command.shortDescription ?? command.description ?? '';
const keywords = (words: Iterable<string>) => [
  'search:',
  '  keywords:',
  ...Array.from(words, (word) => `    - ${word}`),
];

function anchor(title: string, used: Set<string>) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, '')
    .replaceAll(' ', '-');
  let id = slug;
  for (let i = 1; used.has(id); i++) id = `${slug}-${i}`;
  used.add(id);
  return id;
}

function optionValue(option: { readonly _tag: string; readonly value?: string }): string {
  return option._tag === 'Some' ? (option.value ?? '') : '';
}

function renderCommand(command: AnyCommand, parent: readonly string[]) {
  const lines: string[] = [];
  const push = (line = '') => lines.push(line);
  const help = commandHelp(command, ['dot', ...parent, command.name]);
  const docs = commandDocs(command);
  if (command.alias) {
    push(`Aliases: ${code(`dot ${[...parent, command.alias].join(' ')}`)}`);
    push();
  }
  push(shortDescription(command));
  push();
  push('```text');
  push(help.usage);
  push('```');
  push();
  const description = docs?.description ?? command.description;
  if (description && description !== command.shortDescription) {
    push(prose(description));
    push();
  }
  if (docs?.modes?.length) {
    push('**Modes**');
    push();
    push('```text');
    for (const mode of docs.modes) push(mode);
    push('```');
    push();
  }
  const flags = [...help.flags, ...(help.globalFlags ?? [])];
  if (flags.length > 0) {
    push('**Options**');
    push();
    push('| Option | Description |');
    push('| --- | --- |');
    for (const flag of flags) {
      const names = [flag.name, ...flag.aliases].map((name) => code(name.startsWith('-') ? name : `--${name}`)).join(' ');
      push(`| ${names}${flag.type === 'boolean' ? '' : ` ${code(`<${flag.type}>`)}`} | ${optionValue(flag.description)} |`);
    }
    push();
  }
  if (help.args?.length) {
    push('**Arguments**');
    push();
    push('| Argument | Description |');
    push('| --- | --- |');
    for (const argument of help.args) push(`| ${code(`<${argument.name}>`)} | ${optionValue(argument.description) || argument.name} |`);
    push();
  }
  for (const section of docs?.sections ?? []) {
    push(`**${section.title}**`);
    push();
    push('```text');
    for (const line of section.lines) push(line);
    push('```');
    push();
  }
  if (command.examples.length > 0) {
    push('**Examples**');
    push();
    push('```bash');
    for (const example of command.examples) push(example.command);
    push('```');
    push();
  }
  return lines;
}

const commands = dotCommand.subcommands.flatMap((group) => group.commands);
const grouped = new Set(Object.values(groupMap).flat());
const summaries = new Map<string, string>();
for (const command of commands) {
  if (!grouped.has(command.name)) {
    throw new Error(
      `Add '${command.name}' to the group map in docs/scripts/generate-cli-reference.ts`,
    );
  }
  const [sentence] = shortDescription(command).split(/(?<=[.!?])\s+|\n/, 1);
  summaries.set(command.name, sentence);
}

if (!checking) await mkdir(commandsDir, { recursive: true });
for (const entry of await readdir(commandsDir, { withFileTypes: true })) {
  if (
    entry.isFile() &&
    entry.name.endsWith('.md') &&
    !summaries.has(path.basename(entry.name, '.md'))
  ) {
    await removeGenerated(path.join(commandsDir, entry.name));
  }
}

// Keep the old tree order for collisions, but start a fresh set of headings on each page.
const oldAnchors = new Set<string>();
const sections = new Map<string, string>();
for (const command of commands) {
  const name = command.name;
  const words = new Set([name]);
  if (command.alias) words.add(command.alias);
  const pageAnchors = new Set<string>();
  const body = renderCommand(command, []);
  sections.set(anchor(`dot ${name}`, oldAnchors), route(name));

  function renderChildren(parent: AnyCommand, parentPath: string[]): void {
    for (const child of parent.subcommands.flatMap((group) => group.commands)) {
      if (commandDocs(child)?.internal) continue;
      const childPath = [...parentPath, child.name];
      const keyword = childPath.join(' ');
      words.add(keyword);
      const title = `dot ${keyword}`;
      sections.set(anchor(title, oldAnchors), `${route(name)}#${anchor(title, pageAnchors)}`);
      body.push(
        `${'#'.repeat(Math.min(childPath.length, 4))} ${code(title)}`,
        '',
        ...renderCommand(child, parentPath),
      );
      renderChildren(child, childPath);
    }
  }
  renderChildren(command, [name]);

  const page = [
    '---',
    `title: dot ${name}`,
    `description: ${JSON.stringify(summaries.get(name))}`,
    'sidebar:',
    `  label: ${name}`,
    ...keywords(words),
    '---',
    '',
    `<!-- ${generated} -->`,
    '',
    ...body,
  ];
  await writeGenerated(
    path.join(commandsDir, `${name}.md`),
    `${page
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd()}\n`,
  );
}

const index = [
  '---',
  'title: Commands',
  'description: Every dot command, alias, flag and example, generated from the CLI command tree.',
  ...keywords(['command reference', 'cli', 'flags', 'options', 'aliases', 'usage']),
  '---',
  '',
  `{/* ${generated} */}`,
  '',
  'Every `dot` command, generated from the same Effect command tree that powers parsing, help and shell completions.',
  '',
];
const sidebar = [];
for (const [label, names] of Object.entries(groupMap)) {
  const items = [];
  for (const name of names) {
    const summary = summaries.get(name);
    if (summary === undefined) continue;
    if (!items.length) index.push(`## ${label}`, '', '| Command | What it does |', '| --- | --- |');
    items.push(route(name));
    const cell = summary.replace(/[{}<>|]/g, (char) => `&#${char.charCodeAt(0)};`);
    index.push(`| [${code(`dot ${name}`)}](${route(name)}) | ${cell} |`);
  }
  if (items.length) {
    sidebar.push({ label, items });
    index.push('');
  }
}
const moved = Object.fromEntries([...oldAnchors].sort().map((id) => [id, sections.get(id)]));
index.push(`<MovedSections sections={${JSON.stringify(moved, null, 2)}} />`);

await writeGenerated(path.join(commandsDir, 'index.mdx'), `${index.join('\n')}\n`);
await writeGenerated(path.join(root, 'dot-commands.json'), `${JSON.stringify(sidebar, null, 2)}\n`);
if (!checking) {
  console.log(
    `Wrote ${commands.length} command pages, the index with ${sections.size} moved sections and dot-commands.json`,
  );
}

const agentsFile = path.join(root, 'src/content/docs/dot/agents.md');
const { tools } = Effect.runSync(agentToolManifest);
const access = (tool: (typeof tools)[number]) =>
  tool.jobOnly ? 'Job only' : tool.alwaysAsk ? 'Write, always asks' : tool.access === 'read' ? 'Read' : 'Write';
const mcp = (tool: (typeof tools)[number]) =>
  tool.jobOnly ? 'Left out' : tool.alwaysAsk ? 'Destructive' : tool.access === 'read' ? 'Read-only' : 'Tool';

const agents = [
  '---',
  'title: Agent tools',
  "description: \"dot's agent surface: Code Mode tools, the MCP server, the skills and every operation with its access.\"",
  ...keywords(['code mode', 'mcp', 'agent tools', 'permissions', 'jobs', 'skills']),
  '---',
  '',
  '<!-- Generated from dot/src/commands/AgentTools.ts by `mise run docs:gen:cli`. Do not edit by hand. -->',
  '',
  'Agents reach `dot` three ways, all from the same command tree. Try Code Mode first, then MCP, then the CLI with `--json`.',
  '',
  '| Surface | What it is |',
  '| --- | --- |',
  '| Code Mode | `dot agent tools --json`, read by the OpenCode `cli-tools` plugin as the `dot` namespace |',
  '| MCP | `dot mcp`, a stdio server with the same tools; job-only ones are left out |',
  '| Skills | The `dot-*` skills in `dotfiles-skills/`, published through `skills.sh.json` |',
  '',
  'Install the skills with the [Skills CLI](https://skills.sh):',
  '',
  '```bash',
  'npx skills add timmo001/dotfiles',
  '```',
  '',
  'Add the MCP server to a harness as a stdio server running `dot mcp`.',
  '',
  '## Operations',
  '',
  'Write tools ask before they run unless a permission rule allows them. Tools that always ask never save an "always" answer. Job-only tools run through the `jobs` namespace, since they take longer than a tool call should.',
  '',
  '| Tool | Command | Access | MCP |',
  '| --- | --- | --- | --- |',
  ...tools.map(
    (tool) =>
      `| ${code(tool.name)} | ${code(`dot ${tool.argv.join(' ')}`)} | ${access(tool)} | ${mcp(tool)} |`,
  ),
];

await writeGenerated(agentsFile, `${agents.join('\n')}\n`);
if (!checking) console.log(`Wrote ${path.relative(root, agentsFile)}`);

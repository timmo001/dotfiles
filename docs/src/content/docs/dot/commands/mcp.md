---
title: dot mcp
description: "Serve dot's agent tools over MCP, or manage agent MCP server configs"
sidebar:
  label: mcp
search:
  keywords:
    - mcp
    - mcp sync
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Serve dot's agent tools over MCP, or manage agent MCP server configs

```text
dot mcp <subcommand> [flags]
```

With no subcommand, serve the commands from dot agent tools as MCP tools on stdio. Read commands are read-only tools, commands that always ask in Code Mode are marked destructive, and job-only commands are left out. Each call runs the dot command and returns its exit code, output (parsed JSON for --json commands) and stderr.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot mcp
dot mcp sync
```

## `dot mcp sync`

Regenerate MCP configs for all harnesses from the spec

```text
dot mcp sync [flags]
```

Regenerate each active harness's native MCP config from the private spec (mcp.yml). Repository opencode_mcp maps in dot-git.yml turn named servers on (true) or off (false) for that checkout using generated, Git-ignored .opencode/opencode.jsonc files; unlisted servers keep their mcp.yml default. Repository opencode_skills maps allow (true) or deny (false) named skills in the same file, so skills denied globally can be listed only where they are useful. Removing every override removes the generated config. Existing unowned or tracked configs are preserved and reported as conflicts. Global configs are written into the stowed private source tree; run dot stow after. Claude Code's user scope is updated through the claude CLI instead of a file. Some agent harnesses are documented stubs and are not written.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot mcp sync
```

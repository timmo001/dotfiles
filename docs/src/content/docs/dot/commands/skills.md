---
title: dot skills
description: "Maintain imported agent skills"
sidebar:
  label: skills
search:
  keywords:
    - skills
    - skills validate
    - skills import
    - skills updates
    - skills check
    - skills consumers
    - skills consumers add
    - skills consumers remove
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Maintain imported agent skills

```text
dot skills <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot skills validate`

Validate the standalone skills repository

```text
dot skills validate [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot skills import`

Import or refresh a reviewed skill snapshot

```text
dot skills import [flags] <name>
```

**Options**

| Option | Description |
| --- | --- |
| `--apply` | Apply a clean imported snapshot |
| `--metadata-only` | Materialise metadata only |
| `--reviewed-sha` `<string>` | Set the reviewed upstream SHA |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<name>` | Imported skill name |

## `dot skills updates`

Check/apply imported skill updates

```text
dot skills updates [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--check` | Check only |
| `--update` | Apply clean updates |
| `--json` | Report as JSON |
| `--skill` `<string>` | Limit to one skill |
| `--no-commit` | Apply without committing |
| `--skip-review` | Skip local-edit review |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot skills updates --json
dot skills updates --update --skill agentic-workflows --no-commit
```

## `dot skills check`

Check adapted imports against upstream

```text
dot skills check [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--open-opencode` | Attempt OpenCode analysis |
| `--diff-origin` | Diff against upstream origins |
| `--skill` `<string>` | Check one skill |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot skills check --skill agentic-workflows
```

## `dot skills consumers`

Manage repositories that receive shared skill copies

```text
dot skills consumers <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot skills consumers add`

Share skills with a repository through consumers.yml, push the change and install them there straight away

```text
dot skills consumers add [flags] <skill...>
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | owner/name of the consumer repository (default: the current directory's GitHub repository) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<skill>` | Skills to share with the repository |

**Examples**

```bash
dot skills consumers add code-review testing
dot skills consumers add --repo timmo001/ha-bridge writing-style
```

### `dot skills consumers remove`

Stop sharing skills with a repository through consumers.yml, push the change and remove the copies there straight away. Dropping the last skill, or --all, also drops its entry.

```text
dot skills consumers remove [flags] [<skill...>]
```

**Options**

| Option | Description |
| --- | --- |
| `--repo` `<string>` | owner/name of the consumer repository (default: the current directory's GitHub repository) |
| `--all` | Stop sharing every skill, remove the copies now and drop the repository |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<skill>` | Skills to stop sharing with the repository |

**Examples**

```bash
dot skills consumers remove writing-style
dot skills consumers remove --repo timmo001/ha-bridge --all
```

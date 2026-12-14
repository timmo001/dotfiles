---
title: dot private
description: "Work with the private package repository"
sidebar:
  label: private
search:
  keywords:
    - private
    - private pkg
    - private pkg publish
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Work with the private package repository

```text
dot private <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot private pkg`

Manage private packages

```text
dot private pkg <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

### `dot private pkg publish`

Build and publish a private package

```text
dot private pkg publish [flags] <package-name>
```

Build and publish a mapped private package into the private pacman repo.

**Options**

| Option | Description |
| --- | --- |
| `--no-git` | Skip package repo commit and push |
| `--skip-build` | Publish an existing artifact |
| `--install` | Install after publishing |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<package-name>` | Mapped private package name |

**Examples**

```bash
dot private pkg publish my-package --install
dot private pkg publish --skip-build --no-git my-package
```

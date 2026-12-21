---
title: dot app-written
description: "Settings the apps on every machine write, pushed without asking"
sidebar:
  label: app-written
search:
  keywords:
    - app-written
    - app-written push
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Settings the apps on every machine write, pushed without asking

```text
dot app-written <subcommand> [flags]
```

Apps such as Plannotator save their settings to a file in dotfiles-private on every machine. dot-app-written in its .gitattributes marks the file, so dot update takes upstream's copy when both sides changed it, and .dot-app-written.yml beside it lists the volatile fields of each marked file, which are ignored when looking for a real change.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot app-written push
```

## `dot app-written push`

Commit and push real settings changes in app-written files

```text
dot app-written push [flags]
```

Looks at the files dotfiles-private marks with the dot-app-written attribute that .dot-app-written.yml lists, such as Plannotator's config.json. A file counts as changed when its working copy differs from HEAD once keys are sorted and its volatile fields (timestamps, counters, machine ids) are removed. The same edit gives the same answer on every machine. A real change is committed whole, so settings sync keeps working, through dot git commit with only that path, then fetched, rebased and pushed. A file that only differs in volatile fields is never committed. One line per push goes to the Settings pushed from <machine> thread in the Plannotator Inbox, and is skipped without Plannotator. A rebase conflict keeps the local commit and asks one Inbox question. dot-app-written-push.path runs it a few minutes after such a file changes, and dot update runs it before pulling the private repository.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot app-written push
```

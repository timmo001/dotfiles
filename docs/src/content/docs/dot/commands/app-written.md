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

Commit and push changes in app-written files

```text
dot app-written push [flags]
```

Looks at the files dotfiles-private marks with the dot-app-written attribute that .dot-app-written.yml lists, such as Plannotator's config.json (JSON), Solaar's config.yaml and upnext's channels.yml (YAML). A change is real when the working copy differs from HEAD once keys are sorted and the file's volatile fields (timestamps, counters, machine ids) are removed; the same edit gives the same answer on every machine. A file is committed whole through dot git commit with only that path, then fetched, rebased and pushed, so the repository never shows an app's rewrite as pending. A real change keeps its summary as the subject and sends one line to the Settings pushed from <machine> thread in the Plannotator Inbox, skipped without Plannotator. A change to volatile fields only is committed quietly with no Inbox line and a [skip ci] subject, before any real change so that one is the head of the push. If the push is rejected because upstream moved, volatile fields take upstream's values and this machine's real changes are kept; two real changes to the same setting keep the local commit and ask once, as a decision held for the machines coordinator in Upkeep's Decisions, or an Inbox question when Upkeep can't take it. dot-app-written-push.path runs it a few minutes after such a file changes, and dot update and dot git commit --push run it before pulling. A pull whose stashed changes clash with such a file is settled the same way, so no conflict markers are left behind. DOT_APP_WRITTEN_INBOX=0 turns the Inbox line off.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot app-written push
```

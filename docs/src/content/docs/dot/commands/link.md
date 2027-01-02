---
title: dot link
description: "Route links to the work or personal browser"
sidebar:
  label: link
search:
  keywords:
    - link
    - link open
    - link git
    - link native-host
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Route links to the work or personal browser

```text
dot link <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot link open`

Open a link in the work or personal browser, or a dot:// link on its GitHub page

```text
dot link open [flags] [<args...>]
```

Routes a single HTTP or HTTPS link using links in dot-git.yml: the first matching links.sites rule, then the browser of the tracked repository a GitHub link belongs to, otherwise links.personal. A site rule or repository can select work-time, which opens links.work during work time outside calendar leave and links.personal otherwise. A site rule can be limited to some OMARCHY_HOST values with hosts, and can set a Hyprland workspace: the link opens in the browser's window there that was focused last, found by its links.window_classes pattern, or in a new window moved there. Otherwise the browser picks the window, unless it has windows on an agent workspace or the media screen's, or you're focused on one: then the link goes to your own window of it that was focused last, or to a new one when you have none, so it needs links.window_classes too. With --background, a link placed this way or on a workspace leaves focus and the cursor where they were; link-open-background runs this for PLANNOTATOR_BROWSER, so reviews Plannotator opens by itself don't pull focus. Anything else, including no arguments, goes to links.personal unchanged. The link-browser desktop entry runs this as the default web browser, so xdg-open and Omarchy's browser launcher use it. A dot://git/issue/<owner>/<repo>/<number> or dot://git/pull/... link opens that item's GitHub page through the same routing; the dot-link desktop entry handles the dot:// scheme. Failures are also sent as a desktop notification.

**Options**

| Option | Description |
| --- | --- |
| `--background` | Leave focus and the cursor where they are, for links opened by tools rather than by you |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<args>` | One link, or browser arguments passed after -- |

**Examples**

```bash
dot link open https://github.com/home-assistant/frontend
dot link open --background http://localhost:38080/
dot link open dot://git/issue/timmo001/dotfiles/1076
dot link open -- --incognito
```

## `dot link git`

Print the dot:// links for GitHub issues and pull requests

```text
dot link git [flags] <urls...>
```

Read-only. For each URL, reports the dot://git/<issue|pull>/<owner>/<repo>/<number> link (null when the URL isn't a GitHub issue or pull request). The Git panel no longer lists issues or pull requests, so listed is always false and markdown always null. Prints JSON with --json or when run under an AI agent, otherwise one line per URL.

**Options**

| Option | Description |
| --- | --- |
| `--json` | Print JSON (the default under an AI agent) |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<urls>` | GitHub issue or pull request URLs |

**Examples**

```bash
dot link git https://github.com/timmo001/dotfiles/issues/1079
dot link git https://github.com/timmo001/dotfiles/pull/1080 --json
```

## `dot link native-host`

Native messaging host for the dot links Chromium extension

```text
dot link native-host [flags] [<origin...>]
```

Chromium runs this through the link-native-host wrapper; it isn't for running by hand. Reads one length-prefixed JSON request on stdin: resolve {url} replies with the page's dot:// link, listed (always false now that the Git panel doesn't list issues or pull requests), counting a pull request's tabs such as /changes, and the name of its tracked checkout, open {url} opens its GitHub page through dot link open, review {url} opens a pull request, from any of its tabs, in a Plannotator review through uwsm-app, agent {url} starts an OpenCode agent on an issue or pull request in its tracked checkout through dot herdr repo open, with a prompt that loads the repository's matching skills and differs for items you opened, are assigned or (for issues) own the repository of, and clear-deps queues a run of upkeep's notifications job now instead of waiting for its schedule, and route {url} opens any web link through dot link open, for links clicked in web app windows. dot stow builds the extension in chromium-extension/ and writes the host manifest into each browser in links.extension.user_data_dirs in dot-git.yml.

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

**Arguments**

| Argument | Description |
| --- | --- |
| `<origin>` | The calling extension's origin, which Chromium passes and this ignores |

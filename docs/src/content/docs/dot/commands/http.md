---
title: dot http
description: "Local HTTP helpers"
sidebar:
  label: http
search:
  keywords:
    - http
    - http forward
---

<!-- Generated from dot/src/cli/spec.ts by `mise run docs:gen:cli`. Do not edit by hand. -->

Local HTTP helpers

```text
dot http <subcommand> [flags]
```

**Options**

| Option | Description |
| --- | --- |
| `--help` `-h` | Show help information |

## `dot http forward`

Forward HTTP and websockets to another server without proxy headers

```text
dot http forward [flags]
```

Listens on 127.0.0.1 and forwards HTTP requests and websockets to the target origin, dropping Host and X-Forwarded-* headers so a server that doesn't trust this machine as a proxy accepts them. Use it behind a local HTTPS proxy, such as a pitchfork daemon, to reach a plain HTTP server from an HTTPS page. With --cors-origin and --cors-suffix, requests from an HTTPS origin under the suffix reach the target as coming from --cors-origin, and the allowed origin in the response is set back to theirs, for targets whose CORS list only matches exact origins.

**Options**

| Option | Description |
| --- | --- |
| `--port` `<integer>` | Local port to listen on, bound to 127.0.0.1 |
| `--target` `<string>` | Origin to forward to, such as http://host:8123 |
| `--cors-origin` `<string>` | Origin the target allows, presented upstream for origins under --cors-suffix |
| `--cors-suffix` `<string>` | Hostname suffix of HTTPS origins to present as --cors-origin |
| `--help` `-h` | Show help information |

**Examples**

```bash
dot http forward --port 8126 --target http://homeassistant.local:8123
dot http forward --port 8126 --target http://homeassistant.local:8123 --cors-origin https://serve.ha-frontend.localhost --cors-suffix .ha-frontend.localhost
```

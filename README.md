<div align="center">

<h1>
<picture>
  <source media="(prefers-color-scheme: light)" srcset="branding/logo-horizontal-claro.png">
  <img alt="AgentRelay" src="branding/logo-horizontal-escuro.png" width="360">
</picture>
</h1>

**Control the coding agents running on your computer from your phone, across multiple accounts at once.**

[![CI](https://github.com/hadagalberto/AgentRelay/actions/workflows/ci.yml/badge.svg)](https://github.com/hadagalberto/AgentRelay/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/hadagalberto/AgentRelay?include_prereleases&sort=semver)](https://github.com/hadagalberto/AgentRelay/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/app-Android%20%7C%20iOS%20(soon)-3ddc84)
[![npm](https://img.shields.io/npm/v/@hadagalberto.junior/agentrelay?label=npm)](https://www.npmjs.com/package/@hadagalberto.junior/agentrelay)
![Node](https://img.shields.io/badge/node-%3E%3D20-339933)
![Bridge](https://img.shields.io/badge/bridge-Windows%20%7C%20macOS%20%7C%20Linux-555)

**English** · [Português (Brasil)](README.pt-BR.md) · [Español](README.es.md)

</div>

---

<p align="center">
  <img src="docs/screenshots/dark.png" alt="AgentRelay: sessions, live chat, history and computers (dark theme)" width="100%">
</p>
<p align="center"><sub>Dark theme by default, with a light theme (<a href="docs/screenshots/light.png">see it</a>) or following the system.</sub></p>

AgentRelay puts every agent session you run on your machines into one mobile app. Two (or ten) Claude Code accounts, on one or more computers, all in a single list: chat with them, approve tool calls, answer the agent's questions, switch permission modes and resume past sessions, wherever you are.

Official mobile apps only see one account at a time. AgentRelay is built for people who keep several subscriptions running in parallel, and it is designed from day one to support other agent CLIs as well.

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Quick start](#quick-start)
- [CLI reference](#cli-reference)
- [Configuration](#configuration)
- [Remote access with Tailscale](#remote-access-with-tailscale)
- [Security](#security)
- [Supported agents and roadmap](#supported-agents-and-roadmap)
- [Development](#development)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Many accounts, one list.** Each account runs in its own isolated profile, so sessions from every account show up side by side, colour-coded.
- **Many computers.** Pair as many machines as you like; the app keeps a connection to each one.
- **Full chat.** Send prompts, follow tool calls and results as they stream, and interrupt the agent.
- **Approvals on your phone.** When the agent wants to run a command or edit a file, you allow, deny or "always allow" from a notification card. The agent's multiple-choice questions and plan approvals work too.
- **Permission modes and models.** Switch between `default`, `acceptEdits`, `plan`, `auto` and `bypassPermissions`, and change the model mid-session.
- **Live view of terminal and desktop sessions.** Sessions you started in the terminal or in a desktop app show up in History with a **live** badge (**ao vivo** in the app, whose UI is in Portuguese for now) when they had activity in the last 2 minutes. Open one to follow it in real time, or keep going from your phone without stopping the computer (see below).
- **Continue from your phone without stopping the computer.** Start Claude Code with `agentrelay claude` instead of `claude`: the session keeps running in the terminal, and the app sends messages and answers permission prompts in that same conversation (whoever answers first, computer or phone, wins). For sessions opened another way, such as in Claude Desktop, **Continue in a copy** (**Continuar numa cópia**) continues a copy of the conversation and leaves the original untouched.
- **History and resume.** Browse sessions already on disk for each account, including the ones you opened in the terminal or a desktop app, read the transcript and continue them from the phone.
- **Dark and light themes.** A clean, native look with a dark theme by default, a light theme, or following the system.
- **Windows, macOS and Linux.** The bridge is tested on all three in CI.
- **Your setup, untouched.** Your `CLAUDE.md`, settings, MCP servers and skills load exactly as they do in the terminal.
- **One-command install.** `npm install -g @hadagalberto.junior/agentrelay` and a guided setup that finds your existing accounts and shows a QR code to pair the app.
- **No third-party relay.** Your phone talks straight to your computer, with token authentication and built-in Tailscale support (WireGuard-encrypted, plus optional HTTPS through `tailscale serve`).

## How it works

```
┌──────────────── Computer ──────────────────┐            ┌──── Phone ─────┐
│  agentrelay (Node.js bridge)               │            │  AgentRelay    │
│   ├─ "personal" account → Claude Agent SDK │  WebSocket │  • one list    │
│   ├─ "work" account     → Claude Agent SDK ├────────────┤  • chat        │
│   └─ Codex · opencode · Antigravity        │ Tailscale  │  • approvals   │
│      each account = its own profile dir    │  or LAN    │  • history     │
└────────────────────────────────────────────┘            └────────────────┘
```

- The **bridge** is a small Node.js server that runs on your computer. It starts sessions through the official [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview), which runs Claude Code itself. Each account uses its own profile folder (`CLAUDE_CONFIG_DIR`) signed in with your Pro or Max subscription. No private APIs are involved.
- The **app** (React Native + Expo) connects to one or more bridges over an authenticated WebSocket and merges all sessions into one view.
- The protocol between them only knows normalized events (messages, tool calls, permission requests), which is what lets new agent CLIs plug in without changes to the app.

> Following a terminal or desktop session only reads its transcript file; the bridge never writes to it. To write into a running session, it must have been opened with `agentrelay claude` (below). Otherwise, **Continue in a copy** continues a copy (new ID) without touching the original, and **Take over** (**Assumir**) continues the same conversation from the phone, so close the terminal or desktop window first.

### Continue from your phone without stopping the computer (`agentrelay claude`)

This uses [Claude Code channels](https://code.claude.com/docs/en/channels), a research preview feature. With the bridge running, start Claude Code like this:

```bash
agentrelay claude                    # single account
agentrelay claude work               # pick the account
agentrelay claude work -- --resume <id>   # arguments after -- go to claude
```

AgentRelay starts `claude` with the channel MCP server for that session only (your `~/.claude.json` is not changed). On the first screen, accept the "development channels" warning with **I am using this for local development**: third-party channels are not on Anthropic's approved list yet. In the app the session shows a phone icon in History, and its screen gets a message box plus the terminal's permission prompts.

Requirements and limits:
- A recent Claude Code signed in with claude.ai (Pro and Max work out of the box) or a Console API key. On Team and Enterprise plans an organization Owner must [enable channels](https://code.claude.com/docs/en/channels#enterprise-controls); until then Claude Code warns at startup and the phone's message never shows up in the conversation. Not available on Bedrock, Vertex or Foundry.
- Works for Claude Code in the terminal. Claude Desktop does not load channels: use **Continue in a copy**.
- `/clear` gives the session a new ID and the phone loses the link: reopen it with `agentrelay claude -- --resume`.

## Quick start

### 1. On your computer

Requirements: **Node.js 20+** and [Claude Code](https://code.claude.com/docs/en/setup) installed.

```bash
npm install -g @hadagalberto.junior/agentrelay
agentrelay
```

The first run opens a setup wizard that:

1. finds the Claude Code accounts already on the machine (`~/.claude`, `~/.claude-*`, `CLAUDE_CONFIG_DIR`);
2. signs in to any account that still needs it;
3. detects Tailscale and offers HTTPS;
4. asks for your favourite project folders;
5. starts the server and prints a **QR code**.

> The npm package is `@hadagalberto.junior/agentrelay`; the command it installs is `agentrelay`. Releases usually also attach the package as a `.tgz` on the [releases page](https://github.com/hadagalberto/AgentRelay/releases).

### 2. On your phone

Download the APK from the [latest release](https://github.com/hadagalberto/AgentRelay/releases), install it, tap **Parear um PC** ("Pair a computer") and scan the QR code. The app interface is currently in Portuguese; English and Spanish are on the roadmap, and an iOS build is planned.

## CLI reference

| Command | Description |
| --- | --- |
| `agentrelay` | Runs setup the first time, then starts the server |
| `agentrelay setup` | Wizard: accounts, sign-in, Tailscale and folders |
| `agentrelay start [--port N] [--host H]` | Starts the server and shows the QR code |
| `agentrelay pair [--rotate]` | Shows the QR code again (`--rotate` issues a new token) |
| `agentrelay accounts` | Lists accounts and their sign-in status |
| `agentrelay account add [name] [--provider p] [--dir path] [--default] [--command exe]` | Adds an account. `--provider` is `claude` (default), `codex`, `opencode` or `antigravity`; `--default` uses the CLI's default folder |
| `agentrelay account remove <id>` | Removes an account from AgentRelay (keeps its Claude profile) |
| `agentrelay account sources [id] [origins]` | Shows which app wrote each session, or assigns origins (`cli`, `claude-desktop`, `claude-vscode`) to an account |
| `agentrelay login <id>` | Signs in to an account (opens the browser) |
| `agentrelay claude [account] [-- args]` | Opens Claude Code in the terminal linked to the phone: the app chats and answers prompts in that session without stopping it |
| `agentrelay project add <folder>` / `remove <folder>` | Manages folder shortcuts shown in the app |
| `agentrelay --config <file>` | Uses another config file |
| `agentrelay --version` / `--help` | Version and help |

New accounts live in `~/.claude-<id>`. If you already run a second account with `CLAUDE_CONFIG_DIR`, setup finds it, or you can point to it with `agentrelay account add "Work" --dir <folder>`.

Claude Desktop and the CLI write history to `~/.claude/projects` even when logged into different accounts. If one account runs in Desktop and another in the CLI, tell AgentRelay which is which: `agentrelay account sources personal claude-desktop`. Sessions started from the app always keep the account you picked.

### Codex, opencode and Antigravity

Install the CLI and sign in as usual; `agentrelay setup` offers every agent it finds. To add one by hand:

```bash
agentrelay account add "Codex" --provider codex           # uses ~/.codex
agentrelay account add "Codex Work" --provider codex      # second account in ~/.codex-work
agentrelay account add "opencode" --provider opencode
agentrelay account add "Antigravity" --provider antigravity
agentrelay login <id>                                     # runs the CLI's own sign-in with the right profile
```

| Agent | How the bridge talks to it | One profile per account |
| --- | --- | --- |
| Codex | `codex app-server` (same JSON-RPC protocol as the VS Code extension) | `CODEX_HOME` (default `~/.codex`) |
| opencode | `opencode acp` ([Agent Client Protocol](https://agentclientprotocol.com)) | `XDG_DATA_HOME` (default `~/.local/share`); config stays shared |
| Antigravity | `agy acp` (Agent Client Protocol) | Not available: the sign-in lives in the OS keychain, one per computer |

The app's permission modes map to each agent: for Codex, *Ask* = `untrusted`, *Accept edits* = `on-request` in `workspace-write`, *Plan* = read-only sandbox, *No questions* = `never` with full access. For ACP agents, *Plan* switches to the agent's plan mode, and *Accept edits* / *No questions* answer the agent's permission prompts for you. Codex sessions opened in the terminal or VS Code can be followed live; for opencode and Antigravity the history opens as a snapshot. If a CLI is not on the `PATH` (e.g. `agy.exe` on Windows), pass `--command <full path>`.

## Configuration

The config lives in `~/.agentrelay/config.json` (override with `--config` or the `AGENTRELAY_CONFIG` environment variable). The CLI manages it for you, but it is plain JSON; see [`bridge/config.example.json`](bridge/config.example.json).

| Field | Description |
| --- | --- |
| `accounts[].provider` | `claude`, `codex`, `opencode` or `antigravity` |
| `accounts[].profileDir` | Account profile folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME` or opencode's `XDG_DATA_HOME`). Empty means the CLI's default |
| `accounts[].command` | Path to the CLI executable when it is not on the `PATH` |
| `accounts[].color` | Account colour in the app |
| `accounts[].defaultModel` | Default model for new sessions |
| `accounts[].useApiKey` | `true` keeps API keys from the environment (`ANTHROPIC_API_KEY`, and for Codex/opencode/Antigravity also `OPENAI_API_KEY`/`CODEX_API_KEY`/`GEMINI_API_KEY`/`GOOGLE_API_KEY`) for API billing. By default they are removed so the CLI's own login is used |
| `projects` | Favourite folders offered when you create a session |
| `defaultPermissionMode` | `default`, `acceptEdits`, `plan`, `auto` or `bypassPermissions` |
| `tailscale.enabled` | `"auto"` (use it if running), `true` or `false` |
| `tailscale.serve` | `true` publishes AgentRelay over HTTPS on your tailnet via `tailscale serve` |
| `host` / `port` | Where the server listens. Default `0.0.0.0:8787` |

> **Upgrading from v0.1?** It read `bridge/config.json`. Move that file to `~/.agentrelay/config.json` (or run with `--config bridge/config.json`) before the first `agentrelay`, otherwise setup creates a new config with a new token. On macOS/Linux, also run `chmod 600` on the file you actually use (`~/.agentrelay/config.json` or `bridge/config.json`), since an existing token is reused without rewriting the file.

### Keeping it running

On Windows, macOS or Linux you can keep the bridge alive with [pm2](https://pm2.keymetrics.io/) (`pm2 start agentrelay -- start`), or with NSSM on Windows.

## Remote access with Tailscale

[Tailscale](https://tailscale.com) is the recommended way to reach your computer from anywhere without opening ports.

1. Install Tailscale on the computer and the phone, signed in to the same account.
2. Run `agentrelay`. It detects Tailscale and puts `ws://your-pc.your-tailnet.ts.net:8787` in the QR code.
3. Optional, for HTTPS (`wss://`): enable HTTPS in your tailnet at [login.tailscale.com/admin/dns](https://login.tailscale.com/admin/dns) and answer "yes" in setup (or set `"tailscale": { "serve": true }`). You can then use `"host": "127.0.0.1"` so the server is only reachable through the tailnet.

Without Tailscale, the app works on the same Wi-Fi network using the computer's local IP.

## Security

- The token in `config.json` grants full control of your sessions, and sessions can run commands on your computer. Keep `~/.agentrelay/config.json` private. On macOS/Linux it is written with `0600` permissions; on Windows its access follows the folder's ACL, which by default is your user profile; check that no other user has access to `%USERPROFILE%\.agentrelay` (Properties > Security).
- On the local network without Tailscale, the app connects over plain `ws://`: the token and the session traffic are **not encrypted**. Only use that on networks you trust. Tailscale encrypts its own routes, but the QR code also lists the LAN address and the app falls back to it when the tailnet addresses are unreachable, sending the token in the URL. To allow only the HTTPS route through `tailscale serve`, set `"host": "127.0.0.1"` (and drop any `--host` flag from how you start the bridge, since it overrides the file) so the direct LAN route is closed, then restart the bridge and pair each phone again with the new QR code, because phones keep the URLs they saved before (with `"host": "127.0.0.1"` the new QR code no longer lists LAN addresses, and pairing again replaces the saved ones).
- Prefer Tailscale over exposing the port to the internet. To revoke access, with no other `agentrelay` command writing the config at the same time, run `agentrelay pair --rotate` (pointing at the same config file the server uses, via `--config` or `AGENTRELAY_CONFIG`), restart `agentrelay` (the running instance keeps accepting the old token until then) and pair again using the QR code the restarted `agentrelay` shows. A new token creates a new entry in the app, so remove the old PC entry from each phone.
- `bypassPermissions` lets the agent act without asking. Only use it in folders where that is acceptable.
- Please report vulnerabilities privately through [GitHub security advisories](https://github.com/hadagalberto/AgentRelay/security/advisories/new) rather than public issues.

## Supported agents and roadmap

| Agent | Status |
| --- | --- |
| Claude Code (via Claude Agent SDK) | ✅ Supported |
| OpenAI Codex (via `codex app-server`) | ✅ Supported, one `CODEX_HOME` per account |
| opencode (via ACP) | ✅ Supported |
| Antigravity CLI (via ACP) | ✅ Supported, one account per computer |

Also on the roadmap:

- [ ] Push notifications while the app is closed
- [ ] iOS build
- [ ] App interface in English and Spanish
- [ ] Attach images and files from the phone
- [ ] Diff view for file edits
- [ ] Shortcuts for slash commands and skills

### Adding a provider

Each agent CLI is a *provider* implementing `AgentProvider` from [`bridge/src/types.ts`](bridge/src/types.ts):

```ts
interface AgentProvider {
  kind: string;                                         // "codex", "opencode"…
  listHistory(account, limit): Promise<HistoryItem[]>;
  loadTranscript(account, nativeId): Promise<ChatEvent[]>;
  start(account, params, sink): LiveRun;                // emits normalized events to the sink
}
```

The app only understands the normalized events (`ChatEvent`, `PermissionRequest`), so a new provider shows up in the app with no app changes. Agents that speak the [Agent Client Protocol](https://agentclientprotocol.com) only need an `AcpAgentSpec` (command, arguments and profile environment) in [`bridge/src/providers/acp.ts`](bridge/src/providers/acp.ts). Register it in `startServer` ([`bridge/src/server.ts`](bridge/src/server.ts)) and set `"provider": "<kind>"` on the account.

## Development

```bash
# Bridge / CLI (from the repository root)
cd bridge && npm install
npm run dev -- setup        # same as `agentrelay setup`, running from source

# App (in another terminal, from the repository root)
cd app && npm install
npx expo run:android        # development build (AdMob needs native code; Expo Go is not enough)
```

Project layout:

```
bridge/             `agentrelay` CLI: Node.js/TypeScript server (Agent SDK + WebSocket + Tailscale)
app/                Expo / React Native app (Android, iOS later)
.github/workflows/  CI (typecheck, lint) and APK/CLI build and release
docs/               Guides (releases)
```

Builds and releases run on GitHub Actions; see [docs/releases.md](docs/releases.md).

## Contributing

Issues and pull requests are welcome. Before opening a PR:

1. Run `npm run typecheck` in `bridge/` and `npm run typecheck && npm run lint` in `app/`.
2. Keep changes focused and describe how you tested them.
3. Pull requests are reviewed automatically by CodeRabbit in addition to a maintainer.

New providers (Codex, opencode, Antigravity…) are especially welcome.

## License

[MIT](LICENSE) © hadagalberto

AgentRelay is an independent project and is not affiliated with or endorsed by Anthropic, OpenAI or any other agent vendor. Product names are trademarks of their respective owners.

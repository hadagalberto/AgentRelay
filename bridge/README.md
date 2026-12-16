# agentrelay

CLI and bridge server for **[AgentRelay](https://github.com/hadagalberto/AgentRelay)**: control the coding agents running on your computer (Claude Code, Codex, opencode and Antigravity CLI) from your phone, across multiple accounts at once.

```bash
npm install -g @hadagalberto.junior/agentrelay
agentrelay
```

The first run opens a setup wizard that finds your Claude Code accounts and the other agent CLIs you have installed, signs in where needed, detects Tailscale and shows a QR code to pair the Android app.

Requires Node.js 20+ and at least one agent CLI: [Claude Code](https://code.claude.com/docs/en/setup), [Codex](https://github.com/openai/codex), [opencode](https://opencode.ai) or [Antigravity CLI](https://antigravity.google/docs/cli/install).

Full documentation: [English](https://github.com/hadagalberto/AgentRelay#readme) · [Português (Brasil)](https://github.com/hadagalberto/AgentRelay/blob/main/README.pt-BR.md) · [Español](https://github.com/hadagalberto/AgentRelay/blob/main/README.es.md)

MIT © hadagalberto

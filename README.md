# AgentRelay

Controle pelo celular as sessões de agentes de código que rodam no seu PC, **em várias contas ao mesmo tempo**.

O app oficial do Claude só enxerga uma conta por vez. O AgentRelay junta tudo numa lista só: duas (ou dez) contas do Claude Code, em um ou mais PCs, com chat, aprovação de ferramentas, respostas a perguntas do agente, troca de modo de permissão e retomada de sessões antigas. A arquitetura é aberta para outros CLIs (Codex, opencode e outros).

```
┌──────────── PC ─────────────────────────────┐          ┌──── Celular ────┐
│  bridge (Node/TS)                           │          │  app (Expo/RN)  │
│   ├─ conta "pessoal"  → Claude Agent SDK ─┐ │  WebSocket│  • lista única  │
│   ├─ conta "trabalho" → Claude Agent SDK ─┼─┼──────────┼─ • chat         │
│   └─ (futuro) Codex, opencode…            │ │ Tailscale│  • aprovações   │
│        cada conta = um CLAUDE_CONFIG_DIR  ┘ │  ou LAN  │  • notificações │
└─────────────────────────────────────────────┘          └─────────────────┘
```

## Como funciona

- O **bridge** roda no seu PC e abre as sessões usando o [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) oficial, que executa o próprio Claude Code. Cada conta usa sua própria pasta de perfil (`CLAUDE_CONFIG_DIR`), com o login da sua assinatura (Pro/Max). Nada de API privada.
- Seus `CLAUDE.md`, settings, MCPs e skills são carregados como no terminal.
- O **app** conecta em um ou mais bridges e mostra as sessões de todas as contas juntas. Quando o agente quer rodar um comando ou editar um arquivo, o pedido aparece no celular para você permitir, negar ou "sempre permitir".
- O **histórico** lista sessões já existentes no disco de cada conta (as que você abriu no CLI, no Claude Desktop ou pelo app) e permite retomá-las pelo celular.

> Retomar uma sessão que ainda está aberta num terminal cria uma continuação separada; as duas não ficam sincronizadas. Para assumir pelo celular uma sessão interativa que já está rodando, o [Remote Control](https://code.claude.com/docs/en/remote-control) oficial continua sendo o caminho.

## 1. Bridge no PC

Requisitos: Node.js 20+ e o Claude Code instalado e funcionando no terminal.

```bash
cd bridge
npm install
npm run dev          # primeira execução cria o config.json com um token aleatório
```

### Contas

A conta `principal` usa o perfil padrão (`~/.claude`). Para adicionar a segunda conta com um perfil separado:

```bash
npm run add -- trabalho "Claude Trabalho"     # cria ~/.claude-trabalho
npm run login -- trabalho                      # abre o navegador para logar nessa conta
npm run accounts                               # confere o login de cada conta
```

Se você já usa uma segunda conta com `CLAUDE_CONFIG_DIR`, é só apontar `profileDir` no `config.json` para essa pasta. Veja [`bridge/config.example.json`](bridge/config.example.json).

| Campo | O que faz |
| - | - |
| `accounts[].profileDir` | Pasta do perfil da conta (`CLAUDE_CONFIG_DIR`). Vazio = `~/.claude` |
| `accounts[].color` | Cor da conta no app |
| `accounts[].defaultModel` | Modelo padrão das sessões novas |
| `accounts[].useApiKey` | `true` mantém `ANTHROPIC_API_KEY` do ambiente (cobrança por API). Padrão: removida, para usar a assinatura |
| `projects` | Pastas favoritas que aparecem como atalho ao criar sessão |
| `defaultPermissionMode` | `default`, `acceptEdits`, `plan`, `auto` ou `bypassPermissions` |
| `tailscale.enabled` | `"auto"` (usa se estiver rodando), `true` ou `false` |
| `tailscale.serve` | `true` publica o bridge com HTTPS na sua tailnet via `tailscale serve` |
| `host` / `port` | Onde o bridge escuta. Padrão `0.0.0.0:8787` |

### Acesso remoto com Tailscale (recomendado)

1. Instale o [Tailscale](https://tailscale.com/download) no PC e no celular, logados na mesma conta.
2. Rode o bridge. Ele detecta o Tailscale e inclui o endereço `ws://seu-pc.tailnet.ts.net:8787` no QR code.
3. Opcional, para HTTPS (`wss://`): ative HTTPS na tailnet em [login.tailscale.com/admin/dns](https://login.tailscale.com/admin/dns) e coloque `"tailscale": { "serve": true }` no config. Com isso você pode usar `"host": "127.0.0.1"`, e o bridge só fica acessível pela tailnet.

Sem Tailscale, o app funciona na mesma rede Wi-Fi pelo IP local que o bridge mostra.

### Deixar rodando

```bash
npm run build && npm start
```

No Windows dá para registrar como serviço com [pm2](https://pm2.keymetrics.io/) (`pm2 start dist/server.js --name agentrelay`) ou NSSM.

## 2. App no celular

```bash
cd app
npm install
npx expo start
```

- **Testar rápido:** instale o **Expo Go** no Android, leia o QR code do `expo start` e o app abre. No app, toque em **Parear um PC** e leia o QR code que o bridge mostrou no terminal.
- **Baixar o APK pronto:** cada versão publicada fica em [Releases](https://github.com/hadagalberto/AgentRelay/releases). O APK é compilado pelo GitHub Actions; veja [docs/android-release.md](docs/android-release.md).
- **Compilar você mesmo:** `npm run android` (`expo run:android`) com o Android SDK instalado, ou `npx eas-cli@latest build -p android --profile preview` (conta grátis da Expo).
- **iOS:** o mesmo código roda no iPhone com Expo Go (`npx expo start`). O build de iOS para distribuição fica para uma próxima versão.

O link de pareamento (`agentrelay://pair?...`) também pode ser colado no app.

## Segurança

- O token do `config.json` dá controle total das sessões (que podem rodar comandos no seu PC). Não compartilhe e não suba o `config.json` (já está no `.gitignore`).
- Prefira Tailscale a expor a porta na internet. Para trocar o token, apague o campo `token` do config e pareie de novo.
- O modo `bypassPermissions` faz o agente agir sem pedir aprovação. Use só em pastas onde isso é aceitável.

## Adicionando outros CLIs

Cada CLI é um *provider* que implementa a interface `AgentProvider` em [`bridge/src/types.ts`](bridge/src/types.ts):

```ts
interface AgentProvider {
  kind: string;                                    // "codex", "opencode"…
  listHistory(account, limit): Promise<HistoryItem[]>;
  loadTranscript(account, nativeId): Promise<ChatEvent[]>;
  start(account, params, sink): LiveRun;           // emite eventos normalizados no sink
}
```

O app só conhece os eventos normalizados (`ChatEvent`, `PermissionRequest`), então um provider novo aparece no app sem mudanças. Registre-o em `bridge/src/server.ts` e use `"provider": "<kind>"` na conta. Ideias de integração:

- **Codex:** `codex app-server` (JSON-RPC sobre stdio) ou o SDK `@openai/codex-sdk`, com `CODEX_HOME` por conta.
- **opencode:** `opencode serve` expõe uma API HTTP + SSE.

## Roadmap

- [ ] Providers Codex e opencode
- [ ] Notificações push com o app fechado (Expo Push enviado pelo bridge)
- [ ] Anexar imagens/arquivos pelo celular
- [ ] Mostrar diffs das edições
- [ ] Atalhos para slash commands e skills

## Estrutura

```
bridge/             servidor Node/TypeScript (Agent SDK + WebSocket + Tailscale)
app/                app Expo/React Native (Android e iOS)
.github/workflows/  CI (typecheck/lint) e build/release do APK
docs/               guias (release do Android)
```

## Licença

MIT

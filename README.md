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

## Começo rápido

**No PC** (precisa de Node.js 20+ e do [Claude Code](https://code.claude.com/docs/en/setup) instalado):

```bash
npm install -g agentrelay
agentrelay
```

Na primeira vez abre um assistente que encontra as contas do Claude Code que já existem no PC (`~/.claude`, `~/.claude-*`), faz login nas que faltam, detecta o Tailscale e no fim mostra um **QR code**.

> Enquanto o pacote não estiver no npm, instale pelo link do `.tgz` da [última release](https://github.com/hadagalberto/AgentRelay/releases): `npm install -g https://github.com/hadagalberto/AgentRelay/releases/download/vX.Y.Z/agentrelay-X.Y.Z.tgz`

**No celular:** instale o APK da [última release](https://github.com/hadagalberto/AgentRelay/releases), toque em **Parear um PC** e leia o QR code.

## CLI

```
agentrelay                         configura na primeira vez e inicia
agentrelay setup                   assistente: contas, login, Tailscale e pastas
agentrelay start [--port N]        inicia o servidor e mostra o QR code
agentrelay pair [--rotate]         mostra o QR code de novo (--rotate troca o token)

agentrelay accounts                lista as contas e o status do login
agentrelay account add [nome]      adiciona uma conta (--dir pasta, --default usa ~/.claude)
agentrelay account remove <id>     remove uma conta do AgentRelay
agentrelay login <id>              faz login numa conta (abre o navegador)

agentrelay project add <pasta>     adiciona um atalho de pasta no app
agentrelay project remove <pasta>
```

Cada conta é uma pasta de perfil do Claude Code (`CLAUDE_CONFIG_DIR`). Contas novas ficam em `~/.claude-<id>`; se você já usa uma segunda conta com `CLAUDE_CONFIG_DIR`, o `setup` encontra a pasta ou você aponta com `agentrelay account add "Trabalho" --dir <pasta>`.

### Configuração

Fica em `~/.agentrelay/config.json` (troque com `--config` ou `AGENTRELAY_CONFIG`). O CLI cuida dela, mas dá para editar à mão; veja [`bridge/config.example.json`](bridge/config.example.json).

> **Vindo da v0.1?** Ela lia `bridge/config.json`. Antes do primeiro `agentrelay`, mova esse arquivo para `~/.agentrelay/config.json` (ou rode com `--config bridge/config.json`), senão o setup cria um config novo com outro token e `host` 0.0.0.0. Para voltar à v0.1, aponte `AGENTRELAY_CONFIG` para o arquivo que está em uso.

| Campo | O que faz |
| - | - |
| `accounts[].profileDir` | Pasta do perfil da conta (`CLAUDE_CONFIG_DIR`). Vazio = `~/.claude` |
| `accounts[].color` | Cor da conta no app |
| `accounts[].defaultModel` | Modelo padrão das sessões novas |
| `accounts[].useApiKey` | `true` mantém `ANTHROPIC_API_KEY` do ambiente (cobrança por API). Padrão: removida, para usar a assinatura |
| `projects` | Pastas favoritas que aparecem como atalho ao criar sessão |
| `defaultPermissionMode` | `default`, `acceptEdits`, `plan`, `auto` ou `bypassPermissions` |
| `tailscale.enabled` | `"auto"` (usa se estiver rodando), `true` ou `false` |
| `tailscale.serve` | `true` publica o AgentRelay com HTTPS na sua tailnet via `tailscale serve` |
| `host` / `port` | Onde o servidor escuta. Padrão `0.0.0.0:8787` |

### Acesso remoto com Tailscale (recomendado)

1. Instale o [Tailscale](https://tailscale.com/download) no PC e no celular, logados na mesma conta.
2. Rode `agentrelay`. Ele detecta o Tailscale e coloca o endereço `ws://seu-pc.tailnet.ts.net:8787` no QR code.
3. Opcional, para HTTPS (`wss://`): ative HTTPS na tailnet em [login.tailscale.com/admin/dns](https://login.tailscale.com/admin/dns) e responda "sim" no `setup` (ou `"tailscale": { "serve": true }`). Com isso você pode usar `"host": "127.0.0.1"`, e o servidor só fica acessível pela tailnet.

Sem Tailscale, o app funciona na mesma rede Wi-Fi pelo IP local.

### Deixar rodando

No Windows dá para registrar como serviço com [pm2](https://pm2.keymetrics.io/) (`pm2 start agentrelay -- start`) ou NSSM.

## Desenvolvimento

```bash
# servidor/CLI (a partir da raiz do repositório)
cd bridge && npm install
npm run dev -- setup        # o mesmo que `agentrelay setup`, rodando do código

# app (em outro terminal, a partir da raiz)
cd app && npm install
npx expo start              # abra no Expo Go (Android ou iPhone)
```

Builds e releases rodam no GitHub Actions: veja [docs/releases.md](docs/releases.md).

## Segurança

- O token do `config.json` dá controle total das sessões (que podem rodar comandos no seu PC). Não compartilhe o `~/.agentrelay/config.json`.
- Prefira Tailscale a expor a porta na internet. Para trocar o token, rode `agentrelay pair --rotate` e pareie de novo.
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

O app só conhece os eventos normalizados (`ChatEvent`, `PermissionRequest`), então um provider novo aparece no app sem mudanças. Registre-o em `startServer` (`bridge/src/server.ts`) e use `"provider": "<kind>"` na conta. Ideias de integração:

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
bridge/             CLI `agentrelay`: servidor Node/TypeScript (Agent SDK + WebSocket + Tailscale)
app/                app Expo/React Native (Android e iOS)
.github/workflows/  CI (typecheck/lint) e build/release do APK e do CLI
docs/               guias (releases)
```

## Licença

MIT

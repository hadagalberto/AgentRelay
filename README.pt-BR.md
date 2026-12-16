<div align="center">

<h1>
<picture>
  <source media="(prefers-color-scheme: light)" srcset="branding/logo-horizontal-claro.png">
  <img alt="AgentRelay" src="branding/logo-horizontal-escuro.png" width="360">
</picture>
</h1>

**Controle pelo celular os agentes de código que rodam no seu computador, em várias contas ao mesmo tempo.**

[![CI](https://github.com/hadagalberto/AgentRelay/actions/workflows/ci.yml/badge.svg)](https://github.com/hadagalberto/AgentRelay/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/hadagalberto/AgentRelay?include_prereleases&sort=semver)](https://github.com/hadagalberto/AgentRelay/releases)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue.svg)](LICENSE)
![Plataformas](https://img.shields.io/badge/app-Android%20%7C%20iOS%20(em%20breve)-3ddc84)
[![npm](https://img.shields.io/npm/v/@hadagalberto.junior/agentrelay?label=npm)](https://www.npmjs.com/package/@hadagalberto.junior/agentrelay)
![Node](https://img.shields.io/badge/node-%3E%3D20-339933)
![Bridge](https://img.shields.io/badge/bridge-Windows%20%7C%20macOS%20%7C%20Linux-555)

[English](README.md) · **Português (Brasil)** · [Español](README.es.md)

</div>

---

<p align="center">
  <img src="docs/screenshots/dark.png" alt="AgentRelay: sessões, chat ao vivo, histórico e PCs (tema escuro)" width="100%">
</p>
<p align="center"><sub>Tema escuro por padrão, com tema claro (<a href="docs/screenshots/light.png">ver</a>) ou seguindo o sistema.</sub></p>

O AgentRelay reúne num único app todas as sessões de agentes que rodam nas suas máquinas. Duas (ou dez) contas do Claude Code, em um ou mais computadores, numa lista só: converse com elas, aprove ferramentas, responda às perguntas do agente, troque o modo de permissão e retome sessões antigas de onde estiver.

Os apps oficiais enxergam uma conta por vez. O AgentRelay foi feito para quem mantém várias assinaturas rodando em paralelo e, desde o início, foi pensado para suportar outros CLIs de agentes.

## Sumário

- [Recursos](#recursos)
- [Como funciona](#como-funciona)
- [Começo rápido](#começo-rápido)
- [Comandos do CLI](#comandos-do-cli)
- [Configuração](#configuração)
- [Acesso remoto com Tailscale](#acesso-remoto-com-tailscale)
- [Segurança](#segurança)
- [Agentes suportados e roadmap](#agentes-suportados-e-roadmap)
- [Desenvolvimento](#desenvolvimento)
- [Como contribuir](#como-contribuir)
- [Licença](#licença)

## Recursos

- **Várias contas, uma lista.** Cada conta roda num perfil isolado, e as sessões de todas aparecem lado a lado, cada uma com sua cor.
- **Vários computadores.** Pareie quantas máquinas quiser; o app mantém uma conexão com cada uma.
- **Chat completo.** Envie prompts, acompanhe as ferramentas e os resultados em tempo real e interrompa o agente.
- **Aprovações no celular.** Quando o agente quer rodar um comando ou editar um arquivo, você permite, nega ou "sempre permite" por um card. Perguntas de múltipla escolha e aprovação de plano também funcionam.
- **Modos de permissão e modelos.** Alterne entre `default`, `acceptEdits`, `plan`, `auto` e `bypassPermissions` e troque o modelo no meio da sessão.
- **Sessões do terminal e do Desktop ao vivo.** Sessões abertas no terminal ou num app desktop aparecem no Histórico com o selo **ao vivo** quando tiveram atividade nos últimos 2 minutos. Abra para acompanhar em tempo real ou continue pelo celular sem parar o PC (veja abaixo).
- **Continuar pelo celular sem parar o PC.** Abra o Claude Code com `agentrelay claude` em vez de `claude`: a sessão segue no terminal e o app manda mensagens e aprova pedidos de permissão nela, na mesma conversa (quem responder primeiro, PC ou celular, vale). Para sessões abertas de outro jeito, como no Claude Desktop, **Continuar numa cópia** segue por uma cópia da conversa e deixa a do PC como está.
- **Histórico e retomada.** Veja as sessões que já estão no disco de cada conta, inclusive as abertas no terminal ou num app desktop, leia o transcript e continue pelo celular.
- **Tema escuro e claro.** Visual limpo e nativo, escuro por padrão, com tema claro ou seguindo o sistema.
- **Windows, macOS e Linux.** O bridge é testado nos três no CI.
- **Seu ambiente, intacto.** `CLAUDE.md`, settings, servidores MCP e skills são carregados como no terminal.
- **Instalação com um comando.** `npm install -g @hadagalberto.junior/agentrelay` e um assistente que encontra suas contas e mostra um QR code para parear o app.
- **Sem servidor intermediário.** O celular fala direto com o seu computador, com autenticação por token e integração com o Tailscale (criptografado com WireGuard, e HTTPS opcional via `tailscale serve`).

## Como funciona

```
┌────────────── Computador ──────────────────┐            ┌─── Celular ────┐
│  agentrelay (bridge Node.js)               │            │  AgentRelay    │
│   ├─ conta "pessoal"  → Claude Agent SDK   │  WebSocket │  • lista única │
│   ├─ conta "trabalho" → Claude Agent SDK   ├────────────┤  • chat        │
│   └─ Codex · opencode · Antigravity        │ Tailscale  │  • aprovações  │
│      cada conta = sua pasta de perfil      │  ou LAN    │  • histórico   │
└────────────────────────────────────────────┘            └────────────────┘
```

- O **bridge** é um pequeno servidor Node.js que roda no seu computador. Ele abre as sessões pelo [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) oficial, que executa o próprio Claude Code. Cada conta usa sua pasta de perfil (`CLAUDE_CONFIG_DIR`), logada com a sua assinatura Pro ou Max. Nada de API privada.
- O **app** (React Native + Expo) conecta em um ou mais bridges por um WebSocket autenticado e junta todas as sessões numa só tela.
- O protocolo entre eles só conhece eventos normalizados (mensagens, ferramentas, pedidos de permissão). É isso que permite plugar novos CLIs sem mudar o app.

> Acompanhar uma sessão do terminal ou do Desktop só lê o arquivo da transcrição; o bridge nunca escreve nele. Para escrever na sessão que está aberta, ela precisa ter sido aberta com `agentrelay claude` (abaixo). Fora isso, **Continuar numa cópia** segue por uma cópia (ID novo) sem mexer na do PC, e **Assumir** continua a mesma conversa pelo celular, então feche antes o terminal ou a janela do Desktop.

### Continuar pelo celular sem parar o PC (`agentrelay claude`)

Usa os [canais do Claude Code](https://code.claude.com/docs/en/channels), um recurso em *research preview*. Com o bridge rodando, abra o Claude Code assim:

```bash
agentrelay claude                    # uma conta só
agentrelay claude trabalho           # escolhe a conta
agentrelay claude trabalho -- --resume <id>   # argumentos depois de -- vão para o claude
```

O AgentRelay abre o `claude` com o servidor MCP do canal só para essa sessão (não mexe no seu `~/.claude.json`). Na primeira tela, confirme o aviso "development channels" com **I am using this for local development**: canais de terceiros ainda não estão na lista aprovada pela Anthropic. No app, a sessão aparece no Histórico com o ícone de celular e ganha uma caixa de mensagem e os pedidos de permissão do terminal.

Requisitos e limites:
- Claude Code recente, com login pelo claude.ai (Pro e Max já podem usar) ou por API key do Console. Em planos Team e Enterprise, o dono da organização precisa [habilitar canais](https://code.claude.com/docs/en/channels#enterprise-controls); sem isso, o Claude Code avisa na abertura e a mensagem do celular não aparece na conversa. Não funciona com Bedrock, Vertex ou Foundry.
- Vale para o Claude Code no terminal. O Claude Desktop não carrega canais: use **Continuar numa cópia**.
- Depois de um `/clear` a sessão muda de ID e o celular perde a ligação: abra de novo com `agentrelay claude -- --resume`.

## Começo rápido

### 1. No computador

Requisitos: **Node.js 20+** e o [Claude Code](https://code.claude.com/docs/en/setup) instalado.

```bash
npm install -g @hadagalberto.junior/agentrelay
agentrelay
```

Na primeira execução, um assistente:

1. encontra as contas do Claude Code que já existem na máquina (`~/.claude`, `~/.claude-*`, `CLAUDE_CONFIG_DIR`);
2. faz login nas contas que precisarem;
3. detecta o Tailscale e oferece HTTPS;
4. pergunta suas pastas de projeto favoritas;
5. inicia o servidor e mostra um **QR code**.

> O pacote no npm é `@hadagalberto.junior/agentrelay`; o comando instalado é `agentrelay`. As releases normalmente também trazem o pacote como `.tgz` na [página de releases](https://github.com/hadagalberto/AgentRelay/releases).

### 2. No celular

Baixe o APK da [última release](https://github.com/hadagalberto/AgentRelay/releases), instale, toque em **Parear um PC** e leia o QR code. A versão para iOS está nos planos.

## Comandos do CLI

| Comando | O que faz |
| --- | --- |
| `agentrelay` | Configura na primeira vez e depois inicia o servidor |
| `agentrelay setup` | Assistente: contas, login, Tailscale e pastas |
| `agentrelay start [--port N] [--host H]` | Inicia o servidor e mostra o QR code |
| `agentrelay pair [--rotate]` | Mostra o QR code de novo (`--rotate` gera um token novo) |
| `agentrelay accounts` | Lista as contas e o status do login |
| `agentrelay account add [nome] [--provider p] [--dir pasta] [--default] [--command exe]` | Adiciona uma conta. `--provider` é `claude` (padrão), `codex`, `opencode` ou `antigravity`; `--default` usa a pasta padrão do CLI |
| `agentrelay account remove <id>` | Remove a conta do AgentRelay (o perfil do Claude é mantido) |
| `agentrelay account sources [id] [origens]` | Mostra qual app gravou cada sessão, ou atribui origens (`cli`, `claude-desktop`, `claude-vscode`) a uma conta |
| `agentrelay login <id>` | Faz login numa conta (abre o navegador) |
| `agentrelay claude [conta] [-- args]` | Abre o Claude Code no terminal ligado ao celular: o app conversa e aprova pedidos nessa sessão sem pará-la |
| `agentrelay project add <pasta>` / `remove <pasta>` | Gerencia os atalhos de pasta do app |
| `agentrelay --config <arquivo>` | Usa outro arquivo de configuração |
| `agentrelay --version` / `--help` | Versão e ajuda |

Contas novas ficam em `~/.claude-<id>`. Se você já usa uma segunda conta com `CLAUDE_CONFIG_DIR`, o setup encontra a pasta, ou você aponta com `agentrelay account add "Trabalho" --dir <pasta>`.

O Claude Desktop e o CLI gravam o histórico em `~/.claude/projects` mesmo logados em contas diferentes. Se uma conta roda no Desktop e outra no CLI, diga ao AgentRelay qual é qual: `agentrelay account sources pessoal claude-desktop`. Sessões abertas pelo app ficam sempre com a conta escolhida.

### Codex, opencode e Antigravity

Instale o CLI e faça login normalmente; o `agentrelay setup` oferece cada agente que encontrar. Para adicionar na mão:

```bash
agentrelay account add "Codex" --provider codex             # usa ~/.codex
agentrelay account add "Codex Trabalho" --provider codex    # segunda conta em ~/.codex-trabalho
agentrelay account add "opencode" --provider opencode
agentrelay account add "Antigravity" --provider antigravity
agentrelay login <id>                                       # roda o login do próprio CLI no perfil certo
```

| Agente | Como o bridge conversa com ele | Um perfil por conta |
| --- | --- | --- |
| Codex | `codex app-server` (o mesmo protocolo JSON-RPC da extensão do VS Code) | `CODEX_HOME` (padrão `~/.codex`) |
| opencode | `opencode acp` ([Agent Client Protocol](https://agentclientprotocol.com)) | `XDG_DATA_HOME` (padrão `~/.local/share`); a configuração continua compartilhada |
| Antigravity | `agy acp` (Agent Client Protocol) | Não tem: o login fica no chaveiro do sistema, um por computador |

Os modos de permissão do app viram o equivalente de cada agente: no Codex, *Perguntar* = `untrusted`, *Aceitar edições* = `on-request` com `workspace-write`, *Planejar* = sandbox só leitura, *Sem perguntas* = `never` com acesso total. Nos agentes ACP, *Planejar* troca para o modo plano do agente, e *Aceitar edições* / *Sem perguntas* respondem sozinhos os pedidos de permissão. Sessões do Codex abertas no terminal ou no VS Code podem ser acompanhadas ao vivo; no opencode e no Antigravity o histórico abre como foto do momento. Se o CLI não estiver no `PATH` (ex.: `agy.exe` no Windows), use `--command <caminho completo>`.

## Configuração

Fica em `~/.agentrelay/config.json` (troque com `--config` ou com a variável `AGENTRELAY_CONFIG`). O CLI cuida dela, mas é um JSON simples; veja [`bridge/config.example.json`](bridge/config.example.json).

| Campo | O que faz |
| --- | --- |
| `accounts[].provider` | `claude`, `codex`, `opencode` ou `antigravity` |
| `accounts[].profileDir` | Pasta do perfil da conta (`CLAUDE_CONFIG_DIR`, `CODEX_HOME` ou o `XDG_DATA_HOME` do opencode). Vazio = a pasta padrão do CLI |
| `accounts[].command` | Caminho do executável do CLI quando ele não está no `PATH` |
| `accounts[].color` | Cor da conta no app |
| `accounts[].defaultModel` | Modelo padrão das sessões novas |
| `accounts[].useApiKey` | `true` mantém as chaves de API do ambiente (`ANTHROPIC_API_KEY` e, para Codex/opencode/Antigravity, também `OPENAI_API_KEY`/`CODEX_API_KEY`/`GEMINI_API_KEY`/`GOOGLE_API_KEY`) para cobrança por API. Por padrão elas são removidas para usar o login do próprio CLI |
| `projects` | Pastas favoritas oferecidas ao criar uma sessão |
| `defaultPermissionMode` | `default`, `acceptEdits`, `plan`, `auto` ou `bypassPermissions` |
| `tailscale.enabled` | `"auto"` (usa se estiver rodando), `true` ou `false` |
| `tailscale.serve` | `true` publica o AgentRelay com HTTPS na sua tailnet via `tailscale serve` |
| `host` / `port` | Onde o servidor escuta. Padrão `0.0.0.0:8787` |

> **Vindo da v0.1?** Ela lia `bridge/config.json`. Mova esse arquivo para `~/.agentrelay/config.json` (ou rode com `--config bridge/config.json`) antes do primeiro `agentrelay`; senão o setup cria um config novo, com outro token. No macOS/Linux, rode também `chmod 600` no arquivo que você usa de fato (`~/.agentrelay/config.json` ou `bridge/config.json`), porque um token existente é reaproveitado sem regravar o arquivo.

### Deixar rodando

No Windows, macOS ou Linux dá para manter o bridge no ar com o [pm2](https://pm2.keymetrics.io/) (`pm2 start agentrelay -- start`) ou, no Windows, com o NSSM.

## Acesso remoto com Tailscale

O [Tailscale](https://tailscale.com) é o jeito recomendado de acessar seu computador de qualquer lugar sem abrir portas.

1. Instale o Tailscale no computador e no celular, logados na mesma conta.
2. Rode `agentrelay`. Ele detecta o Tailscale e coloca `ws://seu-pc.sua-tailnet.ts.net:8787` no QR code.
3. Opcional, para HTTPS (`wss://`): ative o HTTPS da tailnet em [login.tailscale.com/admin/dns](https://login.tailscale.com/admin/dns) e responda "sim" no setup (ou use `"tailscale": { "serve": true }`). Assim você pode usar `"host": "127.0.0.1"`, e o servidor fica acessível só pela tailnet.

Sem Tailscale, o app funciona na mesma rede Wi-Fi pelo IP local do computador.

## Segurança

- O token do `config.json` dá controle total das sessões, e as sessões podem rodar comandos no seu computador. Mantenha o `~/.agentrelay/config.json` privado. No macOS/Linux ele é gravado com permissão `0600`; no Windows o acesso segue a ACL da pasta, que por padrão é o seu perfil de usuário; confira se nenhum outro usuário tem acesso a `%USERPROFILE%\.agentrelay` (Propriedades > Segurança).
- Na rede local sem Tailscale, o app conecta por `ws://` simples: o token e o tráfego da sessão **não são criptografados**. Use isso só em redes de confiança. O Tailscale criptografa as rotas dele, mas o QR code também traz o endereço da LAN e o app recorre a ele quando a tailnet não responde, enviando o token na URL. Para permitir só a rota HTTPS do `tailscale serve`, defina `"host": "127.0.0.1"` (e tire qualquer `--host` de como você inicia o bridge, porque ele sobrescreve o arquivo) e a rota direta pela LAN fica fechada; depois reinicie o bridge e pareie de novo cada celular com o novo QR code, porque os celulares guardam as URLs salvas antes (com `"host": "127.0.0.1"` o novo QR code não traz mais endereços da LAN, e o novo pareamento substitui os salvos).
- Prefira o Tailscale a expor a porta na internet. Para revogar o acesso, sem outro comando do `agentrelay` gravando o config ao mesmo tempo, rode `agentrelay pair --rotate` (apontando para o mesmo arquivo de config do servidor, via `--config` ou `AGENTRELAY_CONFIG`), reinicie o `agentrelay` (a instância em execução aceita o token antigo até lá) e pareie de novo com o QR code que o `agentrelay` reiniciado mostrar. Um token novo cria outra entrada no app, então remova a entrada antiga do PC em cada celular.
- O modo `bypassPermissions` deixa o agente agir sem pedir aprovação. Use só em pastas onde isso é aceitável.
- Relate vulnerabilidades em privado pelos [security advisories do GitHub](https://github.com/hadagalberto/AgentRelay/security/advisories/new), e não em issues públicas.

## Agentes suportados e roadmap

| Agente | Status |
| --- | --- |
| Claude Code (via Claude Agent SDK) | ✅ Suportado |
| OpenAI Codex (via `codex app-server`) | ✅ Suportado, um `CODEX_HOME` por conta |
| opencode (via ACP) | ✅ Suportado |
| Antigravity CLI (via ACP) | ✅ Suportado, uma conta por computador |

Também no roadmap:

- [ ] Notificações push com o app fechado
- [ ] Build para iOS
- [ ] Interface do app em inglês e espanhol
- [ ] Anexar imagens e arquivos pelo celular
- [ ] Visualização de diffs das edições
- [ ] Atalhos para slash commands e skills

### Adicionando um provider

Cada CLI de agente é um *provider* que implementa a interface `AgentProvider` de [`bridge/src/types.ts`](bridge/src/types.ts):

```ts
interface AgentProvider {
  kind: string;                                         // "codex", "opencode"…
  listHistory(account, limit): Promise<HistoryItem[]>;
  loadTranscript(account, nativeId): Promise<ChatEvent[]>;
  start(account, params, sink): LiveRun;                // emite eventos normalizados no sink
}
```

O app só entende os eventos normalizados (`ChatEvent`, `PermissionRequest`), então um provider novo aparece no app sem mudanças nele. Agentes que falam o [Agent Client Protocol](https://agentclientprotocol.com) só precisam de uma `AcpAgentSpec` (comando, argumentos e ambiente do perfil) em [`bridge/src/providers/acp.ts`](bridge/src/providers/acp.ts). Registre-o em `startServer` ([`bridge/src/server.ts`](bridge/src/server.ts)) e use `"provider": "<kind>"` na conta.

## Desenvolvimento

```bash
# Bridge / CLI (a partir da raiz do repositório)
cd bridge && npm install
npm run dev -- setup        # o mesmo que `agentrelay setup`, rodando do código

# App (em outro terminal, a partir da raiz)
cd app && npm install
npx expo run:android        # development build (o AdMob tem código nativo; o Expo Go não basta)
```

Estrutura:

```
bridge/             CLI `agentrelay`: servidor Node.js/TypeScript (Agent SDK + WebSocket + Tailscale)
app/                app Expo / React Native (Android; iOS depois)
.github/workflows/  CI (typecheck, lint) e build/release do APK e do CLI
docs/               guias (releases)
```

Builds e releases rodam no GitHub Actions; veja [docs/releases.md](docs/releases.md).

## Como contribuir

Issues e pull requests são bem-vindos. Antes de abrir um PR:

1. Rode `npm run typecheck` em `bridge/` e `npm run typecheck && npm run lint` em `app/`.
2. Mantenha as mudanças focadas e conte como você testou.
3. Os PRs passam pelo review automático do CodeRabbit, além do mantenedor.

Providers novos (Codex, opencode, Antigravity…) são especialmente bem-vindos.

## Licença

[MIT](LICENSE) © hadagalberto

O AgentRelay é um projeto independente, sem vínculo nem endosso da Anthropic, da OpenAI ou de outros fornecedores de agentes. Os nomes de produtos são marcas de seus respectivos donos.

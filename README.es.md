<div align="center">

<h1>
<picture>
  <source media="(prefers-color-scheme: light)" srcset="branding/logo-horizontal-claro.png">
  <img alt="AgentRelay" src="branding/logo-horizontal-escuro.png" width="360">
</picture>
</h1>

**Controla desde el móvil los agentes de programación que se ejecutan en tu ordenador, en varias cuentas a la vez.**

[![CI](https://github.com/hadagalberto/AgentRelay/actions/workflows/ci.yml/badge.svg)](https://github.com/hadagalberto/AgentRelay/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/hadagalberto/AgentRelay?include_prereleases&sort=semver)](https://github.com/hadagalberto/AgentRelay/releases)
[![Licencia: MIT](https://img.shields.io/badge/licencia-MIT-blue.svg)](LICENSE)
![Plataformas](https://img.shields.io/badge/app-Android%20%7C%20iOS%20(pronto)-3ddc84)
[![npm](https://img.shields.io/npm/v/@hadagalberto.junior/agentrelay?label=npm)](https://www.npmjs.com/package/@hadagalberto.junior/agentrelay)
![Node](https://img.shields.io/badge/node-%3E%3D20-339933)
![Bridge](https://img.shields.io/badge/bridge-Windows%20%7C%20macOS%20%7C%20Linux-555)

[English](README.md) · [Português (Brasil)](README.pt-BR.md) · **Español**

</div>

---

<p align="center">
  <img src="docs/screenshots/dark.png" alt="AgentRelay: sesiones, chat en vivo, historial y ordenadores (tema oscuro)" width="100%">
</p>
<p align="center"><sub>Tema oscuro por defecto, con tema claro (<a href="docs/screenshots/light.png">verlo</a>) o siguiendo el sistema.</sub></p>

AgentRelay reúne en una sola app todas las sesiones de agentes que ejecutas en tus máquinas. Dos (o diez) cuentas de Claude Code, en uno o varios ordenadores, en una única lista: conversa con ellas, aprueba herramientas, responde a las preguntas del agente, cambia el modo de permisos y retoma sesiones anteriores estés donde estés.

Las apps oficiales solo ven una cuenta a la vez. AgentRelay está pensado para quienes mantienen varias suscripciones en paralelo y, desde el principio, para admitir también otros CLI de agentes.

## Contenido

- [Funciones](#funciones)
- [Cómo funciona](#cómo-funciona)
- [Inicio rápido](#inicio-rápido)
- [Comandos del CLI](#comandos-del-cli)
- [Configuración](#configuración)
- [Acceso remoto con Tailscale](#acceso-remoto-con-tailscale)
- [Seguridad](#seguridad)
- [Agentes compatibles y hoja de ruta](#agentes-compatibles-y-hoja-de-ruta)
- [Desarrollo](#desarrollo)
- [Cómo contribuir](#cómo-contribuir)
- [Licencia](#licencia)

## Funciones

- **Varias cuentas, una lista.** Cada cuenta se ejecuta en un perfil aislado y las sesiones de todas aparecen juntas, cada una con su color.
- **Varios ordenadores.** Empareja tantas máquinas como quieras; la app mantiene una conexión con cada una.
- **Chat completo.** Envía prompts, sigue las herramientas y sus resultados en tiempo real e interrumpe al agente.
- **Aprobaciones en el móvil.** Cuando el agente quiere ejecutar un comando o editar un archivo, permites, deniegas o "permites siempre" desde una tarjeta. Las preguntas de opción múltiple y la aprobación de planes también funcionan.
- **Modos de permisos y modelos.** Alterna entre `default`, `acceptEdits`, `plan`, `auto` y `bypassPermissions`, y cambia de modelo a mitad de sesión.
- **Sesiones de la terminal y del escritorio en vivo.** Las sesiones abiertas en la terminal o en una app de escritorio aparecen en el Historial con la etiqueta **en vivo** (**ao vivo** en la app, que por ahora está en portugués) si tuvieron actividad en los últimos 2 minutos. Ábrela para seguirla en tiempo real o continúa desde el móvil sin detener el ordenador (ver abajo).
- **Continuar desde el móvil sin detener el ordenador.** Abre Claude Code con `agentrelay claude` en lugar de `claude`: la sesión sigue en la terminal y la app envía mensajes y responde las solicitudes de permiso en esa misma conversación (vale la primera respuesta, del ordenador o del móvil). Para sesiones abiertas de otra forma, como en Claude Desktop, **Continuar en una copia** (**Continuar numa cópia** en la app) sigue con una copia de la conversación y deja la original intacta.
- **Historial y reanudación.** Consulta las sesiones que ya están en disco para cada cuenta, incluidas las abiertas en la terminal o en una app de escritorio, lee la transcripción y continúalas desde el móvil.
- **Tema oscuro y claro.** Aspecto limpio y nativo, oscuro por defecto, con tema claro o siguiendo el sistema.
- **Windows, macOS y Linux.** El bridge se prueba en los tres en CI.
- **Tu entorno, intacto.** `CLAUDE.md`, ajustes, servidores MCP y skills se cargan igual que en la terminal.
- **Instalación con un comando.** `npm install -g @hadagalberto.junior/agentrelay` y un asistente que encuentra tus cuentas y muestra un código QR para emparejar la app.
- **Sin servidor intermediario.** El móvil habla directamente con tu ordenador, con autenticación por token e integración con Tailscale (cifrado con WireGuard, y HTTPS opcional mediante `tailscale serve`).

## Cómo funciona

```
┌────────────── Ordenador ───────────────────┐            ┌──── Móvil ─────┐
│  agentrelay (bridge Node.js)               │            │  AgentRelay    │
│   ├─ cuenta "personal" → Claude Agent SDK  │  WebSocket │  • una lista   │
│   ├─ cuenta "trabajo"  → Claude Agent SDK  ├────────────┤  • chat        │
│   └─ Codex · opencode · Antigravity        │ Tailscale  │  • aprobaciones│
│      cada cuenta = su carpeta de perfil    │  o LAN     │  • historial   │
└────────────────────────────────────────────┘            └────────────────┘
```

- El **bridge** es un pequeño servidor Node.js que se ejecuta en tu ordenador. Abre las sesiones mediante el [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) oficial, que ejecuta el propio Claude Code. Cada cuenta usa su carpeta de perfil (`CLAUDE_CONFIG_DIR`) con la sesión iniciada en tu suscripción Pro o Max. No se usan API privadas.
- La **app** (React Native + Expo) se conecta a uno o varios bridges mediante un WebSocket autenticado y reúne todas las sesiones en una sola vista.
- El protocolo entre ambos solo conoce eventos normalizados (mensajes, herramientas, solicitudes de permiso). Eso permite añadir nuevos CLI sin cambiar la app.

> Seguir una sesión de la terminal o del escritorio solo lee el archivo de la transcripción; el bridge nunca escribe en él. Para escribir en la sesión abierta, esta debe haberse abierto con `agentrelay claude` (abajo). Si no, **Continuar en una copia** sigue con una copia (ID nuevo) sin tocar la original, y **Asumir** continúa la misma conversación desde el móvil, así que cierra antes la terminal o la ventana del escritorio.

### Continuar desde el móvil sin detener el ordenador (`agentrelay claude`)

Usa los [canales de Claude Code](https://code.claude.com/docs/en/channels), una función en *research preview*. Con el bridge en marcha, abre Claude Code así:

```bash
agentrelay claude                    # una sola cuenta
agentrelay claude trabajo            # elige la cuenta
agentrelay claude trabajo -- --resume <id>   # lo que va después de -- es para claude
```

AgentRelay abre `claude` con el servidor MCP del canal solo para esa sesión (no cambia tu `~/.claude.json`). En la primera pantalla, acepta el aviso "development channels" con **I am using this for local development**: los canales de terceros aún no están en la lista aprobada por Anthropic. En la app, la sesión muestra un icono de móvil en el Historial y su pantalla gana un cuadro de mensaje y las solicitudes de permiso de la terminal.

Requisitos y límites:
- Claude Code reciente, con sesión iniciada en claude.ai (Pro y Max funcionan sin más) o con una API key de Console. En planes Team y Enterprise, el propietario de la organización debe [habilitar los canales](https://code.claude.com/docs/en/channels#enterprise-controls); hasta entonces Claude Code avisa al iniciar y el mensaje del móvil no aparece en la conversación. No disponible en Bedrock, Vertex ni Foundry.
- Funciona con Claude Code en la terminal. Claude Desktop no carga canales: usa **Continuar en una copia**.
- `/clear` cambia el ID de la sesión y el móvil pierde el vínculo: ábrela de nuevo con `agentrelay claude -- --resume`.

## Inicio rápido

### 1. En el ordenador

Requisitos: **Node.js 20+** y [Claude Code](https://code.claude.com/docs/en/setup) instalado.

```bash
npm install -g @hadagalberto.junior/agentrelay
agentrelay
```

En la primera ejecución, un asistente:

1. encuentra las cuentas de Claude Code que ya existen en la máquina (`~/.claude`, `~/.claude-*`, `CLAUDE_CONFIG_DIR`);
2. inicia sesión en las cuentas que lo necesiten;
3. detecta Tailscale y ofrece HTTPS;
4. pregunta por tus carpetas de proyecto favoritas;
5. inicia el servidor y muestra un **código QR**.

> El paquete en npm es `@hadagalberto.junior/agentrelay`; el comando que instala es `agentrelay`. Las releases normalmente también incluyen el paquete como `.tgz` en la [página de releases](https://github.com/hadagalberto/AgentRelay/releases).

### 2. En el móvil

Descarga el APK de la [última release](https://github.com/hadagalberto/AgentRelay/releases), instálalo, toca **Parear um PC** ("Emparejar un PC") y escanea el código QR. Por ahora la interfaz de la app está en portugués; el español y el inglés están en la hoja de ruta, igual que la versión para iOS.

## Comandos del CLI

| Comando | Qué hace |
| --- | --- |
| `agentrelay` | Configura la primera vez y después inicia el servidor |
| `agentrelay setup` | Asistente: cuentas, inicio de sesión, Tailscale y carpetas |
| `agentrelay start [--port N] [--host H]` | Inicia el servidor y muestra el código QR |
| `agentrelay pair [--rotate]` | Vuelve a mostrar el código QR (`--rotate` genera un token nuevo) |
| `agentrelay accounts` | Lista las cuentas y el estado de su sesión |
| `agentrelay account add [nombre] [--provider p] [--dir carpeta] [--default] [--command exe]` | Añade una cuenta. `--provider` es `claude` (por defecto), `codex`, `opencode` o `antigravity`; `--default` usa la carpeta por defecto del CLI |
| `agentrelay account remove <id>` | Quita la cuenta de AgentRelay (conserva el perfil de Claude) |
| `agentrelay account sources [id] [orígenes]` | Muestra qué app grabó cada sesión, o asigna orígenes (`cli`, `claude-desktop`, `claude-vscode`) a una cuenta |
| `agentrelay login <id>` | Inicia sesión en una cuenta (abre el navegador) |
| `agentrelay claude [cuenta] [-- args]` | Abre Claude Code en la terminal vinculado al móvil: la app conversa y responde solicitudes en esa sesión sin detenerla |
| `agentrelay project add <carpeta>` / `remove <carpeta>` | Gestiona los accesos directos a carpetas de la app |
| `agentrelay --config <archivo>` | Usa otro archivo de configuración |
| `agentrelay --version` / `--help` | Versión y ayuda |

Las cuentas nuevas se guardan en `~/.claude-<id>`. Si ya usas una segunda cuenta con `CLAUDE_CONFIG_DIR`, el asistente la encuentra, o puedes indicarla con `agentrelay account add "Trabajo" --dir <carpeta>`.

Claude Desktop y el CLI guardan el historial en `~/.claude/projects` aunque usen cuentas distintas. Si una cuenta corre en Desktop y otra en el CLI, indícale a AgentRelay cuál es cuál: `agentrelay account sources personal claude-desktop`. Las sesiones abiertas desde la app siempre conservan la cuenta elegida.

### Codex, opencode y Antigravity

Instala el CLI e inicia sesión como siempre; `agentrelay setup` ofrece cada agente que encuentre. Para añadirlo a mano:

```bash
agentrelay account add "Codex" --provider codex            # usa ~/.codex
agentrelay account add "Codex Trabajo" --provider codex    # segunda cuenta en ~/.codex-trabajo
agentrelay account add "opencode" --provider opencode
agentrelay account add "Antigravity" --provider antigravity
agentrelay login <id>                                      # ejecuta el inicio de sesión del propio CLI con el perfil correcto
```

| Agente | Cómo habla el bridge con él | Un perfil por cuenta |
| --- | --- | --- |
| Codex | `codex app-server` (el mismo protocolo JSON-RPC que la extensión de VS Code) | `CODEX_HOME` (por defecto `~/.codex`) |
| opencode | `opencode acp` ([Agent Client Protocol](https://agentclientprotocol.com)) | `XDG_DATA_HOME` (por defecto `~/.local/share`); la configuración sigue compartida |
| Antigravity | `agy acp` (Agent Client Protocol) | No disponible: la sesión vive en el llavero del sistema, una por computadora |

Los modos de permiso de la app se traducen a cada agente: en Codex, *Preguntar* = `untrusted`, *Aceptar ediciones* = `on-request` con `workspace-write`, *Planificar* = sandbox de solo lectura, *Sin preguntas* = `never` con acceso total. En los agentes ACP, *Planificar* cambia al modo plan del agente, y *Aceptar ediciones* / *Sin preguntas* responden solos las solicitudes de permiso. Las sesiones de Codex abiertas en la terminal o en VS Code se pueden seguir en vivo; en opencode y Antigravity el historial se abre como una instantánea. Si el CLI no está en el `PATH` (p. ej. `agy.exe` en Windows), usa `--command <ruta completa>`.

## Configuración

Está en `~/.agentrelay/config.json` (cámbiala con `--config` o con la variable `AGENTRELAY_CONFIG`). El CLI la gestiona por ti, pero es un JSON sencillo; consulta [`bridge/config.example.json`](bridge/config.example.json).

| Campo | Qué hace |
| --- | --- |
| `accounts[].provider` | `claude`, `codex`, `opencode` o `antigravity` |
| `accounts[].profileDir` | Carpeta del perfil de la cuenta (`CLAUDE_CONFIG_DIR`, `CODEX_HOME` o el `XDG_DATA_HOME` de opencode). Vacío = la carpeta por defecto del CLI |
| `accounts[].command` | Ruta del ejecutable del CLI cuando no está en el `PATH` |
| `accounts[].color` | Color de la cuenta en la app |
| `accounts[].defaultModel` | Modelo por defecto de las sesiones nuevas |
| `accounts[].useApiKey` | `true` conserva las claves de API del entorno (`ANTHROPIC_API_KEY` y, para Codex/opencode/Antigravity, también `OPENAI_API_KEY`/`CODEX_API_KEY`/`GEMINI_API_KEY`/`GOOGLE_API_KEY`) para facturación por API. Por defecto se eliminan para usar el login del propio CLI |
| `projects` | Carpetas favoritas que se ofrecen al crear una sesión |
| `defaultPermissionMode` | `default`, `acceptEdits`, `plan`, `auto` o `bypassPermissions` |
| `tailscale.enabled` | `"auto"` (lo usa si está en ejecución), `true` o `false` |
| `tailscale.serve` | `true` publica AgentRelay con HTTPS en tu tailnet mediante `tailscale serve` |
| `host` / `port` | Dónde escucha el servidor. Por defecto `0.0.0.0:8787` |

> **¿Vienes de la v0.1?** Leía `bridge/config.json`. Mueve ese archivo a `~/.agentrelay/config.json` (o ejecuta con `--config bridge/config.json`) antes del primer `agentrelay`; si no, el asistente crea una configuración nueva con otro token. En macOS/Linux, ejecuta también `chmod 600` sobre el archivo que realmente usas (`~/.agentrelay/config.json` o `bridge/config.json`), porque un token existente se reutiliza sin reescribir el archivo.

### Mantenerlo en ejecución

En Windows, macOS o Linux puedes mantener el bridge activo con [pm2](https://pm2.keymetrics.io/) (`pm2 start agentrelay -- start`) o, en Windows, con NSSM.

## Acceso remoto con Tailscale

[Tailscale](https://tailscale.com) es la forma recomendada de llegar a tu ordenador desde cualquier lugar sin abrir puertos.

1. Instala Tailscale en el ordenador y en el móvil, con la misma cuenta.
2. Ejecuta `agentrelay`. Detecta Tailscale y pone `ws://tu-pc.tu-tailnet.ts.net:8787` en el código QR.
3. Opcional, para HTTPS (`wss://`): activa HTTPS en tu tailnet en [login.tailscale.com/admin/dns](https://login.tailscale.com/admin/dns) y responde "sí" en el asistente (o usa `"tailscale": { "serve": true }`). Así puedes usar `"host": "127.0.0.1"` y el servidor solo será accesible desde la tailnet.

Sin Tailscale, la app funciona en la misma red Wi-Fi con la IP local del ordenador.

## Seguridad

- El token de `config.json` da control total de tus sesiones, y las sesiones pueden ejecutar comandos en tu ordenador. Mantén `~/.agentrelay/config.json` en privado. En macOS/Linux se escribe con permisos `0600`; en Windows el acceso sigue la ACL de la carpeta, que por defecto es tu perfil de usuario; comprueba que ningún otro usuario tenga acceso a `%USERPROFILE%\.agentrelay` (Propiedades > Seguridad).
- En la red local sin Tailscale, la app se conecta por `ws://` simple: el token y el tráfico de la sesión **no van cifrados**. Úsalo solo en redes de confianza. Tailscale cifra sus propias rutas, pero el código QR también incluye la dirección de la LAN y la app recurre a ella cuando la tailnet no responde, enviando el token en la URL. Para permitir solo la ruta HTTPS de `tailscale serve`, define `"host": "127.0.0.1"` (y quita cualquier `--host` de cómo inicias el bridge, porque sobrescribe el archivo) y la ruta directa por la LAN queda cerrada; después reinicia el bridge y vuelve a emparejar cada móvil con el nuevo código QR, porque los móviles conservan las URLs guardadas antes (con `"host": "127.0.0.1"` el nuevo código QR ya no incluye direcciones de la LAN, y el nuevo emparejamiento sustituye las guardadas).
- Prefiere Tailscale a exponer el puerto en internet. Para revocar el acceso, sin otro comando de `agentrelay` escribiendo la configuración al mismo tiempo, ejecuta `agentrelay pair --rotate` (apuntando al mismo archivo de configuración del servidor, con `--config` o `AGENTRELAY_CONFIG`), reinicia `agentrelay` (la instancia en ejecución acepta el token antiguo hasta entonces) y vuelve a emparejar con el código QR que muestre el `agentrelay` reiniciado. Un token nuevo crea otra entrada en la app, así que elimina la entrada antigua del PC en cada móvil.
- El modo `bypassPermissions` permite que el agente actúe sin pedir aprobación. Úsalo solo en carpetas donde eso sea aceptable.
- Informa de vulnerabilidades en privado mediante los [security advisories de GitHub](https://github.com/hadagalberto/AgentRelay/security/advisories/new), no en issues públicas.

## Agentes compatibles y hoja de ruta

| Agente | Estado |
| --- | --- |
| Claude Code (mediante Claude Agent SDK) | ✅ Compatible |
| OpenAI Codex (mediante `codex app-server`) | ✅ Compatible, un `CODEX_HOME` por cuenta |
| opencode (mediante ACP) | ✅ Compatible |
| Antigravity CLI (mediante ACP) | ✅ Compatible, una cuenta por computadora |

También en la hoja de ruta:

- [ ] Notificaciones push con la app cerrada
- [ ] Versión para iOS
- [ ] Interfaz de la app en inglés y español
- [ ] Adjuntar imágenes y archivos desde el móvil
- [ ] Vista de diffs de las ediciones
- [ ] Atajos para slash commands y skills

### Añadir un provider

Cada CLI de agente es un *provider* que implementa la interfaz `AgentProvider` de [`bridge/src/types.ts`](bridge/src/types.ts):

```ts
interface AgentProvider {
  kind: string;                                         // "codex", "opencode"…
  listHistory(account, limit): Promise<HistoryItem[]>;
  loadTranscript(account, nativeId): Promise<ChatEvent[]>;
  start(account, params, sink): LiveRun;                // emite eventos normalizados al sink
}
```

La app solo entiende los eventos normalizados (`ChatEvent`, `PermissionRequest`), así que un provider nuevo aparece en la app sin cambiarla. Los agentes que hablan el [Agent Client Protocol](https://agentclientprotocol.com) solo necesitan una `AcpAgentSpec` (comando, argumentos y entorno del perfil) en [`bridge/src/providers/acp.ts`](bridge/src/providers/acp.ts). Regístralo en `startServer` ([`bridge/src/server.ts`](bridge/src/server.ts)) y usa `"provider": "<kind>"` en la cuenta.

## Desarrollo

```bash
# Bridge / CLI (desde la raíz del repositorio)
cd bridge && npm install
npm run dev -- setup        # igual que `agentrelay setup`, ejecutando el código fuente

# App (en otra terminal, desde la raíz)
cd app && npm install
npx expo run:android        # development build (AdMob tiene código nativo; Expo Go no alcanza)
```

Estructura:

```
bridge/             CLI `agentrelay`: servidor Node.js/TypeScript (Agent SDK + WebSocket + Tailscale)
app/                app Expo / React Native (Android; iOS más adelante)
.github/workflows/  CI (typecheck, lint) y build/release del APK y del CLI
docs/               guías (releases)
```

Los builds y las releases se ejecutan en GitHub Actions; consulta [docs/releases.md](docs/releases.md).

## Cómo contribuir

Las issues y los pull requests son bienvenidos. Antes de abrir un PR:

1. Ejecuta `npm run typecheck` en `bridge/` y `npm run typecheck && npm run lint` en `app/`.
2. Mantén los cambios acotados y explica cómo los probaste.
3. Los PR pasan por la revisión automática de CodeRabbit, además de la del mantenedor.

Los providers nuevos (Codex, opencode, Antigravity…) son especialmente bienvenidos.

## Licencia

[MIT](LICENSE) © hadagalberto

AgentRelay es un proyecto independiente, sin vínculo ni respaldo de Anthropic, OpenAI ni otros proveedores de agentes. Los nombres de productos son marcas de sus respectivos propietarios.

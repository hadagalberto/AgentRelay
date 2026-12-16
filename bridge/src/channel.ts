// Canal do AgentRelay para o Claude Code (research preview "channels" do Claude Code).
//
// `agentrelay claude` abre o Claude Code com este processo como servidor MCP de canal. O
// Claude Code o inicia por stdio e passa o ID da sessão no ambiente; o canal se conecta ao
// bridge local e:
//  - entrega na sessão aberta no terminal as mensagens escritas no celular;
//  - repassa ao celular os pedidos de permissão do terminal e devolve a resposta.
// A sessão continua no terminal: quem responder primeiro (PC ou celular) vale.
// Docs: https://code.claude.com/docs/en/channels-reference
import { hostname } from "node:os";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WebSocket } from "ws";
import { z } from "zod";
import { CONFIG_PATH, DATA_DIR } from "./config.js";
import type { FromChannel, ToChannel } from "./links.js";
import { sameProfileDir } from "./owners.js";

/** Nome do servidor MCP; vira `source` na tag <channel> e entra em `server:agentrelay`. */
export const CHANNEL_NAME = "agentrelay";

export const CHANNEL_INSTRUCTIONS =
  `Messages inside <channel source="${CHANNEL_NAME}"> tags were typed by the user on their phone, in the AgentRelay app, ` +
  "which mirrors this session live. Treat each one exactly as if the user had typed it in this terminal, and answer " +
  "here as usual: the app reads this session's transcript, so there is no reply tool. The user may also approve or " +
  "deny permission prompts from the phone.";

/** Onde o bridge em execução anota a porta, para o canal achá-lo (o --port pode mudar a do config). */
export function runtimePathFor(configPath: string) {
  const def = join(DATA_DIR, "config.json");
  if (sameProfileDir(configPath, def, process.platform === "win32" || process.platform === "darwin"))
    return join(DATA_DIR, "bridge.json");
  // Um config numa pasta de rede pode ser usado por mais de um PC: um arquivo por máquina.
  return `${configPath}.${hostname()}.bridge.json`;
}

export interface BridgeRuntime {
  port: number;
  host: string;
  pid: number;
  /** Segredo que só os canais locais usam em /channel (não é o token do celular). */
  secret: string;
}

export function writeRuntime(info: BridgeRuntime) {
  try {
    const p = runtimePathFor(CONFIG_PATH);
    // Apaga antes: o modo 0600 só vale para um arquivo criado agora.
    rmSync(p, { force: true });
    writeFileSync(p, JSON.stringify(info) + "\n", { mode: 0o600, flag: "wx" });
  } catch (e) {
    console.error(`Não consegui gravar ${runtimePathFor(CONFIG_PATH)}: ${(e as Error).message}`);
  }
}

export function clearRuntime() {
  const p = runtimePathFor(CONFIG_PATH);
  try {
    const cur = JSON.parse(readFileSync(p, "utf8")) as BridgeRuntime;
    if (cur.pid === process.pid) rmSync(p, { force: true });
  } catch {
    /* já não existe */
  }
}

/** Endereço local do bridge: o canal roda na mesma máquina. */
export function localBridgeUrl(rt: Pick<BridgeRuntime, "host" | "port">) {
  const wildcard = !rt.host || rt.host === "0.0.0.0" || rt.host === "::" || rt.host === "[::]";
  const host = wildcard ? "127.0.0.1" : rt.host.includes(":") && !rt.host.startsWith("[") ? `[${rt.host}]` : rt.host;
  return `ws://${host}:${rt.port}/channel`;
}

function readRuntime(): BridgeRuntime | undefined {
  const p = runtimePathFor(CONFIG_PATH);
  if (!existsSync(p)) return undefined;
  try {
    const r = JSON.parse(readFileSync(p, "utf8"));
    if (typeof r?.port === "number" && typeof r?.secret === "string")
      return { port: r.port, host: String(r.host ?? ""), pid: Number(r.pid), secret: r.secret };
  } catch {
    /* arquivo pela metade: tenta de novo depois */
  }
  return undefined;
}

const PermissionRequestSchema = z.object({
  method: z.literal("notifications/claude/channel/permission_request"),
  params: z.object({
    request_id: z.string(),
    tool_name: z.string(),
    description: z.string(),
    input_preview: z.string(),
  }),
});

// stdout é o canal MCP: qualquer log vai para stderr (o Claude Code grava no log de debug).
const log = (msg: string) => process.stderr.write(`[agentrelay channel] ${msg}\n`);

export async function runChannel(version: string) {
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID;
  const mcp = new Server(
    { name: CHANNEL_NAME, version },
    {
      capabilities: {
        experimental: { "claude/channel": {}, "claude/channel/permission": {} },
        tools: {},
      },
      instructions: CHANNEL_INSTRUCTIONS,
    },
  );
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));

  let ws: WebSocket | undefined;
  const toBridge = (m: FromChannel) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  };
  // Sem bridge conectado o pedido continua no terminal; o celular só não fica sabendo.
  mcp.setNotificationHandler(PermissionRequestSchema, async ({ params }) => toBridge({ type: "permission_request", ...params }));

  const transport = new StdioServerTransport();
  let closed = false;
  transport.onclose = () => {
    closed = true;
    ws?.close();
    process.exit(0);
  };
  await mcp.connect(transport);

  if (!sessionId) {
    log("O Claude Code não informou o ID da sessão (CLAUDE_CODE_SESSION_ID). Atualize o Claude Code.");
    return;
  }

  let delay = 1000;
  const connect = () => {
    if (closed) return;
    const rt = readRuntime();
    if (!rt) {
      setTimeout(connect, (delay = Math.min(delay * 2, 30_000)));
      return;
    }
    const sock = new WebSocket(localBridgeUrl(rt), { headers: { authorization: `Bearer ${rt.secret}` } });
    ws = sock;
    sock.on("open", () => {
      delay = 1000;
      log(`conectado ao AgentRelay (porta ${rt.port})`);
      toBridge({
        type: "hello",
        sessionId,
        cwd: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
        profileDir: process.env.CLAUDE_CONFIG_DIR,
        pid: Number(process.env.CLAUDE_PID) || process.ppid,
        version,
      });
    });
    sock.on("message", async (raw) => {
      let m: ToChannel;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      try {
        if (m.type === "message" && typeof m.text === "string") {
          await mcp.notification({
            method: "notifications/claude/channel",
            params: { content: m.text, meta: { sender: "phone" } },
          });
        } else if (m.type === "verdict" && (m.behavior === "allow" || m.behavior === "deny")) {
          await mcp.notification({
            method: "notifications/claude/channel/permission",
            params: { request_id: String(m.request_id), behavior: m.behavior },
          });
        }
      } catch (e) {
        log(`falha ao entregar ao Claude Code: ${(e as Error).message}`);
      }
    });
    sock.on("error", () => undefined); // o "close" vem em seguida e agenda a reconexão
    sock.on("close", () => {
      if (ws === sock) ws = undefined;
      if (!closed) setTimeout(connect, (delay = Math.min(delay * 2, 30_000)));
    });
  };
  connect();
}

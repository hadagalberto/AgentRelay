import { randomBytes, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { readdirSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { homedir, hostname } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import qrcode from "qrcode-terminal";
import { WebSocket, WebSocketServer } from "ws";
import { clearRuntime, writeRuntime } from "./channel.js";
import { CONFIG_PATH, type BridgeConfig } from "./config.js";
import { Hub } from "./hub.js";
import { ChannelLinks, type FromChannel } from "./links.js";
import { sameProfileDir } from "./owners.js";
import { ANTIGRAVITY, AcpProvider, OPENCODE } from "./providers/acp.js";
import { ClaudeProvider } from "./providers/claude.js";
import { CodexProvider } from "./providers/codex.js";
import { discoverEndpoints, pairingLink, tailscaleServeOff, type Endpoint } from "./remote.js";
import type { AgentProvider, PermissionMode } from "./types.js";

// Lido do package.json (src/ e dist/ ficam no mesmo nível dele).
export const VERSION: string = createRequire(import.meta.url)("../package.json").version;

/** Mostra os endereços, o QR code e o link de pareamento. */
export function printPairing(token: string, endpoints: Endpoint[]) {
  console.log("\nEndereços para o app:");
  for (const e of endpoints) console.log(`  • ${e.label}: ${e.url}`);
  const link = pairingLink(token, endpoints);
  console.log("\nNo app AgentRelay: Parear um PC > Ler QR code\n");
  qrcode.generate(link, { small: true }, (q) => console.log(q));
  console.log(`Ou cole este link no app:\n${link}\n`);
}

/**
 * Conexão vinda desta máquina: loopback, ou origem igual ao endereço local do socket (bridge com
 * --host num IP específico; um cliente remoto não tem como origem o IP local da conexão).
 */
function isLocalPeer(remote?: string, local?: string) {
  if (!remote) return false;
  if (remote === "::1" || remote.startsWith("127.") || remote.startsWith("::ffff:127.")) return true;
  return !!local && remote === local;
}

export function startServer(cfg: BridgeConfig) {
  // Um provider por CLI. Os que falam ACP (Agent Client Protocol) só precisam de uma AcpAgentSpec.
  const providers = new Map<string, AgentProvider>();
  for (const p of [new ClaudeProvider(), new CodexProvider(), new AcpProvider(OPENCODE), new AcpProvider(ANTIGRAVITY)])
    providers.set(p.kind, p);

  const hub = new Hub(cfg, providers);
  const links = new ChannelLinks();

  // Segredo próprio dos canais, renovado a cada início e gravado só no bridge.json local (0600):
  // o token de pareamento do celular não serve para se passar por uma sessão do PC.
  const channelSecret = randomBytes(24).toString("hex");

  function authorized(req: IncomingMessage, expectedToken = cfg.token): boolean {
    const url = new URL(req.url ?? "/", "http://x");
    const header = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    const given = Buffer.from(header || url.searchParams.get("token") || "");
    const expected = Buffer.from(expectedToken);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  const http = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, name: "agentrelay", version: VERSION }));
      return;
    }
    res.writeHead(404).end();
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  // Canais do Claude Code abertos com `agentrelay claude` (sempre na mesma máquina).
  const channelWss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  http.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const isChannel = path === "/channel";
    if (path !== "/ws" && path !== "/" && !isChannel) return socket.destroy();
    const ok = isChannel
      ? authorized(req, channelSecret) && isLocalPeer(req.socket.remoteAddress, req.socket.localAddress)
      : authorized(req);
    if (!ok) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return socket.destroy();
    }
    const target = isChannel ? channelWss : wss;
    target.handleUpgrade(req, socket, head, (ws) => target.emit("connection", ws, req));
  });

  interface Client {
    ws: WebSocket;
    subs: Set<string>;
    /**
     * Transcrições externas acompanhadas ao vivo: "conta\nidNativo" -> parar e a pasta de perfil da
     * cópia que está sendo lida (só Claude).
     */
    follows: Map<string, { stop: () => void; profileDir?: string }>;
    /** Pedido de follow mais recente por chave; um unfollow no meio da leitura o invalida. */
    followReqs: Map<string, object>;
    alive: boolean;
  }
  const clients = new Set<Client>();

  function send(c: Client, msg: unknown) {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(JSON.stringify(msg));
  }
  function broadcast(msg: unknown, filter?: (c: Client) => boolean) {
    for (const c of clients) if (!filter || filter(c)) send(c, msg);
  }

  hub.on("session", (info) => broadcast({ type: "session", session: info }));
  hub.on("removed", (sessionId) => broadcast({ type: "removed", sessionId }));
  hub.on("event", (sessionId, event) => broadcast({ type: "event", sessionId, event }, (c) => c.subs.has(sessionId)));
  hub.on("permission", (request, session) => broadcast({ type: "permission", request, session }));
  /**
   * Pasta de perfil da conversa que este app está lendo: a do follow dele (fixa desde que começou)
   * ou, sem follow, a cópia mais recente.
   */
  const readingDir = (c: Client, accountId: string, nativeId: string) =>
    c.follows.has(`${accountId}\n${nativeId}`)
      ? c.follows.get(`${accountId}\n${nativeId}`)!.profileDir
      : hub.transcriptProfileDir(accountId, nativeId);

  /** O terminal ligado grava em outra cópia da sessão que não a lida em `reading`. */
  const otherCopy = (reading: string | undefined, nativeId: string) => {
    const linked = links.profileDir(nativeId);
    return !!reading && !!linked && !sameProfileDir(reading, linked);
  };

  /**
   * O terminal ligado precisa usar a mesma pasta de perfil da transcrição que o app está lendo.
   * Sem isso, quem lê uma versão da conversa mandaria texto para o terminal de outra.
   */
  const samePcCopy = (c: Client, accountId: unknown, nativeId: string) => {
    if (!accountId) return; // app antigo
    const reading = readingDir(c, String(accountId), nativeId);
    if (otherCopy(reading, nativeId))
      throw new Error(
        `O terminal ligado usa outra pasta de perfil (${links.profileDir(nativeId)}) do que a conversa mostrada aqui (${reading}).`,
      );
  };

  /**
   * Vínculo como este app deve ver para a conversa que ele lê: se o terminal ligado grava em outra
   * cópia, a tela não mostra o vínculo nem os pedidos dele (e oferece continuar numa cópia).
   */
  const linkFor = (reading: string | undefined, nativeId: string) => {
    const info = links.info(nativeId);
    return info.linked && otherCopy(reading, nativeId) ? { linked: false, permissions: [], otherCopy: true } : info;
  };

  links.on("change", (nativeId) => {
    for (const c of clients) {
      let sent = false;
      for (const [key, f] of c.follows) {
        const [accountId, id] = key.split("\n");
        if (id !== nativeId) continue;
        send(c, { type: "pc_link", accountId, nativeId, ...linkFor(f.profileDir, nativeId) });
        sent = true;
      }
      // Quem não acompanha a sessão recebe o vínculo cru (apps antigos e listas).
      if (!sent) send(c, { type: "pc_link", nativeId, ...links.info(nativeId) });
    }
  });
  links.on("permission", (nativeId, request) => {
    // Conta e pasta vão junto para o toque na notificação abrir a conversa certa.
    const dir = links.profileDir(nativeId);
    const accountId = dir ? hub.ownerOf(nativeId, dir) : undefined;
    broadcast({ type: "pc_permission", nativeId, request, accountId, cwd: links.cwd(nativeId) });
  });

  channelWss.on("connection", (ws) => {
    const ch = links.attach((m) => {
      // Canal fechando: avisa quem mandou em vez de descartar em silêncio.
      if (ws.readyState !== WebSocket.OPEN) throw new Error("A sessão está se desligando do AgentRelay no PC");
      ws.send(JSON.stringify(m));
    });
    // Frame inválido ou grande demais vira "error" no socket; sem listener derrubaria o bridge.
    ws.on("error", () => ws.terminate());
    ws.on("message", (raw) => {
      try {
        ch.receive(JSON.parse(raw.toString()) as FromChannel);
      } catch (e) {
        ws.close(1008, String((e as Error).message).slice(0, 120));
      }
    });
    ws.on("close", ch.close);
  });

  /** Lista subpastas para o app escolher onde abrir uma sessão. */
  function listDirs(path?: string) {
    const base = resolve(path || homedir());
    const entries = readdirSync(base, { withFileTypes: true })
      .filter((e) => {
        if (e.name.startsWith(".") || e.name.startsWith("$")) return false;
        if (e.isDirectory()) return true;
        if (e.isSymbolicLink()) {
          try {
            return statSync(join(base, e.name)).isDirectory();
          } catch {
            return false;
          }
        }
        return false;
      })
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
    const parent = dirname(base);
    return { path: base, parent: parent !== base ? parent : null, root: parse(base).root, dirs: entries };
  }

  type Handler = (c: Client, m: any) => Promise<unknown> | unknown;
  const handlers: Record<string, Handler> = {
    hello: () => ({
      // features: o que este bridge sabe fazer, para o app não pedir algo que um bridge antigo ignoraria.
      server: { name: hostname(), version: VERSION, platform: process.platform, features: ["fork", "pc_link"] },
      accounts: hub.accounts(),
      projects: hub.projects(),
      sessions: hub.list(),
    }),
    sessions: () => hub.list(),
    history: async (_c, m) =>
      (await hub.history(m.accountId, Math.min(Number(m.limit) || 50, 200))).map((h) =>
        links.isLinked(h.nativeId) ? { ...h, linked: true } : h,
      ),
    transcript: (_c, m) => hub.transcript(m.accountId, m.nativeId),
    list_dirs: (_c, m) => listDirs(m.path && m.child ? join(m.path, String(m.child)) : m.path),
    create: async (c, m) => {
      const info = await hub.create(m.accountId, {
        cwd: m.cwd,
        prompt: m.prompt || undefined,
        model: m.model || undefined,
        permissionMode: m.permissionMode as PermissionMode | undefined,
        title: m.title,
      });
      c.subs.add(info.id);
      return info;
    },
    resume: async (c, m) => {
      // Assumir uma sessão aberta num terminal ligado faria dois processos gravarem nela.
      if (!m.fork && links.isLinked(String(m.nativeId ?? "")))
        throw new Error("Esta sessão está aberta no PC (agentrelay claude). Feche-a lá para assumir, ou continue numa cópia.");
      const info = await hub.create(m.accountId, {
        cwd: m.cwd,
        prompt: m.prompt || undefined,
        resumeNativeId: m.nativeId,
        fork: !!m.fork,
        model: m.model || undefined,
        permissionMode: m.permissionMode as PermissionMode | undefined,
        title: m.title,
      });
      c.subs.add(info.id);
      return info;
    },
    follow: async (c, m) => {
      const accountId = String(m.accountId ?? "");
      const nativeId = String(m.nativeId ?? "");
      const key = `${accountId}\n${nativeId}`;
      c.follows.get(key)?.stop();
      c.follows.delete(key);
      const req = {};
      c.followReqs.set(key, req);
      let f: Awaited<ReturnType<typeof hub.follow>>;
      try {
        f = await hub.follow(accountId, nativeId, (events, reset, profileDir) => {
          // Ferramenta terminou: um pedido de permissão aberto antes disso já foi respondido no
          // terminal. A carga inicial (reset) é só histórico e não encerra nada. Só vale um resultado
          // gravado na mesma cópia do terminal ligado: outra cópia não responde pedidos dele.
          if (!reset && !otherCopy(profileDir, nativeId)) {
            const at = Math.max(...events.map((e) => (e.kind === "tool_result" && e.at) || 0));
            if (at > 0) links.settle(nativeId, at);
          }
          send(c, { type: "follow_event", accountId, nativeId, events, reset });
        }, links.profileDir(nativeId));
      } catch (e) {
        if (c.followReqs.get(key) === req) c.followReqs.delete(key);
        throw e;
      }
      const current = c.followReqs.get(key) === req;
      if (current) c.followReqs.delete(key);
      if (!current || !clients.has(c)) {
        f.stop(); // o app desconectou, desistiu ou pediu de novo enquanto o arquivo era lido
        return { events: [] };
      }
      c.follows.set(key, { stop: f.stop, profileDir: f.profileDir });
      return { events: f.events, link: linkFor(f.profileDir, nativeId) };
    },
    unfollow: (c, m) => {
      const key = `${m.accountId}\n${m.nativeId}`;
      c.followReqs.delete(key);
      c.follows.get(key)?.stop();
      c.follows.delete(key);
      return true;
    },
    // Sessão aberta no PC com `agentrelay claude`: conversa sem parar o terminal.
    pc_link: (c, m) => {
      const nativeId = String(m.nativeId ?? "");
      return m.accountId ? linkFor(readingDir(c, String(m.accountId), nativeId), nativeId) : links.info(nativeId);
    },
    pc_send: (c, m) => {
      const nativeId = String(m.nativeId ?? "");
      samePcCopy(c, m.accountId, nativeId);
      return links.send(nativeId, String(m.text ?? ""), m.linkId ? String(m.linkId) : undefined);
    },
    pc_permission: (c, m) => {
      const nativeId = String(m.nativeId ?? "");
      samePcCopy(c, m.accountId, nativeId);
      return links.respond(nativeId, String(m.requestId ?? ""), !!m.allow, m.linkId ? String(m.linkId) : undefined);
    },
    subscribe: (c, m) => {
      const snap = hub.snapshot(m.sessionId, Number(m.afterId) || 0);
      c.subs.add(m.sessionId);
      return snap;
    },
    unsubscribe: (c, m) => {
      c.subs.delete(m.sessionId);
      return true;
    },
    send: (_c, m) => hub.send(m.sessionId, String(m.text ?? "")),
    interrupt: (_c, m) => hub.interrupt(m.sessionId),
    set_mode: (_c, m) => hub.setPermissionMode(m.sessionId, m.mode),
    set_model: (_c, m) => hub.setModel(m.sessionId, m.model),
    permission: (_c, m) =>
      hub.respond(m.sessionId, m.requestId, {
        allow: !!m.allow,
        always: !!m.always,
        message: m.message,
        answers: m.answers,
      }),
    close: (_c, m) => hub.close(m.sessionId),
  };

  wss.on("connection", (ws, req) => {
    const c: Client = { ws, subs: new Set(), follows: new Map(), followReqs: new Map(), alive: true };
    clients.add(c);
    console.log(`[ws] app conectado de ${req.socket.remoteAddress} (${clients.size} conectado(s))`);
    ws.on("pong", () => (c.alive = true));
    ws.on("error", () => ws.terminate()); // o "close" em seguida faz a limpeza
    ws.on("close", () => {
      clients.delete(c);
      for (const f of c.follows.values()) f.stop();
      c.follows.clear();
      console.log(`[ws] app desconectado (${clients.size} conectado(s))`);
    });
    ws.on("message", async (raw) => {
      let m: any;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return send(c, { type: "error", message: "JSON inválido" });
      }
      const h = handlers[m?.type];
      if (!h) return send(c, { type: "error", reqId: m?.reqId, message: `Comando desconhecido: ${m?.type}` });
      try {
        const data = await h(c, m);
        send(c, { type: "ok", reqId: m.reqId, data: data ?? null });
      } catch (err: any) {
        send(c, { type: "error", reqId: m.reqId, message: String(err?.message ?? err) });
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const c of clients) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }, 30_000);

  http.on("error", (err: any) => {
    if (err?.code === "EADDRINUSE")
      console.error(`\nA porta ${cfg.port} já está em uso. Outro AgentRelay já está rodando? Use --port para escolher outra.`);
    else console.error(err);
    process.exit(1);
  });

  http.listen(cfg.port, cfg.host, async () => {
    writeRuntime({ port: cfg.port, host: cfg.host, pid: process.pid, secret: channelSecret });
    console.log(`\nAgentRelay v${VERSION}`);
    console.log(`Config: ${CONFIG_PATH}`);
    console.log(
      `Contas: ${cfg.accounts.map((a) => `${a.name} [${a.provider}${a.profileDir ? ` @ ${a.profileDir}` : ""}]`).join(", ") || "(nenhuma, rode: agentrelay setup)"}`,
    );
    const endpoints = await discoverEndpoints(cfg.host, cfg.port, cfg.tailscale);
    printPairing(cfg.token, endpoints);
    console.log("Pressione Ctrl+C para parar.\n");
  });

  let stopping = false;
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    console.log("\nEncerrando…");
    clearInterval(heartbeat);
    hub.shutdown();
    clearRuntime();
    for (const ws of channelWss.clients) ws.close();
    channelWss.close();
    // Fecha os leitores auxiliares antes de sair (o process.exit abaixo não espera nada).
    await Promise.all([...providers.values()].map((p) => p.dispose?.()));
    if (cfg.tailscale.serve) await tailscaleServeOff();
    wss.close();
    http.close();
    process.exit(0);
  }
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

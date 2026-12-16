// Sessões do Claude Code abertas no PC com o canal do AgentRelay (`agentrelay claude`).
// O canal é um servidor MCP que o próprio Claude Code inicia; ele se conecta ao bridge e
// deixa o celular mandar mensagens e responder pedidos de permissão NA MESMA sessão, sem
// parar o terminal. O que o Claude responde continua chegando pela transcrição (follow).
import { EventEmitter } from "node:events";
import type { PermissionRequest } from "./types.js";

/** Pedido de permissão como o Claude Code manda ao canal (notifications/claude/channel/permission_request). */
export interface ChannelPermissionRequest {
  request_id: string;
  tool_name: string;
  description: string;
  input_preview: string;
}

/** Mensagens do bridge para o processo do canal. */
export type ToChannel = { type: "message"; text: string } | { type: "verdict"; request_id: string; behavior: "allow" | "deny" };

/** Mensagens do processo do canal para o bridge. */
export type FromChannel =
  | { type: "hello"; sessionId?: string; cwd?: string; profileDir?: string; pid?: number; version?: string }
  | ({ type: "permission_request" } & ChannelPermissionRequest);

export interface LinkInfo {
  /** A sessão está aberta no PC com o canal: dá para mandar mensagens sem pará-la. */
  linked: boolean;
  /** Pedidos de permissão abertos no terminal, que o celular também pode responder. */
  permissions: PermissionRequest[];
}

/** Pedido sem resposta some depois disso (respondido no terminal, por exemplo). */
export const PERMISSION_TTL_MS = 15 * 60_000;
/** Linhas da transcrição que chegam até este tempo depois do pedido não o encerram. */
export const SETTLE_GRACE_MS = 1500;

/** IDs de sessão do Claude Code: UUID (mesma regra de findTranscriptFile). */
const NATIVE_ID = /^[0-9a-zA-Z-]{8,64}$/;
/** Formato dos IDs de pedido do Claude Code: 5 letras minúsculas, sem "l". */
const REQUEST_ID = /^[a-km-z]{5}$/;

interface Link {
  nativeId: string;
  cwd?: string;
  send: (m: ToChannel) => void;
  pending: Map<string, PermissionRequest>;
}

export interface LinkEvents {
  /** Mudou a ligação ou a lista de pedidos de uma sessão. */
  change: (nativeId: string, info: LinkInfo) => void;
  /** Pedido de permissão novo (para notificar o celular). */
  permission: (nativeId: string, req: PermissionRequest) => void;
}

export class ChannelLinks extends EventEmitter {
  private links = new Map<string, Link>();

  override on<K extends keyof LinkEvents>(e: K, l: LinkEvents[K]): this {
    return super.on(e, l);
  }

  /**
   * Registra um canal recém-conectado. Devolve as funções para repassar o que ele mandar
   * e para avisar que ele desconectou.
   */
  attach(send: (m: ToChannel) => void) {
    let link: Link | undefined;
    const drop = () => {
      if (!link) return;
      const cur = link;
      link = undefined;
      if (this.links.get(cur.nativeId) !== cur) return; // outro canal já assumiu a sessão
      this.links.delete(cur.nativeId);
      this.emit("change", cur.nativeId, this.info(cur.nativeId));
    };
    return {
      receive: (m: FromChannel) => {
        if (m?.type === "hello") {
          const nativeId = String(m.sessionId ?? "");
          if (!NATIVE_ID.test(nativeId)) throw new Error("Canal sem ID de sessão (Claude Code antigo?)");
          drop();
          link = { nativeId, cwd: m.cwd, send, pending: new Map() };
          this.links.set(nativeId, link);
          this.emit("change", nativeId, this.info(nativeId));
          return;
        }
        if (m?.type === "permission_request") {
          if (!link) throw new Error("Canal ainda não se identificou");
          if (!REQUEST_ID.test(String(m.request_id))) return;
          this.prune(link);
          const req: PermissionRequest = {
            requestId: m.request_id,
            sessionId: `pc:${link.nativeId}`,
            toolName: String(m.tool_name ?? ""),
            summary: String(m.description ?? "") || String(m.tool_name ?? ""),
            input: String(m.input_preview ?? ""),
            canAlwaysAllow: false,
            createdAt: Date.now(),
          };
          link.pending.set(req.requestId, req);
          this.emit("permission", link.nativeId, req);
          this.emit("change", link.nativeId, this.info(link.nativeId));
        }
      },
      close: drop,
    };
  }

  info(nativeId: string): LinkInfo {
    const l = this.links.get(nativeId);
    if (!l) return { linked: false, permissions: [] };
    this.prune(l);
    return { linked: true, permissions: [...l.pending.values()] };
  }

  isLinked(nativeId: string) {
    return this.links.has(nativeId);
  }

  /** Manda uma mensagem do celular para a sessão aberta no PC. */
  send(nativeId: string, text: string) {
    const l = this.links.get(nativeId);
    if (!l) throw new Error("Esta sessão não está ligada ao AgentRelay no PC. Abra-a com: agentrelay claude");
    const t = text.trim();
    if (!t) throw new Error("Mensagem vazia");
    l.send({ type: "message", text: t });
  }

  /** Responde, pelo celular, um pedido de permissão aberto no terminal. */
  respond(nativeId: string, requestId: string, allow: boolean) {
    const l = this.links.get(nativeId);
    if (!l) throw new Error("A sessão não está mais ligada no PC");
    if (!l.pending.has(requestId)) throw new Error("Pedido já respondido ou expirado");
    // Só tira o pedido da lista se o canal aceitou a resposta.
    l.send({ type: "verdict", request_id: requestId, behavior: allow ? "allow" : "deny" });
    l.pending.delete(requestId);
    this.emit("change", nativeId, this.info(nativeId));
  }

  /**
   * Chegou um resultado de ferramenta na transcrição: os pedidos abertos já foram respondidos no
   * terminal, porque um pedido trava a ferramenta até a resposta. Mensagens do usuário não contam
   * (o eco de uma mensagem do celular chega com o pedido ainda aberto).
   */
  settle(nativeId: string) {
    const l = this.links.get(nativeId);
    if (!l || !l.pending.size) return;
    // Margem para a linha da transcrição que chegou junto com um pedido novo não apagá-lo.
    const before = Date.now() - SETTLE_GRACE_MS;
    let changed = false;
    for (const [id, r] of l.pending)
      if (r.createdAt < before) {
        l.pending.delete(id);
        changed = true;
      }
    if (changed) this.emit("change", nativeId, this.info(nativeId));
  }

  private prune(l: Link) {
    const now = Date.now();
    for (const [id, r] of l.pending) if (now - r.createdAt > PERMISSION_TTL_MS) l.pending.delete(id);
  }
}

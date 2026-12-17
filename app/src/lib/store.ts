// Estado global: PCs pareados, conexões WebSocket e sessões de todas as contas.
import { create } from "zustand";
import { DemoSocket, isDemoUrl } from "./demo";
import { loadHosts, newHostId, saveHosts, type Host } from "./hosts";
import { notifyPcPermission, notifyPermission, notifyTurnDone } from "./notify";
import type {
  Account,
  ChatEvent,
  HelloData,
  PcLink,
  PermissionRequest,
  Project,
  ServerPush,
  SessionInfo,
} from "./protocol";

/** Falha de transporte (PC fora do ar, conexão caiu, sem resposta), não uma recusa do bridge. */
export class ConnectionError extends Error {}

export type ConnState = "connecting" | "online" | "offline" | "unauthorized";

export interface HostState {
  conn: ConnState;
  url?: string;
  error?: string;
  server?: HelloData["server"];
  accounts: Account[];
  projects: Project[];
  sessions: Record<string, SessionInfo>;
}

/** Sessão identificada globalmente: hostId + id da sessão no bridge. */
export const sessionKey = (hostId: string, sessionId: string) => `${hostId}~${sessionId}`;

interface Store {
  ready: boolean;
  hosts: Host[];
  hostState: Record<string, HostState>;
  events: Record<string, ChatEvent[]>;
  /** Sessão aberta na tela (não notifica o que já está visível). */
  focused?: string;
  init(): Promise<void>;
  addHost(h: Omit<Host, "id">): Promise<Host>;
  removeHost(id: string): Promise<void>;
  renameHost(id: string, name: string): Promise<void>;
  setFocused(key?: string): void;
}

/** Serializa as gravações da lista de PCs: duas operações seguidas não se sobrescrevem. */
let hostsQueue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = hostsQueue.then(fn, fn);
  hostsQueue = run.catch(() => undefined);
  return run;
}

const emptyState = (): HostState => ({ conn: "connecting", accounts: [], projects: [], sessions: {} });

export const useStore = create<Store>((set, get) => ({
  ready: false,
  hosts: [],
  hostState: {},
  events: {},
  focused: undefined,

  async init() {
    if (get().ready) return;
    const hosts = await loadHosts();
    set({ hosts, ready: true, hostState: Object.fromEntries(hosts.map((h) => [h.id, emptyState()])) });
    for (const h of hosts) connect(h);
  },

  addHost(data) {
    return serial(async () => {
      // Mesmo token = mesmo PC: atualiza os endereços em vez de duplicar.
      // A demonstração tem identidade própria: um PC com o mesmo token não a substitui.
      const existing = get().hosts.find((h) => h.token === data.token && isDemoUrl(h.urls[0]) === isDemoUrl(data.urls[0]));
      const host: Host = existing ? { ...existing, ...data } : { ...data, id: newHostId() };
      const hosts = existing ? get().hosts.map((h) => (h.id === host.id ? host : h)) : [...get().hosts, host];
      await saveHosts(hosts);
      set((s) => ({ hosts, hostState: { ...s.hostState, [host.id]: s.hostState[host.id] ?? emptyState() } }));
      disconnect(host.id);
      connect(host);
      return host;
    });
  },

  removeHost(id) {
    return serial(async () => {
      disconnect(id);
      const hosts = get().hosts.filter((h) => h.id !== id);
      await saveHosts(hosts);
      set((s) => {
        const hostState = { ...s.hostState };
        delete hostState[id];
        return { hosts, hostState };
      });
    });
  },

  renameHost(id, name) {
    return serial(async () => {
      const hosts = get().hosts.map((h) => (h.id === id ? { ...h, name } : h));
      await saveHosts(hosts);
      set({ hosts });
    });
  },

  setFocused(key) {
    set({ focused: key });
  },
}));

function patchHost(hostId: string, fn: (s: HostState) => Partial<HostState>) {
  useStore.setState((st) => {
    const cur = st.hostState[hostId];
    if (!cur) return {};
    return { hostState: { ...st.hostState, [hostId]: { ...cur, ...fn(cur) } } };
  });
}

// ---------------------------------------------------------------------------
// Conexões

class HostConnection {
  private ws?: WebSocket;
  private seq = 0;
  private pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private subs = new Set<string>();
  /** Sessões externas acompanhadas ao vivo: "conta:idNativo" -> callback da tela. */
  private follows = new Map<string, FollowCallback>();
  /**
   * Último vínculo entregue a cada follow, atualizado na hora em que chega (antes do React
   * renderizar): decide se um pedido do PC já aparece na tela ou precisa virar notificação.
   */
  private links = new Map<string, PcLink>();
  private retry = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private urlIndex = 0;

  constructor(public host: Host) {}

  start() {
    this.stopped = false;
    this.open();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.ws?.close();
  }

  /** Reconecta já (ex.: app voltou para o primeiro plano). */
  kick() {
    if (this.stopped) return;
    const st = this.ws?.readyState;
    if (st === WebSocket.OPEN || st === WebSocket.CONNECTING) return;
    clearTimeout(this.timer);
    this.retry = 0;
    this.open();
  }

  private open() {
    const url = this.host.urls[this.urlIndex % this.host.urls.length];
    patchHost(this.host.id, () => ({ conn: "connecting", url }));
    const sep = url.includes("?") ? "&" : "?";
    const ws = isDemoUrl(url)
      ? (new DemoSocket() as unknown as WebSocket) // modo demonstração: bridge simulado no próprio app
      : new WebSocket(`${url.replace(/\/$/, "")}/ws${sep}token=${encodeURIComponent(this.host.token)}`);
    this.ws = ws;
    let opened = false;
    let done = false;
    let lastError = "";

    // Chamado uma única vez quando a tentativa termina (fechou, deu erro antes de abrir ou expirou).
    const finish = (reason = "") => {
      if (done) return;
      done = true;
      clearTimeout(openTimeout);
      for (const p of this.pending.values()) p.reject(new ConnectionError("Conexão perdida"));
      this.pending.clear();
      if (this.ws !== ws) return;
      // Vínculos da conexão que caiu não valem para a próxima (o terminal pode mudar no meio-tempo).
      this.links.clear();
      try {
        ws.close();
      } catch {
        /* já fechado */
      }
      const unauthorized = !opened && /401/.test(`${lastError} ${reason}`);
      patchHost(this.host.id, () => ({ conn: unauthorized ? "unauthorized" : "offline" }));
      if (this.stopped) return;
      if (!opened) this.urlIndex++; // tenta o próximo endereço
      const delay = opened ? 1000 : Math.min(15000, 1000 * 2 ** Math.min(this.retry++, 4));
      this.timer = setTimeout(() => this.open(), delay);
    };

    const openTimeout = setTimeout(() => {
      if (!opened) finish("timeout");
    }, 6000);

    ws.onopen = async () => {
      opened = true;
      clearTimeout(openTimeout);
      this.retry = 0;
      try {
        const hello: HelloData = await this.call("hello");
        patchHost(this.host.id, () => ({
          conn: "online",
          error: undefined,
          server: hello.server,
          accounts: hello.accounts,
          projects: hello.projects,
          sessions: Object.fromEntries(hello.sessions.map((s) => [s.id, s])),
        }));
        // Reassina as sessões abertas, pedindo só o que chegou desde a desconexão.
        for (const id of this.subs) this.subscribe(id).catch(() => undefined);
        // Volta a acompanhar as sessões externas; a lista é recarregada inteira. O vínculo de antes
        // não vale até o bridge responder de novo.
        this.links.clear();
        for (const [key, cb] of this.follows) {
          const [accountId, nativeId] = splitFollowKey(key);
          this.startFollow(accountId, nativeId, cb).catch((e) => this.followFailed(accountId, nativeId, cb, e));
        }
      } catch (e: any) {
        patchHost(this.host.id, () => ({ error: String(e?.message ?? e) }));
        // O "hello" não voltou com o socket aberto: derruba para reconectar e reassinar tudo do zero.
        if (this.ws === ws) ws.close();
      }
    };

    ws.onmessage = (e) => {
      let m: any;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if ((m.type === "ok" || m.type === "error") && m.reqId) {
        const p = this.pending.get(m.reqId);
        if (p) {
          this.pending.delete(m.reqId);
          if (m.type === "ok") p.resolve(m.data);
          else p.reject(new Error(m.message));
        }
        return;
      }
      this.onPush(m as ServerPush);
    };

    ws.onerror = (e: any) => {
      lastError = e?.message ? String(e.message) : "";
      patchHost(this.host.id, () => ({ error: lastError || undefined }));
      if (!opened) finish(lastError);
    };

    ws.onclose = (e: any) => finish(String(e?.reason ?? ""));
  }

  private onPush(m: ServerPush) {
    const hostId = this.host.id;
    switch (m.type) {
      case "session": {
        const prev = useStore.getState().hostState[hostId]?.sessions[m.session.id];
        patchHost(hostId, (s) => ({ sessions: { ...s.sessions, [m.session.id]: m.session } }));
        const key = sessionKey(hostId, m.session.id);
        if (prev && prev.status === "running" && m.session.status === "idle" && useStore.getState().focused !== key) {
          const acc = useStore.getState().hostState[hostId]?.accounts.find((a) => a.id === m.session.accountId);
          notifyTurnDone(key, m.session, acc?.name);
        }
        break;
      }
      case "removed":
        patchHost(hostId, (s) => {
          const sessions = { ...s.sessions };
          delete sessions[m.sessionId];
          return { sessions };
        });
        break;
      case "event": {
        const key = sessionKey(hostId, m.sessionId);
        useStore.setState((st) => {
          const list = st.events[key] ?? [];
          if (list.some((x) => x.id === m.event.id)) return {};
          return { events: { ...st.events, [key]: [...list, m.event] } };
        });
        break;
      }
      case "follow_event":
        this.follows.get(followKey(m.accountId, m.nativeId))?.onEvents(m.events, !!m.reset);
        break;
      case "pc_link":
        for (const [key, cb] of this.follows) {
          const [accountId, nativeId] = splitFollowKey(key);
          // Bridge novo manda um vínculo por conta acompanhada, já ajustado à cópia que ela lê.
          if (nativeId !== m.nativeId || (m.accountId !== undefined && m.accountId !== accountId)) continue;
          const link: PcLink = { linked: m.linked, permissions: m.permissions, linkId: m.linkId, otherCopy: m.otherCopy };
          // Sem accountId o vínculo é cru (follow ainda sem resposta, ou bridge antigo): não confirma a
          // cópia, então não serve para calar notificações.
          if (m.accountId !== undefined) this.links.set(key, link);
          else this.links.delete(key);
          cb.onLink?.(link);
        }
        break;
      case "pc_permission": {
        const key = sessionKey(hostId, `pc:${m.nativeId}`);
        notifyPcPermission(
          key,
          m.request,
          this.host.name,
          // Só não avisa se a tela em foco mostra os pedidos deste terminal (vínculo na mesma cópia).
          useStore.getState().focused === key && this.showsPcRequests(m.nativeId),
          { hostId, nativeId: m.nativeId, accountId: m.accountId, cwd: m.cwd },
        );
        break;
      }
      case "permission": {
        const key = sessionKey(hostId, m.session.id);
        const acc = useStore.getState().hostState[hostId]?.accounts.find((a) => a.id === m.session.accountId);
        notifyPermission(key, m.request, m.session, acc?.name, useStore.getState().focused === key);
        break;
      }
    }
  }

  call<T = any>(type: string, payload: Record<string, unknown> = {}): Promise<T> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new ConnectionError("PC desconectado"));
    const reqId = String(++this.seq);
    return new Promise<T>((resolve, reject) => {
      this.pending.set(reqId, { resolve, reject });
      ws.send(JSON.stringify({ type, reqId, ...payload }));
      setTimeout(() => {
        if (this.pending.delete(reqId)) reject(new ConnectionError("Tempo esgotado"));
      }, 60000);
    });
  }

  async subscribe(sessionId: string) {
    this.subs.add(sessionId);
    const key = sessionKey(this.host.id, sessionId);
    const list = useStore.getState().events[key] ?? [];
    const afterId = list.length ? Number(list[list.length - 1].id) : 0;
    const snap = await this.call<{ info: SessionInfo; events: ChatEvent[] }>("subscribe", { sessionId, afterId });
    useStore.setState((st) => {
      const cur = afterId ? (st.events[key] ?? []) : [];
      const seen = new Set(cur.map((e) => e.id));
      return { events: { ...st.events, [key]: [...cur, ...snap.events.filter((e) => !seen.has(e.id))] } };
    });
    patchHost(this.host.id, (s) => ({ sessions: { ...s.sessions, [sessionId]: snap.info } }));
  }

  /**
   * Acompanha ao vivo, só lendo, uma sessão aberta fora do app (terminal ou Desktop).
   * `onEvents(events, true)` traz a lista inteira (início ou reconexão); `false` traz só os novos.
   */
  async follow(accountId: string, nativeId: string, cb: FollowCallback) {
    this.follows.set(followKey(accountId, nativeId), cb);
    try {
      await this.startFollow(accountId, nativeId, cb);
    } catch (e) {
      // Sem conexão: fica registrado e recomeça sozinho quando o PC voltar.
      // Recusa do bridge (versão antiga, provider sem suporte): quem chamou decide.
      if (e instanceof ConnectionError) {
        this.retryFollowIfOpen(accountId, nativeId, cb);
        return;
      }
      // Uma recusa atrasada não pode apagar o registro de outra abertura da tela.
      const key = followKey(accountId, nativeId);
      if (this.follows.get(key) === cb) this.follows.delete(key);
      throw e;
    }
  }

  /** Falha num follow em segundo plano (reconexão ou nova tentativa). */
  private followFailed(accountId: string, nativeId: string, cb: FollowCallback, e: unknown) {
    const key = followKey(accountId, nativeId);
    if (e instanceof ConnectionError) {
      this.retryFollowIfOpen(accountId, nativeId, cb);
    } else if (this.follows.get(key) === cb) {
      // Recusa definitiva (arquivo sumiu etc.): deixa de reassinar.
      this.follows.delete(key);
    }
    cb.onError?.(e);
  }

  /**
   * Tempo esgotado com o socket ainda aberto: o "onopen" não vai refazer o pedido, então tenta
   * de novo daqui a pouco. Se a resposta antiga chegar depois, o bridge troca pelo pedido novo.
   */
  private retryFollowIfOpen(accountId: string, nativeId: string, cb: FollowCallback) {
    if (this.ws?.readyState !== WebSocket.OPEN) return; // o "onopen" reassina quando voltar
    setTimeout(() => {
      if (this.follows.get(followKey(accountId, nativeId)) !== cb || this.ws?.readyState !== WebSocket.OPEN) return;
      this.startFollow(accountId, nativeId, cb).catch((e) => this.followFailed(accountId, nativeId, cb, e));
    }, 3000);
  }

  unfollow(accountId: string, nativeId: string) {
    this.links.delete(followKey(accountId, nativeId));
    if (!this.follows.delete(followKey(accountId, nativeId))) return;
    this.call("unfollow", { accountId, nativeId }).catch(() => undefined);
  }

  private async startFollow(accountId: string, nativeId: string, cb: FollowCallback) {
    const res = await this.call<{ events: ChatEvent[]; link?: PcLink }>("follow", { accountId, nativeId });
    // A tela pode ter saído enquanto o PC lia o arquivo: o "unfollow" dela pode ter chegado antes
    // do "follow" terminar, então avisa de novo para o PC parar de ler.
    if (this.follows.get(followKey(accountId, nativeId)) !== cb) {
      if (!this.follows.has(followKey(accountId, nativeId))) this.call("unfollow", { accountId, nativeId }).catch(() => undefined);
      return;
    }
    cb.onEvents(res.events, true);
    // Bridge antigo não manda "link": a sessão só pode ser acompanhada.
    const link = res.link ?? { linked: false, permissions: [] };
    this.links.set(followKey(accountId, nativeId), link);
    cb.onLink?.(link);
  }

  /** Algum follow desta sessão está mostrando os pedidos do terminal ligado. */
  private showsPcRequests(nativeId: string) {
    for (const [key, l] of this.links) if (this.follows.has(key) && splitFollowKey(key)[1] === nativeId && l.linked && !l.otherCopy) return true;
    return false;
  }

  unsubscribe(sessionId: string) {
    this.subs.delete(sessionId);
    this.call("unsubscribe", { sessionId }).catch(() => undefined);
  }
}

export interface FollowCallback {
  onEvents(events: ChatEvent[], reset: boolean): void;
  /** A sessão está (ou deixou de estar) aberta no PC com `agentrelay claude`. */
  onLink?(link: PcLink): void;
  onError?(e: unknown): void;
}

const followKey = (accountId: string, nativeId: string) => `${accountId}\n${nativeId}`;
const splitFollowKey = (key: string) => key.split("\n") as [string, string];

const connections = new Map<string, HostConnection>();

function connect(h: Host) {
  const c = new HostConnection(h);
  connections.set(h.id, c);
  c.start();
}

function disconnect(id: string) {
  connections.get(id)?.stop();
  connections.delete(id);
}

export function conn(hostId: string): HostConnection {
  const c = connections.get(hostId);
  if (!c) throw new Error("PC não encontrado");
  return c;
}

export function reconnectAll() {
  for (const c of connections.values()) c.kick();
}

// ---------------------------------------------------------------------------
// Seletores

export interface SessionRef {
  key: string;
  hostId: string;
  hostName: string;
  session: SessionInfo;
  account?: Account;
}

export function allSessions(st: Pick<Store, "hosts" | "hostState">): SessionRef[] {
  const out: SessionRef[] = [];
  for (const h of st.hosts) {
    const hs = st.hostState[h.id];
    if (!hs) continue;
    for (const s of Object.values(hs.sessions))
      out.push({
        key: sessionKey(h.id, s.id),
        hostId: h.id,
        hostName: h.name,
        session: s,
        account: hs.accounts.find((a) => a.id === s.accountId),
      });
  }
  const rank = (s: SessionInfo) => (s.status === "waiting_input" ? 0 : s.status === "running" || s.status === "starting" ? 1 : 2);
  return out.sort((a, b) => rank(a.session) - rank(b.session) || b.session.updatedAt - a.session.updatedAt);
}

export function pendingCount(st: Pick<Store, "hosts" | "hostState">): number {
  return allSessions(st).reduce((n, r) => n + r.session.pendingPermissions.length, 0);
}

export type { PermissionRequest };

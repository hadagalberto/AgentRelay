import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_PATH, DATA_DIR, type BridgeConfig } from "./config.js";
import { OwnerStore, resolveOwner, sameProfileDir } from "./owners.js";
import { claudeProfileDir, findTranscriptFile, importTranscript, importTranscriptAs, readTranscriptSource } from "./providers/claude.js";
import type {
  AccountConfig,
  AgentProvider,
  ChatEvent,
  HistoryItem,
  LiveRun,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  SessionInfo,
  StartParams,
  TranscriptFollow,
} from "./types.js";

/** `profileDir`: pasta de perfil da cópia acompanhada (só Claude), fixa desde o começo do follow. */
type FollowListener = (events: ChatEvent[], reset: boolean, profileDir: string | undefined) => void;

/** Uma transcrição externa sendo acompanhada, compartilhada entre os apps conectados. */
interface Follow {
  ready: Promise<TranscriptFollow>;
  events: ChatEvent[];
  listeners: Set<FollowListener>;
  seq: number;
  /** Pasta de perfil escolhida ao começar (a cópia mais recente naquele momento). Só Claude. */
  profileDir?: string;
}

interface LiveSession {
  info: SessionInfo;
  events: ChatEvent[];
  run?: LiveRun;
  pending: Map<string, { req: PermissionRequest; resolve: (d: PermissionDecision) => void }>;
}

/** Eventos emitidos para o servidor WebSocket repassar aos apps conectados. */
export interface HubEvents {
  session: (info: SessionInfo) => void;
  removed: (sessionId: string) => void;
  event: (sessionId: string, ev: ChatEvent) => void;
  permission: (req: PermissionRequest, info: SessionInfo) => void;
}

/**
 * owners.json para o config padrão; para qualquer outro, o nome completo do config + ".owners"
 * (sem tirar a extensão, para `a` e `a.json` não dividirem o mesmo arquivo).
 */
export function ownersPathFor(configPath: string) {
  const def = join(DATA_DIR, "config.json");
  if (sameProfileDir(configPath, def, process.platform === "win32" || process.platform === "darwin")) return join(DATA_DIR, "owners.json");
  return `${configPath}.owners`;
}

/**
 * Pasta com a cópia da sessão alterada por último. Mesmas regras do histórico: pastas na
 * ordem dada, milissegundos inteiros (como o lastModified do SDK) e, no empate, a primeira.
 */
export function newestCopyDir(dirs: string[], nativeId: string): string | undefined {
  let best: { dir: string; mtime: number } | undefined;
  for (const dir of dirs) {
    const file = findTranscriptFile(dir, nativeId);
    if (!file) continue;
    let mtime: number;
    try {
      mtime = Math.floor(statSync(file).mtimeMs);
    } catch {
      continue;
    }
    if (!best || mtime > best.mtime) best = { dir, mtime };
  }
  return best?.dir;
}

export class Hub extends EventEmitter {
  private sessions = new Map<string, LiveSession>();
  private follows = new Map<string, Follow>();
  private seq = 0;
  /** Pasta onde cada sessão do histórico foi achada (pode não ser a da conta dona). */

  constructor(
    private cfg: BridgeConfig,
    private providers: Map<string, AgentProvider>,
    // Um arquivo por config: configs diferentes (--config) nunca dividem os vínculos.
    private owners = new OwnerStore(ownersPathFor(CONFIG_PATH)),
  ) {
    super();
  }

  override on<K extends keyof HubEvents>(e: K, l: HubEvents[K]): this {
    return super.on(e, l);
  }

  accounts() {
    return this.cfg.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      provider: a.provider,
      color: a.color,
      available: this.providers.has(a.provider),
    }));
  }

  projects() {
    return this.cfg.projects;
  }

  list(): SessionInfo[] {
    return [...this.sessions.values()].map((s) => s.info).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(sessionId: string) {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error("Sessão não encontrada");
    return s;
  }

  /** Estado da sessão e os eventos com id maior que `afterId` (0 = todos). */
  snapshot(sessionId: string, afterId = 0) {
    const s = this.get(sessionId);
    return { info: s.info, events: afterId ? s.events.filter((e) => Number(e.id) > afterId) : s.events };
  }

  private account(id: string): AccountConfig {
    const a = this.cfg.accounts.find((x) => x.id === id);
    if (!a) throw new Error(`Conta desconhecida: ${id}`);
    return a;
  }

  private provider(a: AccountConfig): AgentProvider {
    const p = this.providers.get(a.provider);
    if (!p) throw new Error(`Provider "${a.provider}" ainda não suportado pelo bridge`);
    return p;
  }

  /** Pastas de perfil Claude distintas, na ordem do config. */
  private claudeDirs(): string[] {
    const dirs: string[] = [];
    for (const a of this.cfg.accounts) {
      if (a.provider !== "claude" || !this.providers.has(a.provider)) continue;
      const d = claudeProfileDir(a);
      if (!dirs.some((x) => sameProfileDir(x, d))) dirs.push(d);
    }
    return dirs;
  }

  async history(accountId: string | undefined, limit: number): Promise<HistoryItem[]> {
    if (accountId) this.account(accountId); // erro claro para conta inexistente
    const usable = this.cfg.accounts.filter((a) => this.providers.has(a.provider));
    const claude = usable.filter((a) => a.provider === "claude");
    const others = usable.filter((a) => a.provider !== "claude" && (!accountId || a.id === accountId));

    // Claude: lê cada pasta de perfil uma vez e decide a conta de cada sessão, porque
    // Desktop e CLI de contas diferentes podem gravar na mesma pasta.
    const dirs = this.claudeDirs();
    const fromClaude = await Promise.all(
      dirs.map(async (dir) => {
        const rep = claude.find((a) => sameProfileDir(claudeProfileDir(a), dir))!;
        const items = await this.provider(rep)
          .listHistory({ ...rep, profileDir: dir }, limit)
          .catch(() => [] as HistoryItem[]);
        const out: { item: HistoryItem; dir: string }[] = [];
        for (const h of items) {
          const owner = resolveOwner(claude, claudeProfileDir, dir, h.nativeId, h.source, this.owners);
          if (owner) out.push({ item: { ...h, accountId: owner.id }, dir });
        }
        return out;
      }),
    );
    // Uma sessão retomada por outra conta existe nas duas pastas (a original e a cópia):
    // fica só a versão mais recente, e é dela que o histórico e o "ao vivo" leem.
    const newest = new Map<string, { item: HistoryItem; dir: string }>();
    for (const e of fromClaude.flat()) {
      const cur = newest.get(e.item.nativeId);
      if (!cur || e.item.updatedAt > cur.item.updatedAt) newest.set(e.item.nativeId, e);
    }
    const fromOthers = await Promise.all(
      others.map((a) =>
        this.provider(a)
          .listHistory(a, limit)
          .catch(() => [] as HistoryItem[]),
      ),
    );

    const live = new Set(this.list().map((s) => `${s.accountId}\n${s.nativeId}`));
    return [...[...newest.values()].map((e) => e.item), ...fromOthers.flat()]
      .filter((h) => !accountId || h.accountId === accountId)
      .filter((h) => !live.has(`${h.accountId}\n${h.nativeId}`))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  /**
   * A conta com a pasta onde a sessão está gravada. Para o Claude, a sessão pode estar em mais
   * de uma pasta (histórico compartilhado, ou copiada ao assumir com outra conta): vale a cópia
   * alterada por último, o mesmo critério do histórico.
   */
  private withSessionDir(a: AccountConfig, nativeId: string): AccountConfig {
    if (a.provider !== "claude") return a;
    const own = claudeProfileDir(a);
    const best = newestCopyDir(this.claudeDirs(), nativeId);
    return best && !sameProfileDir(best, own) ? { ...a, profileDir: best } : a;
  }

  /**
   * Conta dona de uma sessão do Claude gravada em `profileDir` (ex.: um terminal ligado pelo canal).
   * Mesmas regras do histórico; undefined se nenhuma conta usa essa pasta nem reclama a origem.
   */
  ownerOf(nativeId: string, profileDir: string): string | undefined {
    const claude = this.cfg.accounts.filter((a) => a.provider === "claude" && this.providers.has(a.provider));
    let source: string | undefined;
    try {
      const f = findTranscriptFile(profileDir, nativeId);
      source = f ? readTranscriptSource(f) : undefined;
    } catch {
      return undefined;
    }
    return resolveOwner(claude, claudeProfileDir, profileDir, nativeId, source, this.owners)?.id;
  }

  /** Pasta de perfil da transcrição que o app lê para esta sessão (só Claude). */
  transcriptProfileDir(accountId: string, nativeId: string): string | undefined {
    const a = this.account(accountId);
    return a.provider === "claude" ? claudeProfileDir(this.withSessionDir(a, nativeId)) : undefined;
  }

  async transcript(accountId: string, nativeId: string) {
    const a = this.account(accountId);
    return this.provider(a).loadTranscript(this.withSessionDir(a, nativeId), nativeId);
  }

  /**
   * Acompanha ao vivo, só lendo, uma sessão aberta fora do AgentRelay (CLI ou Desktop).
   * Devolve o que já existe e chama `listener` com os eventos novos até `stop()`.
   */
  async follow(accountId: string, nativeId: string, listener: FollowListener, preferDir?: string) {
    const a = this.account(accountId);
    const provider = this.provider(a);
    if (!provider.followTranscript) throw new Error(`O provider "${a.provider}" não suporta acompanhar ao vivo`);
    // "\n" não aparece em IDs de conta nem de sessão (":" pode aparecer em IDs de conta manuais).
    const key = `${accountId}\n${nativeId}`;
    let f = this.follows.get(key);
    if (!f) {
      // A cópia é escolhida uma vez: as ações do app e a baixa de pedidos usam esta mesma pasta.
      // Com um terminal ligado (preferDir), acompanha a cópia dele, se a sessão estiver lá.
      const target =
        a.provider === "claude" && preferDir && findTranscriptFile(preferDir, nativeId)
          ? { ...a, profileDir: preferDir }
          : this.withSessionDir(a, nativeId);
      const profileDir = a.provider === "claude" ? claudeProfileDir(target) : undefined;
      const created: Follow = { events: [], listeners: new Set(), seq: 0, ready: undefined as never, profileDir };
      const stamp = (evs: Omit<ChatEvent, "id" | "ts">[], ts: number) => {
        const out: ChatEvent[] = [];
        for (const e of evs) out.push({ ...e, id: `f${++created.seq}`, ts } as ChatEvent);
        const max = this.cfg.maxEventsPerSession;
        // Sem espalhar em push(...): uma transcrição longa passaria do limite de argumentos.
        for (const e of out.length > max ? out.slice(out.length - max) : out) created.events.push(e);
        if (created.events.length > max) created.events.splice(0, created.events.length - max);
        return out;
      };
      created.ready = provider
        .followTranscript(target, nativeId, (evs, reset) => {
          if (reset) created.events = []; // arquivo recriado: o buffer antigo não vale mais
          const out = stamp(evs, Date.now());
          for (const l of created.listeners) l(reset ? [...created.events] : out, reset, created.profileDir);
        })
        .then((tf) => {
          try {
            stamp(tf.initial, 0); // eventos antigos não têm hora conhecida
          } catch (e) {
            tf.stop(); // não deixa o leitor sem dono se a preparação falhar
            throw e;
          }
          return tf;
        });
      created.ready.catch(() => this.follows.delete(key));
      this.follows.set(key, created);
      f = created;
    }
    const cur = f;
    await cur.ready;
    cur.listeners.add(listener);
    let stopped = false;
    return {
      events: [...cur.events],
      profileDir: cur.profileDir,
      stop: () => {
        if (stopped) return;
        stopped = true;
        cur.listeners.delete(listener);
        if (cur.listeners.size === 0 && this.follows.get(key) === cur) {
          this.follows.delete(key);
          cur.ready.then((tf) => tf.stop()).catch(() => undefined);
        }
      },
    };
  }

  async create(accountId: string, params: StartParams & { title?: string }): Promise<SessionInfo> {
    const account = this.account(accountId);
    const provider = this.provider(account);
    if (!existsSync(params.cwd) || !statSync(params.cwd).isDirectory()) throw new Error(`Pasta não existe no PC: ${params.cwd}`);
    // Só o Claude Code sabe continuar numa cópia (forkSession); nos outros, retomar seria a mesma sessão.
    if (params.fork && account.provider !== "claude")
      throw new Error(`Continuar numa cópia ainda não funciona com ${account.provider}. Feche a sessão no PC e use Assumir.`);

    const now = Date.now();
    const id = randomUUID();
    const session: LiveSession = {
      info: {
        id,
        accountId,
        provider: account.provider,
        nativeId: params.resumeNativeId,
        title: params.title || (params.prompt ? params.prompt.slice(0, 80) : "Nova sessão"),
        cwd: params.cwd,
        model: params.model ?? account.defaultModel,
        permissionMode: params.permissionMode ?? this.cfg.defaultPermissionMode,
        status: "starting",
        createdAt: now,
        updatedAt: now,
        pendingPermissions: [],
        costUsd: 0,
      },
      events: [],
      pending: new Map(),
    };
    this.sessions.set(id, session);
    /** A cópia foi feita aqui (ID novo), não pelo forkSession do SDK. */
    let forkedCopy = false;

    if (params.resumeNativeId && account.provider === "claude") {
      // Sessão gravada na pasta de outra conta: copia para a pasta desta antes de retomar.
      const from = this.withSessionDir(account, params.resumeNativeId);
      if (from !== account && params.fork && findTranscriptFile(claudeProfileDir(account), params.resumeNativeId)) {
        // Cópia com a versão mais recente em outra pasta, mas esta conta já tem uma versão (que o PC
        // pode estar usando): grava a mais recente com um ID novo e retoma esse ID, sem tocar na outra.
        const copyId = randomUUID();
        try {
          importTranscriptAs(claudeProfileDir(from), claudeProfileDir(account), params.resumeNativeId, copyId);
        } catch (e) {
          this.sessions.delete(id);
          throw new Error(`Não consegui copiar a sessão para a pasta da conta "${accountId}": ${(e as Error).message}`);
        }
        // Já é uma cópia própria: retoma direto, sem pedir outro fork ao SDK.
        params = { ...params, resumeNativeId: copyId, fork: false };
        session.info.nativeId = copyId;
        forkedCopy = true;
      } else if (from !== account && !(params.fork && findTranscriptFile(claudeProfileDir(account), params.resumeNativeId))) {
        try {
          importTranscript(claudeProfileDir(from), claudeProfileDir(account), params.resumeNativeId, true);
        } catch (e) {
          this.sessions.delete(id);
          throw new Error(`Não consegui copiar a sessão para a pasta da conta "${accountId}": ${(e as Error).message}`);
        }
      }
      // A conta só vira dona quando o SDK confirmar a retomada (callback nativeId abaixo).
    }
    if (params.resumeNativeId) {
      // Mostra o histórico antes das mensagens novas.
      const old = await provider.loadTranscript(account, params.resumeNativeId).catch(() => []);
      // Fechada enquanto o histórico carregava: não inicia o agente sem sessão para controlá-lo.
      if (this.sessions.get(id) !== session) throw new Error("Sessão encerrada antes de iniciar");
      for (const ev of old) this.push(session, { ...ev, id: "", ts: 0 }, false);
      const text = params.fork || forkedCopy
        ? "Cópia da sessão do PC: a original continua aberta lá, sem as mensagens daqui"
        : "Sessão retomada pelo AgentRelay";
      this.push(session, { kind: "system", text } as ChatEvent);
    }
    if (params.prompt) this.push(session, { kind: "user", text: params.prompt } as ChatEvent);

    session.run = provider.start(
      account,
      { ...params, permissionMode: session.info.permissionMode },
      {
        event: (ev) => this.push(session, ev as ChatEvent),
        nativeId: (nid) => {
          this.owners.set(nid, accountId);
          if (session.info.nativeId !== nid) this.update(session, { nativeId: nid });
        },
        model: (m) => this.update(session, { model: m }),
        cost: (c) => this.update(session, { costUsd: c }),
        status: (st) => {
          if (st === "idle" || st === "running" || st === "starting") if (session.pending.size > 0) st = "waiting_input";
          if (session.info.status !== st) this.update(session, { status: st });
          if (st === "closed" || st === "error") this.rejectAll(session);
        },
        requestPermission: (r, signal) =>
          new Promise<PermissionDecision>((resolve) => {
            const req: PermissionRequest = {
              ...r,
              requestId: randomUUID(),
              sessionId: id,
              createdAt: Date.now(),
            };
            session.pending.set(req.requestId, { req, resolve });
            signal.addEventListener("abort", () => {
              if (session.pending.delete(req.requestId)) this.syncPending(session);
              resolve({ allow: false, message: "cancelado" });
            });
            this.syncPending(session);
            this.emit("permission", req, session.info);
          }),
      },
    );
    this.emit("session", session.info);
    return session.info;
  }

  send(sessionId: string, text: string) {
    const s = this.get(sessionId);
    if (!s.run || s.info.status === "closed" || s.info.status === "error")
      throw new Error("Sessão encerrada; retome pelo histórico.");
    this.push(s, { kind: "user", text } as ChatEvent);
    s.run.send(text);
  }

  async interrupt(sessionId: string) {
    const s = this.get(sessionId);
    this.rejectAll(s, "Interrompido pelo usuário");
    await s.run?.interrupt();
  }

  async setPermissionMode(sessionId: string, mode: PermissionMode) {
    const s = this.get(sessionId);
    await s.run?.setPermissionMode?.(mode);
    this.update(s, { permissionMode: mode });
  }

  async setModel(sessionId: string, model: string) {
    const s = this.get(sessionId);
    await s.run?.setModel?.(model);
    this.update(s, { model });
  }

  respond(sessionId: string, requestId: string, decision: PermissionDecision) {
    const s = this.get(sessionId);
    const p = s.pending.get(requestId);
    if (!p) throw new Error("Pedido já respondido ou expirado");
    s.pending.delete(requestId);
    p.resolve(decision);
    const label = p.req.questions
      ? `Respondido: ${Object.values(decision.answers ?? {}).join(", ") || "(sem resposta)"}`
      : decision.allow
        ? `Permitido: ${p.req.summary}${decision.always ? " (sempre)" : ""}`
        : `Negado: ${p.req.summary}`;
    this.push(s, { kind: "system", text: label } as ChatEvent);
    this.syncPending(s);
  }

  close(sessionId: string) {
    const s = this.get(sessionId);
    this.sessions.delete(sessionId);
    for (const p of s.pending.values()) p.resolve({ allow: false, message: "Sessão encerrada" });
    s.pending.clear();
    s.run?.close();
    this.emit("removed", sessionId);
  }

  shutdown() {
    for (const id of [...this.sessions.keys()]) this.close(id);
    for (const f of this.follows.values()) f.ready.then((tf) => tf.stop()).catch(() => undefined);
    this.follows.clear();
  }

  private rejectAll(s: LiveSession, message = "Sessão encerrada") {
    for (const p of s.pending.values()) p.resolve({ allow: false, message });
    s.pending.clear();
    this.syncPending(s);
  }

  private syncPending(s: LiveSession) {
    const pendingPermissions = [...s.pending.values()].map((p) => p.req);
    let status = s.info.status;
    if (pendingPermissions.length) status = "waiting_input";
    else if (status === "waiting_input") status = "running";
    this.update(s, { pendingPermissions, status });
  }

  private push(s: LiveSession, ev: ChatEvent, emit = true) {
    if (this.sessions.get(s.info.id) !== s) return; // sessão já encerrada
    const full: ChatEvent = { ...ev, id: String(++this.seq), ts: ev.ts || Date.now() };
    s.events.push(full);
    if (s.events.length > this.cfg.maxEventsPerSession) s.events.splice(0, s.events.length - this.cfg.maxEventsPerSession);
    if (!emit) return;
    this.emit("event", s.info.id, full);
    if (full.kind === "assistant" || full.kind === "user" || full.kind === "tool_use") {
      this.update(s, { lastText: (full.text ?? "").slice(0, 200) });
    }
  }

  private update(s: LiveSession, patch: Partial<SessionInfo>) {
    if (this.sessions.get(s.info.id) !== s) return; // sessão já encerrada
    Object.assign(s.info, patch, { updatedAt: Date.now() });
    this.emit("session", s.info);
  }
}

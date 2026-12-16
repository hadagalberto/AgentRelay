// Provider genérico para agentes que falam o Agent Client Protocol (ACP) por stdio, o mesmo
// protocolo que o Zed e as IDEs JetBrains usam: `opencode acp`, `agy acp` (Antigravity)...
// Especificação: https://agentclientprotocol.com
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { cliEnv, JsonRpcProcess, RpcPool, stringifyInput, truncate } from "./jsonrpc.js";
import type {
  AccountConfig,
  AgentProvider,
  ChatEvent,
  HistoryItem,
  LiveRun,
  PermissionMode,
  SessionSink,
  StartParams,
} from "../types.js";

type EventOut = Omit<ChatEvent, "id" | "ts">;

const ACTIVE_WINDOW_MS = 2 * 60_000;

export interface AcpAgentSpec {
  kind: string;
  /** Nome para mensagens, ex.: "opencode". */
  label: string;
  /** Comando padrão (a conta pode trocar pelo campo `command`). */
  command: string;
  args: string[];
  /** Variáveis que separam o perfil (login/histórico) de cada conta. */
  profileEnv?(profileDir: string): Record<string, string>;
}

export function acpEnv(spec: AcpAgentSpec, account: AccountConfig): Record<string, string> {
  const env = cliEnv(account);
  if (account.profileDir && spec.profileEnv) Object.assign(env, spec.profileEnv(account.profileDir));
  return env;
}

/** opencode: login e sessões ficam em $XDG_DATA_HOME/opencode; a configuração continua compartilhada. */
export const OPENCODE: AcpAgentSpec = {
  kind: "opencode",
  label: "opencode",
  command: "opencode",
  args: ["acp"],
  profileEnv: (dir) => ({ XDG_DATA_HOME: dir }),
};

/**
 * Antigravity CLI: o login fica no chaveiro do sistema, um por computador, então não há pasta
 * de perfil por conta. Uma segunda conta só funciona com chave de API (GEMINI_API_KEY).
 */
export const ANTIGRAVITY: AcpAgentSpec = {
  kind: "antigravity",
  label: "Antigravity",
  command: "agy",
  args: ["acp"],
};

/** Texto de um bloco de conteúdo ACP (text, resource, image...). */
function blockText(c: any): string {
  if (!c) return "";
  if (c.type === "text") return String(c.text ?? "");
  if (c.type === "image") return "[imagem]";
  if (c.type === "audio") return "[áudio]";
  if (c.type === "resource_link") return `[${c.name ?? c.uri ?? "arquivo"}]`;
  if (c.type === "resource") return c.resource?.text ? String(c.resource.text) : `[${c.resource?.uri ?? "arquivo"}]`;
  return "";
}

function toolContentText(content: any[] | undefined): string {
  return (content ?? [])
    .map((c: any) => {
      if (c?.type === "content") return blockText(c.content);
      if (c?.type === "diff") return `Alterado: ${c.path}`;
      if (c?.type === "terminal") return "[saída no terminal]";
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

const KIND_NAMES: Record<string, string> = {
  read: "Read",
  edit: "Edit",
  delete: "Delete",
  move: "Move",
  search: "Grep",
  execute: "Bash",
  think: "Think",
  fetch: "WebFetch",
  switch_mode: "Modo",
};

function toolName(tc: any) {
  return KIND_NAMES[tc?.kind] ?? (tc?.kind && tc.kind !== "other" ? String(tc.kind) : String(tc?.title ?? "ferramenta"));
}

function toolInput(tc: any) {
  if (tc?.rawInput !== undefined) return stringifyInput(tc.rawInput, 20000);
  const diffs = (tc?.content ?? []).filter((c: any) => c?.type === "diff");
  if (diffs.length) return truncate(diffs.map((d: any) => `--- ${d.path}\n${d.newText ?? ""}`).join("\n"), 20000);
  return stringifyInput((tc?.locations ?? []).map((l: any) => l.path));
}

/**
 * Junta os pedaços (`*_chunk`) do `session/update` em eventos inteiros da timeline. O hub só
 * acrescenta eventos, então o texto acumula até mudar o tipo de atualização ou o turno acabar.
 */
export class AcpAggregator {
  private buf: { kind: "user" | "assistant" | "thinking"; text: string } | undefined;
  private tools = new Map<string, { title: string; done: boolean }>();
  private lastPlan = "";

  constructor(private emit: (ev: EventOut) => void) {}

  flush() {
    const b = this.buf;
    this.buf = undefined;
    if (b && b.text.trim()) this.emit({ kind: b.kind, text: b.text });
  }

  private chunk(kind: "user" | "assistant" | "thinking", text: string) {
    if (this.buf && this.buf.kind !== kind) this.flush();
    if (!this.buf) this.buf = { kind, text: "" };
    this.buf.text += text;
  }

  update(u: any) {
    switch (u?.sessionUpdate) {
      case "user_message_chunk":
        return this.chunk("user", blockText(u.content));
      case "agent_message_chunk":
        return this.chunk("assistant", blockText(u.content));
      case "agent_thought_chunk":
        return this.chunk("thinking", blockText(u.content));
      case "tool_call": {
        this.flush();
        const id = String(u.toolCallId);
        const title = String(u.title || toolName(u));
        if (!this.tools.has(id)) {
          this.tools.set(id, { title, done: false });
          this.emit({ kind: "tool_use", toolUseId: id, toolName: toolName(u), text: truncate(title, 200), input: toolInput(u) });
        }
        return this.toolStatus(id, u);
      }
      case "tool_call_update": {
        const id = String(u.toolCallId);
        if (!this.tools.has(id)) {
          // Atualização de uma ferramenta que começou antes de acompanharmos: anuncia agora.
          this.flush();
          const title = String(u.title || toolName(u));
          this.tools.set(id, { title, done: false });
          this.emit({ kind: "tool_use", toolUseId: id, toolName: toolName(u), text: truncate(title, 200), input: toolInput(u) });
        }
        return this.toolStatus(id, u);
      }
      case "plan": {
        const text = (u.entries ?? [])
          .map((e: any) => `${e.status === "completed" ? "☑" : e.status === "in_progress" ? "▸" : "☐"} ${e.content}`)
          .join("\n");
        if (!text || text === this.lastPlan) return;
        this.flush();
        this.lastPlan = text;
        return this.emit({ kind: "system", text: `Plano:\n${text}` });
      }
      default:
        return;
    }
  }

  private toolStatus(id: string, u: any) {
    const t = this.tools.get(id)!;
    if (t.done || (u.status !== "completed" && u.status !== "failed")) return;
    this.flush();
    t.done = true;
    const failed = u.status === "failed";
    let text = toolContentText(u.content);
    if (!text && u.rawOutput !== undefined)
      text = typeof u.rawOutput === "string" ? u.rawOutput : stringifyInput(u.rawOutput, 4000);
    this.emit({ kind: "tool_result", toolUseId: id, isError: failed, text: truncate(text || (failed ? "Falhou" : "ok"), 4000) });
  }
}

interface AgentCaps {
  loadSession: boolean;
  list: boolean;
  resume: boolean;
}

function capsOf(init: any): AgentCaps {
  const c = init?.agentCapabilities ?? {};
  return { loadSession: !!c.loadSession, list: !!c.sessionCapabilities?.list, resume: !!c.sessionCapabilities?.resume };
}

async function openAgent(spec: AcpAgentSpec, account: AccountConfig, cwd?: string) {
  if (account.profileDir && spec.profileEnv) mkdirSync(account.profileDir, { recursive: true });
  const proc = new JsonRpcProcess(account.command || spec.command, spec.args, {
    env: acpEnv(spec, account),
    cwd: cwd ?? homedir(),
    jsonrpcField: true,
    name: spec.label,
  });
  try {
    const init = await proc.request(
      "initialize",
      {
        protocolVersion: 1,
        // Sem fs/terminal do lado do cliente: o agente usa as ferramentas dele no próprio PC.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "agentrelay", title: "AgentRelay", version: "1" },
      },
      60_000,
    );
    return { proc, caps: capsOf(init) };
  } catch (e) {
    proc.close();
    throw e;
  }
}

/**
 * Escolhe a opção do pedido de permissão que corresponde à decisão do app. Nunca amplia o
 * escopo: "permitir uma vez" sem `allow_once` (ou "negar" sem `reject_once`) não vira uma regra
 * permanente; sem opção equivalente o pedido é cancelado. "Sempre" sem `allow_always` cai para
 * uma vez só, que é mais restrito.
 */
export function pickPermissionOption(options: any[], allow: boolean, always?: boolean): string | undefined {
  const order = allow ? (always ? ["allow_always", "allow_once"] : ["allow_once"]) : ["reject_once"];
  for (const k of order) {
    const o = (options ?? []).find((x: any) => x?.kind === k);
    if (o) return String(o.optionId);
  }
  return undefined;
}

/** Pedido que o modo atual aprova sozinho, sem perguntar no app. */
export function autoApproves(mode: PermissionMode | undefined, toolKind: string | undefined) {
  if (mode === "bypassPermissions") return true;
  if (mode === "acceptEdits") return toolKind === "edit" || toolKind === "delete" || toolKind === "move";
  return false;
}

/** Modo do agente que corresponde a "planejar" (só lê e propõe). */
function isPlanMode(m: { id?: string; name?: string; value?: string }) {
  return /plan/i.test(`${m.id ?? m.value ?? ""} ${m.name ?? ""}`);
}

export class AcpProvider implements AgentProvider {
  readonly kind: string;
  private readers = new RpcPool();
  /** Pasta de cada sessão vista no histórico (`session/load` exige o cwd). */
  private cwds = new Map<string, string>();
  /** Uma carga de transcrição por vez em cada leitor (as atualizações chegam por notificação). */
  private loadLock = new Map<string, Promise<unknown>>();

  constructor(readonly spec: AcpAgentSpec) {
    this.kind = spec.kind;
  }

  private key(a: AccountConfig) {
    // useApiKey muda o ambiente do processo: contas com política diferente não dividem o leitor.
    return JSON.stringify([a.command || this.spec.command, a.profileDir ?? "", !!a.useApiKey]);
  }

  private read<T>(account: AccountConfig, fn: (r: { proc: JsonRpcProcess; caps: AgentCaps }) => Promise<T>) {
    // O pool guarda o processo; as capacidades vão junto num WeakMap.
    return this.readers.use(
      this.key(account),
      async () => {
        const r = await openAgent(this.spec, account);
        capsByProc.set(r.proc, r.caps);
        return r.proc;
      },
      (proc) => fn({ proc, caps: capsByProc.get(proc)! }),
    );
  }

  async listHistory(account: AccountConfig, limit: number): Promise<HistoryItem[]> {
    return this.read(account, async ({ proc, caps }) => {
      if (!caps.list) return [];
      const out: HistoryItem[] = [];
      let cursor: string | null | undefined;
      const now = Date.now();
      do {
        const res = await proc.request("session/list", cursor ? { cursor } : {}, 30_000);
        for (const s of res?.sessions ?? []) {
          const updatedAt = s.updatedAt ? Date.parse(s.updatedAt) || 0 : 0;
          if (s.cwd) this.cwds.set(s.sessionId, s.cwd);
          out.push({
            nativeId: s.sessionId,
            accountId: account.id,
            title: s.title || s.sessionId,
            cwd: s.cwd,
            updatedAt,
            active: now - updatedAt < ACTIVE_WINDOW_MS,
            source: this.spec.kind,
          });
        }
        cursor = res?.nextCursor;
      } while (cursor && out.length < limit);
      return out.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
    });
  }

  private async cwdOf(account: AccountConfig, nativeId: string) {
    if (!this.cwds.has(nativeId)) await this.listHistory(account, 500).catch(() => []);
    return this.cwds.get(nativeId);
  }

  async loadTranscript(account: AccountConfig, nativeId: string): Promise<ChatEvent[]> {
    const cwd = await this.cwdOf(account, nativeId);
    const key = this.key(account);
    const prev = this.loadLock.get(key) ?? Promise.resolve();
    const run = prev
      .catch(() => undefined)
      .then(() =>
        this.read(account, async ({ proc, caps }) => {
          if (!caps.loadSession) return [] as ChatEvent[];
          const evs: EventOut[] = [];
          const agg = new AcpAggregator((e) => evs.push(e));
          const off = proc.onNotification((method, p) => {
            if (method === "session/update" && p?.sessionId === nativeId) agg.update(p.update);
          });
          try {
            await proc.request("session/load", { sessionId: nativeId, cwd: cwd ?? homedir(), mcpServers: [] }, 120_000);
          } finally {
            off();
          }
          agg.flush();
          // Libera a memória do leitor; agentes sem session/close simplesmente ignoram.
          proc.request("session/close", { sessionId: nativeId }, 10_000).catch(() => undefined);
          return evs.map((e, i) => ({ ...e, id: `h${i}`, ts: 0 }) as ChatEvent);
        }),
      );
    this.loadLock.set(key, run);
    return run;
  }

  start(account: AccountConfig, params: StartParams, sink: SessionSink): LiveRun {
    const spec = this.spec;
    let proc: JsonRpcProcess | undefined;
    let closed = false;
    let sessionId: string | undefined;
    let mode = params.permissionMode;
    let prompting = false;
    let sessionReady = false; // sessão criada e modo/modelo aplicados
    let modeChain: Promise<unknown> = Promise.resolve(); // trocas de modo, uma de cada vez
    let modeChanges = 0; // trocas pedidas e não concluídas: nenhum prompt sai enquanto houver
    let planBlocked = false; // "Planejar" pedido mas não aplicado: nada é enviado até trocar o modo
    let replaying = false; // session/load reenvia o histórico, que o hub já mostrou
    const queue: string[] = [];
    const permissions = new Set<AbortController>();
    let modes: { currentModeId?: string; availableModes: { id: string; name?: string }[] } | undefined;
    let configOptions: any[] = [];
    let normalModeId: string | undefined; // modo "não plano" para voltar depois de planejar

    const agg = new AcpAggregator((ev) => sink.event(ev));

    const modeOption = () => configOptions.find((o) => o?.category === "mode" && Array.isArray(o.options));
    /** Valores de uma opção; o ACP permite agrupar ({ group/groupId, name, options: [...] }). */
    const flatOptions = (opt: any): any[] =>
      (opt?.options ?? []).flatMap((o: any) => (Array.isArray(o?.options) ? o.options : [o]));
    const modelOption = () => configOptions.find((o) => o?.category === "model" && Array.isArray(o.options));

    function rememberNormalMode() {
      const opt = modeOption();
      if (opt) {
        const cur = flatOptions(opt).find((o: any) => o.value === opt.currentValue);
        if (cur && !isPlanMode(cur)) normalModeId = cur.value;
        else normalModeId ??= flatOptions(opt).find((o: any) => !isPlanMode(o))?.value;
      } else if (modes) {
        const cur = modes.availableModes.find((m) => m.id === modes!.currentModeId);
        if (cur && !isPlanMode(cur)) normalModeId = cur.id;
        else normalModeId ??= modes.availableModes.find((m) => !isPlanMode(m))?.id;
      }
    }

    /** Aplica o modo pedido. Devolve false quando o agente não tem um modo equivalente. */
    async function applyMode(): Promise<boolean> {
      if (!proc || !sessionId) return false;
      const opt = modeOption();
      const list: { id: string; name?: string }[] = opt
        ? flatOptions(opt).map((o: any) => ({ id: o.value, name: o.name }))
        : (modes?.availableModes ?? []);
      const target = mode === "plan" ? list.find(isPlanMode)?.id : normalModeId;
      // Sem modo plano no agente, "Planejar" não tem como valer: quem chamou avisa o usuário.
      // Os outros modos são garantidos pelas respostas de permissão do próprio bridge.
      if (!target) return mode !== "plan";
      const current = opt ? opt.currentValue : modes?.currentModeId;
      if (target === current) return true;
      if (opt) {
        const r = await proc.request("session/set_config_option", { sessionId, configId: opt.id, value: target }, 30_000);
        if (Array.isArray(r?.configOptions)) {
          configOptions = r.configOptions;
          if (modeOption()?.currentValue !== target) throw new Error(`o ${spec.label} não aceitou o modo ${target}`);
        }
      } else {
        await proc.request("session/set_mode", { sessionId, modeId: target }, 30_000);
        if (modes) modes.currentModeId = target;
      }
      return true;
    }

    function reportModel() {
      const m = modelOption();
      if (m?.currentValue) sink.model(String(m.currentValue));
    }

    const ready = (async () => {
      sink.status("starting");
      const opened = await openAgent(spec, account, params.cwd);
      proc = opened.proc;
      if (closed) {
        proc.close();
        return;
      }
      proc.onExit((err) => {
        abortPermissions();
        if (closed) return;
        sink.event({ kind: "error", text: err?.message ?? `O ${spec.label} foi encerrado` });
        sink.status("error");
      });
      proc.onNotification((method, p) => {
        if (method !== "session/update" || (sessionId && p?.sessionId !== sessionId)) return;
        const u = p.update;
        switch (u?.sessionUpdate) {
          case "usage_update":
            if (typeof u.cost?.amount === "number" && (u.cost.currency ?? "USD") === "USD") sink.cost(u.cost.amount);
            return;
          case "current_mode_update":
            if (modes) modes.currentModeId = u.currentModeId;
            return;
          case "config_option_update":
            if (Array.isArray(u.configOptions)) configOptions = u.configOptions;
            reportModel();
            return;
        }
        if (replaying || u?.sessionUpdate === "user_message_chunk") return; // o hub já mostrou
        agg.update(u);
      });
      proc.onRequest(async (method, p) => {
        if (method !== "session/request_permission") throw new Error(`Método não suportado: ${method}`);
        const tc = p?.toolCall ?? {};
        const options: any[] = p?.options ?? [];
        if (autoApproves(mode, tc.kind)) {
          const id = pickPermissionOption(options, true);
          if (id) return { outcome: { outcome: "selected", optionId: id } };
        }
        agg.flush();
        const ac = new AbortController();
        permissions.add(ac);
        try {
          const d = await sink.requestPermission(
            {
              toolName: toolName(tc),
              summary: truncate(String(tc.title || toolName(tc)), 200),
              input: toolInput(tc),
              canAlwaysAllow: options.some((o) => o?.kind === "allow_always"),
            },
            ac.signal,
          );
          if (ac.signal.aborted) return { outcome: { outcome: "cancelled" } };
          const id = pickPermissionOption(options, d.allow, d.always);
          return id ? { outcome: { outcome: "selected", optionId: id } } : { outcome: { outcome: "cancelled" } };
        } finally {
          permissions.delete(ac);
        }
      });

      const base = { cwd: params.cwd, mcpServers: [] };
      let res: any;
      if (params.resumeNativeId) {
        sessionId = params.resumeNativeId;
        if (opened.caps.resume) res = await proc.request("session/resume", { sessionId, ...base }, 120_000);
        else if (opened.caps.loadSession) {
          replaying = true;
          try {
            res = await proc.request("session/load", { sessionId, ...base }, 120_000);
          } finally {
            replaying = false;
          }
        } else throw new Error(`O ${spec.label} não permite retomar sessões por aqui`);
      } else {
        res = await proc.request("session/new", base, 120_000);
        sessionId = res?.sessionId;
      }
      if (!sessionId) throw new Error(`O ${spec.label} não devolveu o ID da sessão`);
      sink.nativeId(sessionId);
      if (res?.modes?.availableModes) modes = res.modes;
      if (Array.isArray(res?.configOptions)) configOptions = res.configOptions;
      rememberNormalMode();
      const wanted = params.model ?? account.defaultModel;
      if (wanted) await setModel(wanted).catch((e) => sink.event({ kind: "error", text: `Modelo ${wanted}: ${e.message}` }));
      else reportModel();
      const applied = await applyMode().catch((e) => {
        sink.event({ kind: "error", text: `Não consegui trocar o modo: ${e.message}` });
        return false;
      });
      if (!applied && mode === "plan") {
        // Não roda o pedido fora do modo plano: o usuário decide o que fazer.
        queue.length = 0;
        planBlocked = true;
        sink.event({
          kind: "error",
          text: `O ${spec.label} não entrou no modo Planejar; a mensagem não foi enviada. Troque o modo e envie de novo.`,
        });
      } else if (params.prompt) queue.unshift(params.prompt);
      sessionReady = true;
      pump();
    })();
    ready.catch((err) => {
      if (closed) return;
      sink.event({ kind: "error", text: String(err?.message ?? err) });
      sink.status("error");
      proc?.close();
    });

    function abortPermissions() {
      for (const a of permissions) a.abort();
      permissions.clear();
    }

    async function setModel(model: string) {
      const opt = modelOption();
      if (!proc || !sessionId) return;
      if (opt) {
        const r = await proc.request("session/set_config_option", { sessionId, configId: opt.id, value: model }, 30_000);
        if (Array.isArray(r?.configOptions)) configOptions = r.configOptions;
      } else {
        await proc.request("session/set_model", { sessionId, modelId: model }, 30_000);
      }
      sink.model(model);
    }

    function prompt(text: string) {
      if (!proc || !sessionId) return;
      prompting = true;
      sink.status("running");
      const started = Date.now();
      proc.request("session/prompt", { sessionId, prompt: [{ type: "text", text }] }).then(
        (r) => {
          agg.flush();
          const reason = r?.stopReason;
          const labels: Record<string, string> = {
            end_turn: "Turno concluído",
            cancelled: "Turno interrompido",
            max_tokens: "Turno terminou: limite de tokens",
            max_turn_requests: "Turno terminou: limite de passos",
            refusal: "O agente recusou o pedido",
          };
          sink.event({
            kind: "result",
            isError: reason === "refusal",
            text: labels[reason] ?? `Turno terminou: ${reason ?? "?"}`,
            durationMs: Date.now() - started,
          });
          done();
        },
        (err) => {
          agg.flush();
          if (!closed) sink.event({ kind: "error", text: String(err?.message ?? err) });
          done();
        },
      );
    }

    function done() {
      prompting = false;
      abortPermissions();
      pump();
    }

    /** Único caminho que envia prompts: um por vez, só com a sessão pronta. */
    function pump() {
      if (closed || !proc?.alive || !sessionReady || prompting || modeChanges > 0) return;
      if (planBlocked && queue.length) {
        queue.length = 0; // fora do modo plano o pedido não roda; o usuário troca o modo e reenvia
        sink.event({ kind: "error", text: `O ${spec.label} não está no modo Planejar; troque o modo antes de enviar.` });
        sink.status("idle");
        return;
      }
      const next = queue.shift();
      if (next !== undefined) prompt(next);
      else sink.status("idle");
    }

    return {
      send: (text) => {
        sink.status("running");
        queue.push(text);
        pump();
      },
      interrupt: async () => {
        queue.length = 0;
        abortPermissions();
        await ready.catch(() => undefined);
        if (proc && sessionId && prompting) proc.notify("session/cancel", { sessionId });
      },
      setPermissionMode: (m) => {
        // Uma troca por vez: a seguinte só lê o modo atual depois da anterior terminar.
        modeChanges++; // já conta aqui, para um envio logo em seguida esperar a troca
        const run = modeChain.then(async () => {
          await ready;
          const prev = mode;
          mode = m;
          if (prev !== "plan" && m !== "plan") {
            planBlocked = false; // os outros modos valem nas respostas de permissão
            return;
          }
          // Pedidos enviados durante uma entrada em Planejar que falhou esperavam o plano: descarta.
          const dropQueued = () => {
            if (m === "plan" && prev !== "plan" && queue.length) {
              queue.length = 0;
              sink.event({ kind: "error", text: "Mensagens pendentes descartadas: o modo Planejar não foi aplicado." });
            }
          };
          const ok = await applyMode().catch((e) => {
            mode = prev;
            dropQueued();
            // Saindo do plano sem confirmação: o agente pode já estar fora dele, então
            // nada é enviado até uma troca confirmada.
            if (prev === "plan") planBlocked = true;
            throw e;
          });
          if (!ok) {
            mode = prev;
            dropQueued();
            throw new Error(`O ${spec.label} não tem modo Planejar`);
          }
          planBlocked = false;
        });
        const done = () => {
          modeChanges--;
          pump();
        };
        run.then(done, done);
        modeChain = run.catch(() => undefined);
        return run;
      },
      setModel: async (m) => {
        await ready;
        await setModel(m);
      },
      close: () => {
        closed = true;
        abortPermissions();
        proc?.close();
        sink.status("closed");
      },
    };
  }

  dispose() {
    return this.readers.closeAll();
  }
}

const capsByProc = new WeakMap<JsonRpcProcess, AgentCaps>();

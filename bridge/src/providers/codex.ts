// Provider do Codex (OpenAI) via `codex app-server`: o mesmo protocolo JSON-RPC que a extensão
// do VS Code e o app desktop usam. Cada conta é um CODEX_HOME (login e histórico separados).
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cliEnv, JsonRpcProcess, RpcPool, stringifyInput, truncate } from "./jsonrpc.js";
import type {
  AccountConfig,
  AgentProvider,
  ChatEvent,
  HistoryItem,
  LiveRun,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  Question,
  SessionSink,
  StartParams,
  TranscriptFollow,
} from "../types.js";

type EventOut = Omit<ChatEvent, "id" | "ts">;

/** Sessão alterada neste intervalo aparece como "ao vivo" no histórico. */
const ACTIVE_WINDOW_MS = 2 * 60_000;
/** Intervalo entre consultas ao acompanhar uma sessão aberta fora do AgentRelay. */
const FOLLOW_POLL_MS = 2500;
/** Teto de itens carregados de uma sessão antiga. */
const MAX_TRANSCRIPT_ITEMS = 3000;

export function codexCommand(a: AccountConfig) {
  return a.command || "codex";
}

export function codexHome(a: AccountConfig) {
  return a.profileDir ?? process.env.CODEX_HOME ?? join(homedir(), ".codex");
}

export function codexEnv(a: AccountConfig): Record<string, string> {
  const env = cliEnv(a);
  if (a.profileDir) env.CODEX_HOME = a.profileDir;
  return env;
}

/** Como cada modo de permissão do app vira política de aprovação + sandbox do Codex. */
export function codexPolicy(mode: PermissionMode | undefined): {
  approvalPolicy: "untrusted" | "on-request" | "never";
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
} {
  switch (mode) {
    case "bypassPermissions":
      return { approvalPolicy: "never", sandbox: "danger-full-access" };
    case "plan":
      return { approvalPolicy: "on-request", sandbox: "read-only" };
    case "acceptEdits":
    case "auto":
    case "dontAsk":
      return { approvalPolicy: "on-request", sandbox: "workspace-write" };
    default:
      // Pergunta antes de qualquer comando fora da lista de comandos seguros (ls, cat...).
      return { approvalPolicy: "untrusted", sandbox: "workspace-write" };
  }
}

function sandboxPolicy(sandbox: ReturnType<typeof codexPolicy>["sandbox"]) {
  if (sandbox === "danger-full-access") return { type: "dangerFullAccess" };
  if (sandbox === "read-only") return { type: "readOnly", networkAccess: false };
  return { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
}

/** Abre um `codex app-server` e faz o handshake. `prefixArgs` serve aos testes (servidor falso). */
export async function openAppServer(account: AccountConfig, cwd?: string, prefixArgs: string[] = []): Promise<JsonRpcProcess> {
  // O Codex se recusa a abrir com um CODEX_HOME que não existe (conta nova, ainda sem login).
  if (account.profileDir) mkdirSync(account.profileDir, { recursive: true });
  const proc = new JsonRpcProcess(codexCommand(account), [...prefixArgs, "app-server"], {
    env: codexEnv(account),
    cwd,
    name: "Codex",
  });
  try {
    await proc.request(
      "initialize",
      {
        clientInfo: { name: "agentrelay", title: "AgentRelay", version: "1" },
        capabilities: { experimentalApi: true, requestAttestation: false },
      },
      30_000,
    );
    proc.notify("initialized");
    return proc;
  } catch (e) {
    proc.close();
    throw e;
  }
}

function userText(content: any[] | undefined): string {
  return (content ?? [])
    .map((c: any) => (c?.type === "text" ? c.text : c?.type === "image" || c?.type === "localImage" ? "[imagem]" : ""))
    .filter(Boolean)
    .join("\n");
}

function changedPaths(changes: any[] | undefined) {
  return (changes ?? []).map((c: any) => c?.path).filter(Boolean) as string[];
}

/** Resumo e entrada de uma ferramenta do Codex, para a linha da timeline e o pedido de aprovação. */
export function describeCodexTool(item: any): { toolName: string; text: string; input: string } | undefined {
  switch (item?.type) {
    case "commandExecution":
      return { toolName: "Bash", text: `$ ${truncate(String(item.command ?? ""), 200)}`, input: String(item.command ?? "") };
    case "fileChange": {
      const paths = changedPaths(item.changes);
      return {
        toolName: "Edit",
        text: `Edit ${paths.join(", ")}`,
        input: truncate((item.changes ?? []).map((c: any) => `--- ${c.path}\n${c.diff ?? ""}`).join("\n"), 20000),
      };
    }
    case "mcpToolCall":
      return {
        toolName: `${item.server}.${item.tool}`,
        text: `${item.server}.${item.tool}`,
        input: stringifyInput(item.arguments),
      };
    case "dynamicToolCall":
      return { toolName: String(item.tool), text: String(item.tool), input: stringifyInput(item.arguments) };
    case "webSearch":
      return { toolName: "WebSearch", text: `WebSearch ${item.query ?? ""}`, input: String(item.query ?? "") };
    case "collabAgentToolCall":
      return {
        toolName: "Agent",
        text: `Agent: ${truncate(String(item.prompt ?? item.tool ?? ""), 120)}`,
        input: stringifyInput(item.prompt),
      };
    default:
      return undefined;
  }
}

function toolResult(item: any): EventOut | undefined {
  switch (item?.type) {
    case "commandExecution": {
      const failed = item.status === "failed" || item.status === "declined" || (item.exitCode ?? 0) !== 0;
      const out = String(item.aggregatedOutput ?? "").trim();
      const text =
        item.status === "declined" ? "Comando recusado" : out || (failed ? `Saiu com código ${item.exitCode}` : "(sem saída)");
      return { kind: "tool_result", toolUseId: item.id, isError: failed, text: truncate(text, 4000) };
    }
    case "fileChange": {
      const ok = item.status === "completed";
      const text = ok
        ? `Alterado: ${changedPaths(item.changes).join(", ")}`
        : item.status === "declined"
          ? "Alteração recusada"
          : "Alteração falhou";
      return { kind: "tool_result", toolUseId: item.id, isError: !ok, text };
    }
    case "mcpToolCall": {
      if (item.error) return { kind: "tool_result", toolUseId: item.id, isError: true, text: String(item.error.message) };
      const text = (item.result?.content ?? [])
        .map((c: any) => (c?.type === "text" ? c.text : `[${c?.type ?? "conteúdo"}]`))
        .join("\n");
      return { kind: "tool_result", toolUseId: item.id, isError: false, text: truncate(text || "ok", 4000) };
    }
    case "dynamicToolCall": {
      const text = (item.contentItems ?? []).map((c: any) => (c?.type === "inputText" ? c.text : "[imagem]")).join("\n");
      return { kind: "tool_result", toolUseId: item.id, isError: item.success === false, text: truncate(text || "ok", 4000) };
    }
    case "webSearch":
    case "collabAgentToolCall":
      return { kind: "tool_result", toolUseId: item.id, isError: false, text: "ok" };
    default:
      return undefined;
  }
}

/** Converte um item de conversa do Codex (ThreadItem) em eventos da timeline. */
export function normalizeCodexItem(item: any, opts: { includeUser?: boolean; includeToolUse?: boolean } = {}): EventOut[] {
  const { includeUser = true, includeToolUse = true } = opts;
  switch (item?.type) {
    case "userMessage": {
      const text = userText(item.content);
      return includeUser && text.trim() ? [{ kind: "user", text }] : [];
    }
    case "agentMessage":
      return item.text?.trim() ? [{ kind: "assistant", text: item.text }] : [];
    case "reasoning": {
      const text = [...(item.summary ?? []), ...(item.summary?.length ? [] : (item.content ?? []))].join("\n").trim();
      return text ? [{ kind: "thinking", text }] : [];
    }
    case "plan":
      return item.text?.trim() ? [{ kind: "assistant", text: item.text }] : [];
    case "contextCompaction":
      return [{ kind: "system", text: "Contexto compactado" }];
    case "enteredReviewMode":
      return [{ kind: "system", text: "Revisão iniciada" }];
    case "exitedReviewMode":
      return item.review?.trim() ? [{ kind: "assistant", text: item.review }] : [];
    default: {
      const tool = describeCodexTool(item);
      if (!tool) return [];
      const out: EventOut[] = [];
      if (includeToolUse) out.push({ kind: "tool_use", toolUseId: item.id, ...tool });
      const r = toolResult(item);
      if (r) out.push(r);
      return out;
    }
  }
}

/** Fonte gravada pelo Codex (cli, vscode, exec, appServer...) como texto curto. */
function sourceLabel(src: unknown): string | undefined {
  if (typeof src === "string") return `codex-${src}`;
  if (src && typeof src === "object") return `codex-${Object.keys(src)[0]}`;
  return undefined;
}

function isSubagent(t: any) {
  return !!t.parentThreadId || (t.source && typeof t.source === "object" && ("subAgent" in t.source || "subagent" in t.source));
}

export class CodexProvider implements AgentProvider {
  readonly kind = "codex";
  private readers = new RpcPool();

  constructor(private opts: { prefixArgs?: string[] } = {}) {}

  private read<T>(account: AccountConfig, fn: (p: JsonRpcProcess) => Promise<T>) {
    return this.readers.use(
      // useApiKey muda o ambiente do processo: contas com política diferente não dividem o leitor.
      JSON.stringify([codexCommand(account), codexHome(account), !!account.useApiKey]),
      () => openAppServer(account, undefined, this.opts.prefixArgs),
      fn,
    );
  }

  async listHistory(account: AccountConfig, limit: number): Promise<HistoryItem[]> {
    const res = await this.read(account, (p) =>
      p.request("thread/list", { limit, sortKey: "updated_at", sourceKinds: ["cli", "vscode", "exec", "appServer"] }, 30_000),
    );
    const now = Date.now();
    return (res?.data ?? [])
      .filter((t: any) => !t.ephemeral && !isSubagent(t))
      .map((t: any) => {
        const updatedAt = Number(t.updatedAt ?? t.createdAt ?? 0) * 1000;
        return {
          nativeId: t.id,
          accountId: account.id,
          title: t.name || t.preview || t.id,
          cwd: t.cwd,
          gitBranch: t.gitInfo?.branch ?? undefined,
          updatedAt,
          active: t.status?.type === "active" || now - updatedAt < ACTIVE_WINDOW_MS,
          source: sourceLabel(t.source),
        } satisfies HistoryItem;
      });
  }

  /** Itens da sessão em ordem cronológica; acima do teto, ficam os mais recentes. */
  private async items(p: JsonRpcProcess, threadId: string, max = MAX_TRANSCRIPT_ITEMS): Promise<{ id: string; item: any }[]> {
    const out: { id: string; item: any }[] = [];
    let cursor: string | null | undefined;
    do {
      const res = await p.request("thread/items/list", { threadId, cursor, limit: 200, sortDirection: "desc" }, 30_000);
      for (const e of res?.data ?? []) if (e?.item?.id) out.push({ id: e.item.id, item: e.item });
      cursor = res?.nextCursor;
    } while (cursor && out.length < max);
    return out.slice(0, max).reverse();
  }

  async loadTranscript(account: AccountConfig, nativeId: string): Promise<ChatEvent[]> {
    const items = await this.read(account, (p) => this.items(p, nativeId));
    const out: ChatEvent[] = [];
    let i = 0;
    for (const { item } of items) {
      if (item.status === "inProgress") continue; // ainda rodando: o resultado não existe
      for (const ev of normalizeCodexItem(item)) out.push({ ...ev, id: `h${i++}`, ts: 0 });
    }
    return out;
  }

  async followTranscript(
    account: AccountConfig,
    nativeId: string,
    onEvents: (events: EventOut[], reset: boolean) => void,
  ): Promise<TranscriptFollow> {
    const seen = new Set<string>();
    // Itens ainda em andamento: ficam fora de `seen` e são procurados até concluírem, mesmo que
    // um item mais novo já tenha concluído antes deles (e esteja acima na lista).
    const pending = new Set<string>();
    const initialItems = await this.read(account, (p) => this.items(p, nativeId));
    const initial: EventOut[] = [];
    for (const { id, item } of initialItems) {
      if (item.status === "inProgress") {
        pending.add(id); // volta completo numa próxima consulta
        continue;
      }
      seen.add(id);
      initial.push(...normalizeCodexItem(item));
    }
    let stopped = false;
    let timer: NodeJS.Timeout | undefined;
    const poll = async () => {
      if (stopped) return;
      try {
        // As mais recentes primeiro, página por página, até achar um item já visto: assim um
        // lote maior que uma página não perde os mais antigos.
        const fresh: any[] = [];
        let cursor: string | null | undefined;
        let pages = 0;
        let reachedSeen = false;
        const met = new Set<string>(); // pendentes encontrados nesta volta
        const missingPending = () => [...pending].some((id) => !met.has(id));
        do {
          const res = await this.read(account, (p) =>
            p.request("thread/items/list", { threadId: nativeId, cursor, limit: 100, sortDirection: "desc" }, 30_000),
          );
          for (const e of res?.data ?? []) {
            const it = e?.item;
            if (!it?.id) continue;
            if (seen.has(it.id)) {
              reachedSeen = true;
              if (!missingPending()) break;
              continue;
            }
            if (pending.has(it.id)) met.add(it.id);
            else if (reachedSeen) continue; // abaixo do limite só interessam os pendentes
            if (it.status === "inProgress") {
              pending.add(it.id);
              met.add(it.id);
              continue;
            }
            fresh.push(it);
          }
          cursor = res?.nextCursor;
        } while ((!reachedSeen || missingPending()) && cursor && ++pages < 30);
        // Pendente que ficou além de 30 páginas (3000 itens mais novos): para de procurar, senão
        // toda volta varreria as 30 páginas. A conclusão dele aparece ao reabrir a sessão.
        if (reachedSeen || !cursor) for (const id of pending) if (!met.has(id)) pending.delete(id);
        fresh.reverse();
        const evs: EventOut[] = [];
        for (const it of fresh) {
          seen.add(it.id);
          pending.delete(it.id);
          evs.push(...normalizeCodexItem(it));
        }
        if (evs.length && !stopped) onEvents(evs, false);
      } catch {
        /* tenta de novo na próxima volta */
      }
      if (!stopped) timer = setTimeout(poll, FOLLOW_POLL_MS);
    };
    timer = setTimeout(poll, FOLLOW_POLL_MS);
    return {
      initial,
      stop: () => {
        stopped = true;
        if (timer) clearTimeout(timer);
      },
    };
  }

  start(account: AccountConfig, params: StartParams, sink: SessionSink): LiveRun {
    const prefixArgs = this.opts.prefixArgs;
    let proc: JsonRpcProcess | undefined;
    let closed = false;
    let threadId: string | undefined;
    let activeTurn: string | undefined;
    let mode = params.permissionMode;
    let model = params.model ?? account.defaultModel;
    let policyDirty = false;
    let sessionReady = false; // thread criada/retomada
    let interruptRequested = false; // "Parar" chegou antes do ID do turno
    let attempt = 0; // cada turn/start; respostas de tentativas antigas são ignoradas
    const queue: string[] = [];
    const announced = new Set<string>(); // ferramentas cuja linha "tool_use" já saiu
    const fileChanges = new Map<string, any>(); // itemId -> item, para descrever o pedido de aprovação
    const approvals = new Map<string | number, AbortController>();
    let retryNoticeTurn: string | undefined;

    const ready = (async () => {
      sink.status("starting");
      proc = await openAppServer(account, params.cwd, prefixArgs);
      if (closed) {
        proc.close();
        return;
      }
      proc.onExit((err) => {
        abortApprovals();
        if (closed) return;
        sink.event({ kind: "error", text: err?.message ?? "O Codex foi encerrado" });
        sink.status("error");
      });
      proc.onRequest((method, p, id) => handleRequest(method, p, id));
      proc.onNotification((method, p) => handleNotification(method, p));

      const pol = codexPolicy(mode);
      const common = { cwd: params.cwd, model: model ?? null, approvalPolicy: pol.approvalPolicy, sandbox: pol.sandbox };
      const res = params.resumeNativeId
        ? await proc.request("thread/resume", { threadId: params.resumeNativeId, ...common, excludeTurns: true }, 60_000)
        : await proc.request("thread/start", common, 60_000);
      threadId = res?.thread?.id;
      if (!threadId) throw new Error("O Codex não devolveu o ID da sessão");
      sink.nativeId(threadId);
      if (res?.model) sink.model(res.model);
      if (params.prompt) queue.unshift(params.prompt);
      sessionReady = true;
      pump();
    })();
    ready.catch((err) => {
      if (closed) return;
      sink.event({ kind: "error", text: String(err?.message ?? err) });
      sink.status("error");
      proc?.close();
    });

    function abortApprovals() {
      for (const a of approvals.values()) a.abort();
      approvals.clear();
    }

    function startTurn(text: string) {
      if (!proc || !threadId) return;
      const body: Record<string, unknown> = { threadId, input: [{ type: "text", text, text_elements: [] }] };
      if (policyDirty) {
        const pol = codexPolicy(mode);
        body.approvalPolicy = pol.approvalPolicy;
        body.sandboxPolicy = sandboxPolicy(pol.sandbox);
        policyDirty = false;
      }
      if (model) body.model = model;
      const sentPolicy = !!body.approvalPolicy;
      sink.status("running");
      activeTurn = "pending";
      const my = ++attempt;
      proc.request("turn/start", body, 60_000).then(
        (r) => {
          // O turno pode já ter terminado (e o próximo começado) antes desta resposta.
          if (my === attempt && activeTurn === "pending" && r?.turn?.id) gotTurnId(r.turn.id);
        },
        (err) => {
          // Tentativa antiga, ou o turno começou mesmo assim (turn/started chegou): não mexe na fila.
          if (my !== attempt || activeTurn !== "pending") return;
          if (sentPolicy) policyDirty = true; // a política nova não chegou a valer: manda de novo
          activeTurn = undefined;
          interruptRequested = false;
          // Processo morto ou sessão fechada: mantém o estado final (error/closed) já publicado.
          if (closed || !proc?.alive) return;
          sink.event({ kind: "error", text: String(err?.message ?? err) });
          pump(); // segue a fila na ordem em que o app enviou
        },
      );
    }

    function gotTurnId(id: string) {
      activeTurn = id;
      if (interruptRequested && proc && threadId) {
        interruptRequested = false;
        proc.request("turn/interrupt", { threadId, turnId: id }, 15_000).catch(() => undefined);
      }
    }

    /** Único caminho que inicia turnos: um por vez, só com a sessão pronta. */
    function pump() {
      if (closed || !proc?.alive || !sessionReady || activeTurn) return;
      const t = queue.shift();
      if (t !== undefined) startTurn(t);
      else sink.status("idle");
    }

    async function ask(
      req: Omit<PermissionRequest, "requestId" | "sessionId" | "createdAt">,
      rpcId: string | number,
    ): Promise<PermissionDecision> {
      const ac = new AbortController();
      approvals.set(rpcId, ac);
      try {
        return await sink.requestPermission(req, ac.signal);
      } finally {
        approvals.delete(rpcId);
      }
    }

    async function handleRequest(method: string, p: any, rpcId: string | number): Promise<unknown> {
      if (p?.threadId && threadId && p.threadId !== threadId) throw new Error("Sessão desconhecida");
      switch (method) {
        case "item/commandExecution/requestApproval": {
          const cmd = String(p.command ?? "");
          const what = p.networkApprovalContext ? `Acesso à rede: ${cmd || p.reason || ""}` : `$ ${truncate(cmd, 200)}`;
          const d = await ask(
            {
              toolName: "Bash",
              summary: what,
              input: stringifyInput({ command: cmd, cwd: p.cwd, reason: p.reason ?? undefined }, 20000),
              canAlwaysAllow: true,
            },
            rpcId,
          );
          return { decision: d.allow ? (d.always ? "acceptForSession" : "accept") : "decline" };
        }
        case "item/fileChange/requestApproval": {
          const item = fileChanges.get(p.itemId);
          const paths = changedPaths(item?.changes);
          const d = await ask(
            {
              toolName: "Edit",
              summary: paths.length ? `Edit ${paths.join(", ")}` : `Alterar arquivos${p.grantRoot ? ` em ${p.grantRoot}` : ""}`,
              input: item ? describeCodexTool(item)!.input : stringifyInput({ reason: p.reason, grantRoot: p.grantRoot }),
              canAlwaysAllow: true,
            },
            rpcId,
          );
          return { decision: d.allow ? (d.always ? "acceptForSession" : "accept") : "decline" };
        }
        case "item/permissions/requestApproval": {
          const d = await ask(
            {
              toolName: "Permissões",
              summary: `Permissões extras${p.reason ? `: ${p.reason}` : ""}`,
              input: stringifyInput(p.permissions, 20000),
              canAlwaysAllow: true,
            },
            rpcId,
          );
          const granted: Record<string, unknown> = {};
          if (d.allow) {
            if (p.permissions?.network) granted.network = p.permissions.network;
            if (p.permissions?.fileSystem) granted.fileSystem = p.permissions.fileSystem;
          }
          return { permissions: granted, scope: d.always ? "session" : "turn" };
        }
        case "item/tool/requestUserInput": {
          const qs: any[] = p.questions ?? [];
          const questions: Question[] = qs.map((q) => ({
            question: q.question,
            header: q.header,
            multiSelect: false,
            options: (q.options ?? []).map((o: any) => ({ label: o.label, description: o.description })),
          }));
          const d = await ask(
            {
              toolName: "AskUserQuestion",
              summary: qs.map((q) => q.question).join(" / "),
              input: stringifyInput(qs),
              questions,
              canAlwaysAllow: false,
            },
            rpcId,
          );
          const answers: Record<string, { answers: string[] }> = {};
          if (d.allow)
            for (const q of qs) {
              const a = d.answers?.[q.question];
              if (a) answers[q.id] = { answers: [a] };
            }
          return { answers };
        }
        case "mcpServer/elicitation/request":
          // Formulários de servidores MCP ainda não têm tela no app.
          return { action: "decline", content: null, _meta: null };
        case "execCommandApproval": {
          const cmd = (p.command ?? []).join(" ");
          const d = await ask(
            {
              toolName: "Bash",
              summary: `$ ${truncate(cmd, 200)}`,
              input: stringifyInput({ command: cmd, cwd: p.cwd }),
              canAlwaysAllow: true,
            },
            rpcId,
          );
          return {
            decision: d.allow
              ? d.always
                ? "approved_for_session"
                : "approved"
              : { denied: { rejection: d.message || "Negado pelo app" } },
          };
        }
        case "applyPatchApproval": {
          const paths = Object.keys(p.fileChanges ?? {});
          const d = await ask(
            {
              toolName: "Edit",
              summary: `Edit ${paths.join(", ")}`,
              input: stringifyInput(p.fileChanges, 20000),
              canAlwaysAllow: true,
            },
            rpcId,
          );
          return {
            decision: d.allow
              ? d.always
                ? "approved_for_session"
                : "approved"
              : { denied: { rejection: d.message || "Negado pelo app" } },
          };
        }
        default:
          throw new Error(`Pedido não suportado pelo AgentRelay: ${method}`);
      }
    }

    function handleNotification(method: string, p: any) {
      if (p?.threadId && threadId && p.threadId !== threadId) return;
      switch (method) {
        case "turn/started":
          if (p.turn?.id) gotTurnId(p.turn.id);
          sink.status("running");
          return;
        case "turn/completed": {
          // Conclusão de um turno que não é o atual (ex.: um que estourou o tempo de início).
          if (p.turn?.id && activeTurn && activeTurn !== "pending" && p.turn.id !== activeTurn) return;
          activeTurn = undefined;
          abortApprovals();
          const t = p.turn ?? {};
          if (t.status === "failed" && t.error?.message) sink.event({ kind: "error", text: String(t.error.message) });
          sink.event({
            kind: "result",
            isError: t.status === "failed",
            text: t.status === "interrupted" ? "Turno interrompido" : t.status === "failed" ? "Turno falhou" : "Turno concluído",
            durationMs: t.durationMs ?? undefined,
          });
          interruptRequested = false;
          pump();
          return;
        }
        case "item/started": {
          const it = p.item;
          if (it?.type === "fileChange") fileChanges.set(it.id, it);
          const tool = describeCodexTool(it);
          if (tool && !announced.has(it.id)) {
            announced.add(it.id);
            sink.event({ kind: "tool_use", toolUseId: it.id, ...tool });
          }
          return;
        }
        case "item/fileChange/patchUpdated":
          if (p.itemId && fileChanges.has(p.itemId) && p.changes)
            fileChanges.set(p.itemId, { ...fileChanges.get(p.itemId), changes: p.changes });
          return;
        case "item/completed": {
          const it = p.item;
          if (!it || it.type === "userMessage") return; // o hub já mostrou a mensagem
          fileChanges.delete(it.id);
          const evs = normalizeCodexItem(it, { includeToolUse: !announced.has(it.id) });
          announced.delete(it.id);
          for (const ev of evs) sink.event(ev);
          return;
        }
        case "serverRequest/resolved":
          // Respondido por outro cliente ou cancelado pelo Codex: tira o pedido do app.
          approvals.get(p.requestId)?.abort();
          return;
        case "error":
          if (p.willRetry) {
            if (retryNoticeTurn !== p.turnId) sink.event({ kind: "system", text: "Erro temporário da API, tentando de novo…" });
            retryNoticeTurn = p.turnId;
          } else if (p.error?.message) sink.event({ kind: "error", text: String(p.error.message) });
          return;
        case "model/rerouted":
          if (p.toModel) sink.model(p.toModel);
          return;
        case "thread/compacted":
          sink.event({ kind: "system", text: "Contexto compactado" });
          return;
      }
    }

    return {
      send: (text) => {
        // Antes de a sessão abrir, ou com um turno rodando, a mensagem espera na fila.
        sink.status("running");
        queue.push(text);
        pump();
      },
      interrupt: async () => {
        queue.length = 0;
        abortApprovals();
        await ready.catch(() => undefined);
        if (activeTurn === "pending")
          interruptRequested = true; // sai assim que o ID chegar
        else if (proc && threadId && activeTurn) {
          const turnId = activeTurn;
          // Falha só conta se o turno ainda estiver rodando (senão ele já terminou sozinho).
          await proc.request("turn/interrupt", { threadId, turnId }, 15_000).catch((e) => {
            if (activeTurn === turnId) throw e;
          });
        }
      },
      setPermissionMode: async (m) => {
        mode = m;
        policyDirty = true;
      },
      setModel: async (m) => {
        model = m;
        sink.model(m);
      },
      close: () => {
        closed = true;
        abortApprovals();
        proc?.close();
        sink.status("closed");
      },
    };
  }

  dispose() {
    return this.readers.closeAll();
  }
}

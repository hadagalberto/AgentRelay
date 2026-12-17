import {
  getSessionMessages,
  listSessions,
  query,
  type PermissionResult,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { randomBytes } from "node:crypto";
import { constants as fsConstants, closeSync, readFileSync, copyFileSync, existsSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { JsonlTail } from "./tail.js";
import type {
  AccountConfig,
  AgentProvider,
  ChatEvent,
  HistoryItem,
  LiveRun,
  PermissionMode,
  Question,
  SessionSink,
  StartParams,
  TranscriptFollow,
} from "../types.js";

/** Sessão cujo arquivo mudou neste intervalo é mostrada como "ao vivo". */
export const ACTIVE_WINDOW_MS = 2 * 60_000;

/**
 * Acha o .jsonl da sessão em <perfil>/projects/<pasta codificada>/<id>.jsonl.
 * O id vem do app, então só aceitamos o formato de um UUID (sem barras nem "..").
 */
export function findTranscriptFile(profileDir: string, nativeId: string): string | undefined {
  if (!/^[0-9a-zA-Z-]{8,64}$/.test(nativeId)) throw new Error("ID de sessão inválido");
  const root = join(profileDir, "projects");
  let dirs: string[];
  try {
    dirs = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch {
    return undefined;
  }
  for (const d of dirs) {
    const f = join(root, d, `${nativeId}.jsonl`);
    if (existsSync(f)) return f;
  }
  return undefined;
}

/** Bytes lidos do começo da transcrição para achar a origem (a 1ª mensagem já traz o campo). */
const SOURCE_PROBE_BYTES = 64 * 1024;

/** Origem da sessão (`entrypoint` gravado pelo CLI): "cli", "claude-desktop", "sdk-ts"... */
export function readTranscriptSource(file: string): string | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(SOURCE_PROBE_BYTES);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return /"entrypoint"\s*:\s*"([^"\\]{1,64})"/.exec(buf.toString("utf8", 0, n))?.[1];
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Copia a transcrição de outra pasta de perfil para a da conta, para que ela possa retomar
 * uma sessão que outra conta gravou (ex.: sessão do Desktop em ~/.claude retomada por uma
 * conta com pasta própria). Não sobrescreve uma cópia que já exista.
 */
export function importTranscript(fromDir: string, toDir: string, nativeId: string, canonical = false): boolean {
  const src = findTranscriptFile(fromDir, nativeId);
  if (!src) return false;
  const dest = join(toDir, "projects", basename(dirname(src)), `${nativeId}.jsonl`);
  const had = existsSync(dest);
  // Sem `canonical`: mantém uma cópia já existente e em dia. Com `canonical`, o chamador já
  // escolheu `fromDir` como a cópia atual (newestCopyDir) e o destino passa a refletir ela.
  if (had && !canonical && Math.floor(statSync(dest).mtimeMs) >= Math.floor(statSync(src).mtimeMs)) return true;
  if (had && readFileSync(dest).equals(readFileSync(src))) return true;
  mkdirSync(dirname(dest), { recursive: true });
  // A cópia que vai ser substituída pode ter mensagens próprias: guarda um backup ao lado
  // (o SDK só lê <id>.jsonl, então o .bak não aparece como sessão).
  // Duas substituições no mesmo milissegundo geram o mesmo nome: acrescenta um sufixo em vez de falhar.
  if (had) {
    const stamp = Date.now();
    for (let n = 0; ; n++) {
      try {
        copyFileSync(dest, `${dest}.${stamp}${n ? `-${n}` : ""}.bak`, fsConstants.COPYFILE_EXCL);
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST" || n >= 100) throw err;
      }
    }
  }
  // Copia para um temporário e renomeia: uma interrupção nunca deixa um .jsonl parcial no destino.
  const tmp = `${dest}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  let created = false;
  try {
    copyFileSync(src, tmp, fsConstants.COPYFILE_EXCL);
    created = true;
    renameSync(tmp, dest);
  } catch (e) {
    // Só remove o temporário que esta chamada criou.
    if (created) rmSync(tmp, { force: true });
    throw e;
  }
  return true;
}

/**
 * Copia a transcrição `nativeId` de `fromDir` para `toDir` com outro ID (`newId`), trocando o
 * `sessionId` de cada linha. Serve para continuar numa cópia a versão mais recente da sessão
 * quando a pasta da conta já tem uma versão (talvez aberta no PC), sem sobrescrever essa versão.
 */
export function importTranscriptAs(fromDir: string, toDir: string, nativeId: string, newId: string): void {
  if (!/^[0-9a-zA-Z-]{8,64}$/.test(newId)) throw new Error("ID de sessão inválido");
  const src = findTranscriptFile(fromDir, nativeId);
  if (!src) throw new Error("Não achei o arquivo desta sessão no PC");
  const dest = join(toDir, "projects", basename(dirname(src)), `${newId}.jsonl`);
  const out = readFileSync(src, "utf8")
    .split("\n")
    .map((line) => {
      if (!line.trim()) return line;
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === "object" && obj.sessionId === nativeId) return JSON.stringify({ ...obj, sessionId: newId });
      } catch {
        /* linha parcial ou estranha: vai como está */
      }
      return line;
    })
    .join("\n");
  mkdirSync(dirname(dest), { recursive: true });
  // "wx": um ID novo nunca deveria existir; se existir, não sobrescreve. Temporário + rename como em importTranscript.
  const tmp = `${dest}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  // Só remove o temporário se esta chamada o criou ("wx" falha antes de criar se já existir).
  // 0600: a conversa não fica legível por outros usuários do PC (copyFileSync preservaria o modo da origem).
  const fd = openSync(tmp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, out);
    } finally {
      closeSync(fd);
    }
    if (existsSync(dest)) throw new Error("Já existe uma sessão com esse ID");
    renameSync(tmp, dest);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** Converte linhas cruas do .jsonl em eventos, ignorando subagentes e metadados. */
export function normalizeTranscriptLines(lines: unknown[]): Omit<ChatEvent, "id" | "ts">[] {
  const out: Omit<ChatEvent, "id" | "ts">[] = [];
  for (const raw of lines) {
    const m = raw as any;
    if (!m || (m.type !== "user" && m.type !== "assistant")) continue;
    if (m.isSidechain || m.parent_tool_use_id) continue;
    // Metadados ficam de fora, menos as mensagens do celular (o canal pode gravá-las assim).
    if (m.isMeta && (m.type !== "user" || unwrapAppMessage(textOf(m.message?.content)) === undefined)) continue;
    const at = typeof m.timestamp === "string" ? Date.parse(m.timestamp) : NaN;
    for (const ev of normalizeMessage(m)) out.push(Number.isFinite(at) ? { ...ev, at } : ev);
  }
  return out;
}

/** Variáveis que fariam o CLI usar API key em vez do login da assinatura. */
const AUTH_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
/** Variáveis de uma sessão do Claude Code que não devem vazar para as filhas. */
const NESTED_ENV = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"];

export function claudeEnv(account: AccountConfig): Record<string, string> {
  const strip = account.useApiKey ? NESTED_ENV : [...NESTED_ENV, ...AUTH_ENV];
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !strip.includes(k)) env[k] = v;
  if (account.profileDir) env.CLAUDE_CONFIG_DIR = account.profileDir;
  else delete env.CLAUDE_CONFIG_DIR;
  return env;
}

export function claudeProfileDir(account: AccountConfig): string {
  return account.profileDir ?? join(homedir(), ".claude");
}

// listSessions/getSessionMessages leem CLAUDE_CONFIG_DIR do process.env.
// Serializamos as leituras para trocar a variável com segurança.
let envLock: Promise<unknown> = Promise.resolve();
function withAccountEnv<T>(account: AccountConfig, fn: () => Promise<T>): Promise<T> {
  const run = envLock.then(async () => {
    const prev = process.env.CLAUDE_CONFIG_DIR;
    if (account.profileDir) process.env.CLAUDE_CONFIG_DIR = account.profileDir;
    else delete process.env.CLAUDE_CONFIG_DIR;
    try {
      return await fn();
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = prev;
    }
  });
  envLock = run.catch(() => undefined);
  return run;
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function stringifyInput(input: unknown, max = 8000) {
  try {
    return truncate(JSON.stringify(input, null, 2), max);
  } catch {
    return String(input);
  }
}

/** Resumo legível de uma chamada de ferramenta para listas e notificações. */
export function summarizeTool(name: string, input: Record<string, unknown>): string {
  const s = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : undefined);
  switch (name) {
    case "Bash":
      return `$ ${truncate(s("command") ?? "", 200)}`;
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return `${name} ${s("file_path") ?? s("notebook_path") ?? ""}`;
    case "Glob":
    case "Grep":
      return `${name} ${s("pattern") ?? ""}`;
    case "WebFetch":
      return `WebFetch ${s("url") ?? ""}`;
    case "WebSearch":
      return `WebSearch ${s("query") ?? ""}`;
    case "Task":
    case "Agent":
      return `${name}: ${s("description") ?? ""}`;
    case "AskUserQuestion": {
      const qs = (input.questions as { question: string }[] | undefined) ?? [];
      return qs.map((q) => q.question).join(" / ");
    }
    case "ExitPlanMode":
      return "Plano pronto para aprovação";
    default:
      return name;
  }
}

function contentToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((b: any) => (b?.type === "text" ? b.text : b?.type === "image" ? "[imagem]" : ""))
      .filter(Boolean)
      .join("\n");
  return "";
}

type EventOut = Omit<ChatEvent, "id" | "ts">;

/**
 * Texto que o próprio Claude Code grava como mensagem do usuário: comandos (`<command-name>`),
 * saída de `!bash` (`<bash-stdout>`), avisos (`<local-command-caveat>`, `<system-reminder>`)...
 * Sempre abre com uma tag e termina fechando uma. Um prompt digitado que só começa com "<"
 * (ex.: "<div> não centraliza") é do usuário e continua aparecendo.
 */
export function isInternalMarkup(text: string): boolean {
  const t = text.trim();
  return /^<[A-Za-z][\w-]*>/.test(t) && /<\/[A-Za-z][\w-]*>$/.test(t);
}

/**
 * Mensagem que o celular mandou pelo canal do AgentRelay (`agentrelay claude`). O Claude Code
 * a grava como `<channel source="agentrelay" ...>texto</channel>`: devolve só o texto.
 */
export function unwrapAppMessage(text: string): string | undefined {
  const m = /^\s*<channel\s+source="agentrelay"[^>]*>([\s\S]*)<\/channel>\s*$/.exec(text);
  return m ? m[1].trim() : undefined;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b: any) => (b?.type === "text" ? String(b.text ?? "") : "")).join("");
  return "";
}

/** Converte uma mensagem do SDK/transcrição em eventos de chat. */
export function normalizeMessage(msg: any): EventOut[] {
  const out: EventOut[] = [];
  if (msg.type === "assistant") {
    for (const b of msg.message?.content ?? []) {
      if (b.type === "text" && b.text?.trim()) out.push({ kind: "assistant", text: b.text });
      else if (b.type === "thinking" && b.thinking?.trim()) out.push({ kind: "thinking", text: b.thinking });
      else if (b.type === "tool_use")
        out.push({
          kind: "tool_use",
          toolName: b.name,
          toolUseId: b.id,
          text: summarizeTool(b.name, b.input ?? {}),
          input: stringifyInput(b.input),
        });
    }
  } else if (msg.type === "user") {
    const content = msg.message?.content;
    const fromApp = unwrapAppMessage(textOf(content));
    if (fromApp !== undefined) {
      if (fromApp) out.push({ kind: "user", text: fromApp });
    } else if (typeof content === "string") {
      if (!msg.isSynthetic && !isInternalMarkup(content)) out.push({ kind: "user", text: content });
    } else if (Array.isArray(content)) {
      for (const b of content) {
        if (b.type === "tool_result")
          out.push({
            kind: "tool_result",
            toolUseId: b.tool_use_id,
            isError: !!b.is_error,
            text: truncate(contentToText(b.content), 4000),
          });
        else if (b.type === "text" && !msg.isSynthetic && !isInternalMarkup(String(b.text)))
          out.push({ kind: "user", text: b.text });
      }
    }
  } else if (msg.type === "result") {
    out.push({
      kind: "result",
      isError: !!msg.is_error,
      text: msg.subtype === "success" ? "Turno concluído" : `Turno terminou: ${msg.subtype}`,
      costUsd: msg.total_cost_usd,
      durationMs: msg.duration_ms,
    });
  }
  return out;
}

/** Fila assíncrona que alimenta o modo "streaming input" do SDK. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private waiters: ((r: IteratorResult<SDKUserMessage>) => void)[] = [];
  private done = false;

  push(text: string) {
    const msg: SDKUserMessage = {
      type: "user",
      message: { role: "user", content: text },
      parent_tool_use_id: null,
    } as SDKUserMessage;
    const w = this.waiters.shift();
    if (w) w({ value: msg, done: false });
    else this.items.push(msg);
  }

  end() {
    this.done = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined as any, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.done) return Promise.resolve({ value: undefined as any, done: true });
        return new Promise((r) => this.waiters.push(r));
      },
    };
  }
}

function sourceOf(dir: string, nativeId: string) {
  try {
    const f = findTranscriptFile(dir, nativeId);
    return f ? readTranscriptSource(f) : undefined;
  } catch {
    return undefined;
  }
}

export class ClaudeProvider implements AgentProvider {
  readonly kind = "claude";

  async listHistory(account: AccountConfig, limit: number): Promise<HistoryItem[]> {
    const sessions = await withAccountEnv(account, () => listSessions({ limit }));
    const dir = claudeProfileDir(account);
    return sessions
      .map((s) => ({
        nativeId: s.sessionId,
        accountId: account.id,
        title: s.customTitle || s.summary || s.firstPrompt || s.sessionId,
        cwd: s.cwd,
        gitBranch: s.gitBranch,
        updatedAt: s.lastModified,
        active: Date.now() - s.lastModified < ACTIVE_WINDOW_MS,
        source: sourceOf(dir, s.sessionId),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async loadTranscript(account: AccountConfig, nativeId: string): Promise<ChatEvent[]> {
    const msgs = await withAccountEnv(account, () => getSessionMessages(nativeId));
    const out: ChatEvent[] = [];
    let i = 0;
    for (const m of msgs) {
      if (m.parent_tool_use_id) continue; // ignora detalhes de subagentes
      for (const ev of normalizeMessage(m)) out.push({ ...ev, id: `h${i++}`, ts: 0 });
    }
    return out;
  }

  async followTranscript(
    account: AccountConfig,
    nativeId: string,
    onEvents: (events: Omit<ChatEvent, "id" | "ts">[], reset: boolean) => void,
  ): Promise<TranscriptFollow> {
    const file = findTranscriptFile(claudeProfileDir(account), nativeId);
    if (!file) throw new Error("Não achei o arquivo desta sessão no PC");
    const tail = new JsonlTail(file, ({ lines, reset }) => {
      const evs = normalizeTranscriptLines(lines);
      if (evs.length || reset) onEvents(evs, reset);
    });
    const initial = normalizeTranscriptLines(tail.readExisting());
    // O timer consulta o arquivo de novo em seguida: o que for anexado entre a
    // leitura acima e o início do timer chega na primeira consulta.
    tail.start();
    return { initial, stop: () => tail.stop() };
  }

  start(account: AccountConfig, params: StartParams, sink: SessionSink): LiveRun {
    const input = new InputQueue();
    if (params.prompt) input.push(params.prompt);
    const abort = new AbortController();

    const q: Query = query({
      prompt: input,
      options: {
        cwd: params.cwd,
        env: claudeEnv(account),
        resume: params.resumeNativeId,
        forkSession: params.resumeNativeId && params.fork ? true : undefined,
        model: params.model ?? account.defaultModel,
        permissionMode: params.permissionMode,
        abortController: abort,
        // Carrega CLAUDE.md, settings e MCPs do usuário/projeto, como no terminal.
        settingSources: ["user", "project", "local"],
        systemPrompt: { type: "preset", preset: "claude_code" },
        canUseTool: async (toolName, toolInput, opts): Promise<PermissionResult> => {
          let questions: Question[] | undefined;
          if (toolName === "AskUserQuestion" && Array.isArray(toolInput.questions)) {
            questions = (toolInput.questions as any[]).map((q) => ({
              question: q.question,
              header: q.header,
              multiSelect: !!q.multiSelect,
              options: (q.options ?? []).map((o: any) => ({ label: o.label, description: o.description })),
            }));
          }
          const decision = await sink.requestPermission(
            {
              toolName,
              summary: summarizeTool(toolName, toolInput),
              input: stringifyInput(toolInput, 20000),
              questions,
              canAlwaysAllow: !!opts.suggestions?.length,
            },
            opts.signal,
          );
          if (!decision.allow) return { behavior: "deny", message: decision.message || "O usuário negou pelo app AgentRelay." };
          const updatedInput = decision.answers ? { ...toolInput, answers: decision.answers } : undefined;
          return {
            behavior: "allow",
            updatedInput,
            updatedPermissions: decision.always ? opts.suggestions : undefined,
          };
        },
      },
    });

    (async () => {
      sink.status("starting");
      try {
        for await (const msg of q as AsyncIterable<SDKMessage>) {
          const m = msg as any;
          if (m.session_id) sink.nativeId(m.session_id);
          if (m.type === "system" && m.subtype === "init") {
            if (m.model) sink.model(m.model);
            sink.status(params.prompt ? "running" : "idle");
            continue;
          }
          if (m.type === "system" && m.subtype === "api_retry") {
            sink.event({ kind: "system", text: "Erro temporário da API, tentando de novo…" });
            continue;
          }
          if (m.parent_tool_use_id) continue; // mensagens internas de subagentes
          if (m.type === "user" || m.type === "assistant") {
            if (m.type === "assistant") sink.status("running");
            if (m.type === "user" && !m.isReplay) {
              // O eco da mensagem do usuário já foi emitido pelo hub; mostramos só tool_results.
              for (const ev of normalizeMessage(m)) if (ev.kind !== "user") sink.event(ev);
              continue;
            }
          }
          if (m.type === "result") {
            if (typeof m.total_cost_usd === "number") sink.cost(m.total_cost_usd);
            if (m.is_error && m.errors?.length) sink.event({ kind: "error", text: m.errors.join("\n") });
            sink.status("idle");
          }
          for (const ev of normalizeMessage(m)) sink.event(ev);
        }
        sink.status("closed");
      } catch (err: any) {
        if (abort.signal.aborted) sink.status("closed");
        else {
          sink.event({ kind: "error", text: String(err?.message ?? err) });
          sink.status("error");
        }
      }
    })();

    return {
      send: (text) => {
        input.push(text);
        sink.status("running");
      },
      interrupt: async () => {
        await q.interrupt();
      },
      setPermissionMode: async (mode: PermissionMode) => {
        await q.setPermissionMode(mode);
      },
      setModel: async (model: string) => {
        await q.setModel(model);
      },
      close: () => {
        input.end();
        abort.abort();
      },
    };
  }
}

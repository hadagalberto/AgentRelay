// JSON-RPC 2.0 sobre stdin/stdout de um processo filho, uma mensagem JSON por linha.
// É o transporte do `codex app-server` e dos agentes ACP (`opencode acp`, `agy acp`).
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

const isWin = process.platform === "win32";

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

type RequestHandler = (method: string, params: any, id: number | string) => Promise<unknown>;
type NotificationHandler = (method: string, params: any) => void;

export interface RpcOptions {
  env?: Record<string, string>;
  cwd?: string;
  /** Inclui `"jsonrpc": "2.0"` nas mensagens (o ACP exige; o Codex dispensa). */
  jsonrpcField?: boolean;
  /** Nome para mensagens de erro, ex.: "codex". */
  name?: string;
}

/**
 * No Windows os CLIs instalados pelo npm são `.cmd`, que só rodam via shell. Os argumentos
 * que passamos são fixos (nunca vêm do app), então o shell não abre brecha; o comando pode
 * ter espaços (ex.: caminho completo configurado na conta) e vai entre aspas, como os argumentos.
 */
export function shellQuote(a: string) {
  return isWin && /\s/.test(a) && !a.startsWith('"') ? `"${a}"` : a;
}

/**
 * No Windows, o cmd.exe procura um nome simples primeiro na pasta atual (a pasta do projeto).
 * Para um `claude.cmd` dentro do projeto não rodar no lugar do CLI da conta, resolvemos o
 * nome pelo PATH antes (e falhamos com ENOENT se ele não estiver lá). Fora do Windows o spawn
 * já não olha a pasta atual.
 */
export function resolveCommand(command: string, env: Record<string, string | undefined> = process.env): string {
  if (!isWin || isAbsolute(command) || /[\\/]/.test(command)) return command;
  const path = env.PATH ?? env.Path ?? "";
  const exts = /\.[a-z0-9]+$/i.test(command) ? [""] : (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  for (const dir of path.split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue; // entradas relativas do PATH também apontariam para a pasta atual
    for (const ext of exts) {
      const full = join(dir, command + ext);
      try {
        if (existsSync(full) && statSync(full).isFile()) return full;
      } catch {
        /* sem acesso: tenta a próxima */
      }
    }
  }
  // Não achou: não devolve o nome simples, senão o cmd.exe ainda o procuraria na pasta atual.
  const err: NodeJS.ErrnoException = new Error(`${command}: comando não encontrado no PATH`);
  err.code = "ENOENT";
  throw err;
}

/** Chaves de API que fariam um CLI cobrar pela API em vez de usar o login da conta. */
export const API_KEY_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
];
/** Variáveis de uma sessão do Claude Code (ou do perfil dele) que não devem vazar para outros CLIs. */
const FOREIGN_ENV = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CONFIG_DIR"];

/**
 * Ambiente para Codex/opencode/Antigravity: o do bridge sem as variáveis do Claude Code e, a
 * menos que a conta peça `useApiKey`, sem chaves de API (o CLI usa o próprio login).
 */
export function cliEnv(account: { useApiKey?: boolean }): Record<string, string> {
  const strip = account.useApiKey ? FOREIGN_ENV : [...FOREIGN_ENV, ...API_KEY_ENV];
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !strip.includes(k)) env[k] = v;
  return env;
}

export function spawnCli(command: string, args: string[], opts: { env?: Record<string, string>; cwd?: string }) {
  return spawn(shellQuote(resolveCommand(command, opts.env)), args.map(shellQuote), {
    env: opts.env,
    cwd: opts.cwd,
    stdio: ["pipe", "pipe", "pipe"],
    shell: isWin,
    windowsHide: true,
  }) as ChildProcessWithoutNullStreams;
}

export class JsonRpcProcess {
  private proc: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number | string, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private buf = "";
  private stderrTail = "";
  private requestHandler?: RequestHandler;
  private notificationHandlers = new Set<NotificationHandler>();
  private exitHandlers = new Set<(err?: Error) => void>();
  private closedByUs = false;
  private finish!: (err?: Error) => void;
  exitError?: Error;
  readonly exited: Promise<void>;

  constructor(
    command: string,
    args: string[],
    private opts: RpcOptions = {},
  ) {
    const name = opts.name ?? command;
    this.proc = spawnCli(command, args, opts);
    this.proc.stdout.setEncoding("utf8");
    this.proc.stdout.on("data", (d: string) => this.onData(d));
    this.proc.stderr.setEncoding("utf8");
    this.proc.stderr.on("data", (d: string) => {
      this.stderrTail = (this.stderrTail + d).slice(-4000);
    });
    this.exited = new Promise((resolve) => {
      const done = (err?: Error) => {
        if (this.exitError) return; // "error" e "exit" podem chegar os dois
        this.exitError =
          err ?? new Error(this.closedByUs ? `${name} encerrado` : `${name} terminou inesperadamente${this.stderrHint()}`);
        for (const p of this.pending.values()) p.reject(this.exitError);
        this.pending.clear();
        for (const h of this.exitHandlers) h(this.closedByUs ? undefined : this.exitError);
        resolve();
      };
      this.finish = done;
      this.proc.on("error", (e: NodeJS.ErrnoException) =>
        done(
          new Error(
            e.code === "ENOENT"
              ? `Não encontrei o comando "${command}". Instale o ${name} ou ajuste o caminho na conta (campo "command").`
              : `Falha ao iniciar ${name}: ${e.message}`,
          ),
        ),
      );
      this.proc.on("exit", (code) => {
        // Com shell no Windows, comando inexistente vira código 1 com a mensagem no stderr.
        if (code !== 0 && !this.closedByUs && /not recognized|não é reconhecido|not found/i.test(this.stderrTail))
          return done(new Error(`Não encontrei o comando "${command}". Instale o ${name} ou ajuste o caminho na conta.`));
        done();
      });
    });
    // Canal de escrita quebrado (EPIPE...): sem ele nenhuma resposta chega, então o transporte
    // morre aqui, as requisições pendentes falham e o processo é encerrado.
    this.proc.stdin.on("error", (e: Error) => {
      if (this.exitError) return;
      this.finish(new Error(`${name}: falha ao escrever no processo (${e.message})`));
      this.proc.kill();
    });
  }

  /** Últimas linhas do stderr, para explicar uma saída inesperada. */
  stderrHint() {
    const t = this.stderrTail
      .replace(/\x1b\[[0-9;]*m/g, "")
      .trim()
      .split("\n")
      .slice(-3)
      .join("\n");
    return t ? `: ${t}` : "";
  }

  onRequest(h: RequestHandler) {
    this.requestHandler = h;
  }

  onNotification(h: NotificationHandler) {
    this.notificationHandlers.add(h);
    return () => this.notificationHandlers.delete(h);
  }

  /** Chamado quando o processo sai sem `close()`; `err` explica o motivo. */
  onExit(h: (err?: Error) => void) {
    this.exitHandlers.add(h);
  }

  get alive() {
    return !this.exitError;
  }

  request<T = any>(method: string, params?: unknown, timeoutMs = 0): Promise<T> {
    if (this.exitError) return Promise.reject(this.exitError);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined;
      this.pending.set(id, {
        resolve: (v) => {
          if (timer) clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          if (timer) clearTimeout(timer);
          reject(e);
        },
      });
      if (timeoutMs > 0)
        timer = setTimeout(() => {
          if (this.pending.delete(id)) reject(new Error(`${this.opts.name ?? "agente"}: ${method} não respondeu a tempo`));
        }, timeoutMs);
      this.write({ id, method, params });
    });
  }

  notify(method: string, params?: unknown) {
    if (!this.exitError) this.write({ method, params });
  }

  close() {
    if (this.exitError) return;
    this.closedByUs = true;
    try {
      this.proc.stdin.end();
    } catch {
      /* já fechado */
    }
    this.proc.kill();
  }

  private write(msg: Record<string, unknown>) {
    const full = this.opts.jsonrpcField ? { jsonrpc: "2.0", ...msg } : msg;
    this.proc.stdin.write(JSON.stringify(full) + "\n");
  }

  private onData(d: string) {
    this.buf += d;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let msg: any;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // log solto no stdout: ignora
      }
      this.dispatch(msg);
    }
  }

  private dispatch(msg: any) {
    // `null`, números ou listas numa linha não são mensagens JSON-RPC.
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      const reply = (body: Record<string, unknown>) => this.write({ id: msg.id, ...body });
      const h = this.requestHandler;
      if (!h) return reply({ error: { code: -32601, message: `Método não suportado: ${msg.method}` } });
      h(msg.method, msg.params, msg.id).then(
        (result) => reply({ result: result ?? null }),
        (err: any) =>
          reply({
            error: { code: err instanceof RpcError && err.code ? err.code : -32603, message: String(err?.message ?? err) },
          }),
      );
      return;
    }
    if (msg.method) {
      for (const h of this.notificationHandlers) {
        try {
          h(msg.method, msg.params);
        } catch {
          /* um handler com erro não derruba os outros */
        }
      }
      return;
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    if (msg.error) p.reject(new RpcError(String(msg.error.message ?? "erro"), msg.error.code, msg.error.data));
    else p.resolve(msg.result);
  }
}

/**
 * Um processo por perfil, reaproveitado para leituras (histórico, transcrições) e encerrado
 * depois de um tempo sem uso. Sessões vivas têm processo próprio.
 */
export class RpcPool {
  private entries = new Map<string, { proc: Promise<JsonRpcProcess>; timer?: NodeJS.Timeout; busy: number }>();

  constructor(private idleMs = 60_000) {}

  async use<T>(key: string, create: () => Promise<JsonRpcProcess>, fn: (p: JsonRpcProcess) => Promise<T>): Promise<T> {
    let e = this.entries.get(key);
    // Relê o mapa depois de cada espera: outra chamada pode ter trocado o leitor morto.
    while (e) {
      const cur = e;
      const alive = await cur.proc.then((p) => p.alive).catch(() => false);
      if (alive) break;
      if (this.entries.get(key) === cur) this.entries.delete(key);
      e = this.entries.get(key);
    }
    if (!e) {
      const created = { proc: create(), busy: 0 } as { proc: Promise<JsonRpcProcess>; timer?: NodeJS.Timeout; busy: number };
      created.proc.catch(() => {
        if (this.entries.get(key) === created) this.entries.delete(key);
      });
      this.entries.set(key, created);
      e = created;
    }
    const cur = e;
    if (cur.timer) clearTimeout(cur.timer);
    cur.busy++;
    try {
      return await fn(await cur.proc);
    } finally {
      cur.busy--;
      if (cur.busy === 0 && this.entries.get(key) === cur) {
        cur.timer = setTimeout(() => {
          if (cur.busy || this.entries.get(key) !== cur) return;
          this.entries.delete(key);
          cur.proc.then((p) => p.close()).catch(() => undefined);
        }, this.idleMs);
        cur.timer.unref?.();
      }
    }
  }

  closeAll(): Promise<void> {
    const closing: Promise<unknown>[] = [];
    for (const e of this.entries.values()) {
      if (e.timer) clearTimeout(e.timer);
      closing.push(e.proc.then((p) => p.close()).catch(() => undefined));
    }
    this.entries.clear();
    return Promise.all(closing).then(() => undefined);
  }
}

export function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

export function stringifyInput(input: unknown, max = 8000) {
  if (typeof input === "string") return truncate(input, max);
  try {
    return truncate(JSON.stringify(input, null, 2), max);
  } catch {
    return String(input);
  }
}

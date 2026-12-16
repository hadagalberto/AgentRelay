// Modo demonstração: um bridge simulado dentro do app, para conhecer o AgentRelay sem
// instalar nada no PC (e para a revisão da Google Play). Fala o mesmo protocolo do bridge
// real por um "WebSocket" falso, então todas as telas funcionam sem caminho especial.
import type { ChatEvent, DirListing, HistoryItem, PermissionMode, PermissionRequest, SessionInfo } from "./protocol";

export const DEMO_TOKEN = "agentrelay-demo";
export const DEMO_URL = "demo://agentrelay";
export const DEMO_HOST = { name: "PC de demonstração", token: DEMO_TOKEN, urls: [DEMO_URL] };

export const isDemoUrl = (url: string) => url.startsWith("demo://");

const ROOT = "C:\\Users\\voce\\source";
const PROJECTS = [
  { name: "loja-api", path: `${ROOT}\\loja-api` },
  { name: "site-institucional", path: `${ROOT}\\site-institucional` },
  { name: "app-financas", path: `${ROOT}\\app-financas` },
];
const ACCOUNTS = [
  { id: "trabalho", name: "Trabalho", provider: "claude", color: "#D97757", available: true },
  { id: "pessoal", name: "Pessoal", provider: "claude", color: "#6A9BCC", available: true },
];
const DEMO_NOTE =
  "Isto é uma demonstração: no uso real, o agente rodando no seu PC responde aqui, com as suas contas e os seus projetos.";

type Listener = ((ev: any) => void) | null;

interface DemoSession {
  info: SessionInfo;
  events: ChatEvent[];
  timers: ReturnType<typeof setTimeout>[];
}

/** Estado do bridge simulado. Um por aparelho; reinicia quando o app fecha. */
class DemoBridge {
  private seq = 0;
  private sessions = new Map<string, DemoSession>();
  private sockets = new Set<DemoSocket>();
  private subs = new Map<DemoSocket, Set<string>>();

  constructor() {
    this.seed();
  }

  /** Sessões "ao vivo" acompanhadas por socket: de tempos em tempos chega um passo novo. */
  private follows = new Map<DemoSocket, Map<string, ReturnType<typeof setInterval>>>();

  private startFollow(sock: DemoSocket, accountId: string, nativeId: string) {
    const key = `${accountId}\n${nativeId}`;
    this.stopFollow(sock, key);
    let n = 0;
    const steps = [
      "Rodando os testes de novo para confirmar…",
      "Tudo certo por aqui. Ainda trabalhando no terminal do PC.",
      "Ajustei mais um detalhe e sigo acompanhando.",
    ];
    const timer = setInterval(() => {
      const event: ChatEvent = { id: `${nativeId}-live-${++n}`, ts: Date.now(), kind: "assistant", text: steps[(n - 1) % steps.length] };
      sock.push({ type: "follow_event", accountId, nativeId, events: [event] });
      if (n >= 6) this.stopFollow(sock, key);
    }, 6000);
    if (!this.follows.has(sock)) this.follows.set(sock, new Map());
    this.follows.get(sock)!.set(key, timer);
  }

  private stopFollow(sock: DemoSocket, key: string) {
    const timers = this.follows.get(sock);
    const t = timers?.get(key);
    if (t) clearInterval(t);
    timers?.delete(key);
  }

  attach(s: DemoSocket) {
    this.sockets.add(s);
    this.subs.set(s, new Set());
  }

  detach(s: DemoSocket) {
    for (const t of this.follows.get(s)?.values() ?? []) clearInterval(t);
    this.follows.delete(s);
    this.sockets.delete(s);
    this.subs.delete(s);
  }

  // -------------------------------------------------------------------------
  // Dados iniciais

  private seed() {
    const now = Date.now();
    const min = 60_000;

    const a = this.newSession("trabalho", PROJECTS[0].path, "Corrigir cálculo de frete", now - 12 * min);
    this.ev(a, { kind: "user", text: "O frete está saindo zerado para o CEP 01310-100. Corrija e rode os testes." }, now - 12 * min);
    this.ev(a, { kind: "thinking", text: "Vou procurar onde o frete é calculado e ver como o CEP é tratado." }, now - 12 * min);
    this.tool(a, "Grep", { pattern: "calcularFrete", path: "src" }, "src/frete/calculo.ts:14\nsrc/pedidos/checkout.ts:88", now - 11 * min);
    this.tool(a, "Read", { file_path: `${PROJECTS[0].path}\\src\\frete\\calculo.ts` }, "export function calcularFrete(cep: string) {\n  const faixa = TABELA[cep.slice(0, 5)];\n  return faixa?.valor ?? 0;\n}", now - 11 * min);
    this.ev(a, { kind: "assistant", text: "Achei: o CEP chega com hífen e a busca na tabela usa os 5 primeiros caracteres sem limpar a máscara. Vou normalizar antes da busca." }, now - 10 * min);
    this.tool(
      a,
      "Edit",
      {
        file_path: `${PROJECTS[0].path}\\src\\frete\\calculo.ts`,
        old_string: "  const faixa = TABELA[cep.slice(0, 5)];",
        new_string: "  const limpo = cep.replace(/\\D/g, \"\");\n  const faixa = TABELA[limpo.slice(0, 5)];",
      },
      "Arquivo atualizado.",
      now - 9 * min,
    );
    this.ev(a, { kind: "assistant", text: "Correção feita. Agora preciso rodar a suíte de testes." }, now - 2 * min);
    this.ask(a, "Bash", "npm test -- frete", { command: "npm test -- frete", description: "Roda os testes de frete" }, now - 2 * min);

    const b = this.newSession("pessoal", PROJECTS[2].path, "Gráfico de gastos por categoria", now - 30 * min);
    this.ev(b, { kind: "user", text: "Adicione na tela inicial um gráfico de pizza com os gastos do mês por categoria." }, now - 30 * min);
    this.tool(b, "Glob", { pattern: "src/screens/**/*.tsx" }, "src/screens/Inicio.tsx\nsrc/screens/Lancamentos.tsx", now - 29 * min);
    this.tool(b, "Read", { file_path: `${PROJECTS[2].path}\\src\\screens\\Inicio.tsx` }, "export function Inicio() { ... }", now - 28 * min);
    this.ev(b, { kind: "assistant", text: "Vou criar o componente `GraficoCategorias` e agrupar os lançamentos do mês." }, now - 1 * min);
    b.info.status = "running";
    b.info.lastText = "Criando o componente GraficoCategorias…";
    b.info.updatedAt = now - 20_000;
    // Termina sozinha daqui a pouco, para mostrar a notificação de "pronto".
    this.later(b, 9000, () => {
      this.tool(b, "Write", { file_path: `${PROJECTS[2].path}\\src\\components\\GraficoCategorias.tsx`, content: "export function GraficoCategorias({ dados }) {\n  return <Pizza dados={agrupar(dados)} />;\n}" }, "Arquivo criado.");
    });
    this.later(b, 14000, () => this.finishTurn(b, "Pronto: o gráfico aparece no topo da tela inicial, com os gastos do mês agrupados por categoria."));

    const c = this.newSession("trabalho", PROJECTS[1].path, "Revisar textos da página de preços", now - 3 * 60 * min);
    this.ev(c, { kind: "user", text: "Revise os textos da página de preços e deixe mais diretos." }, now - 3 * 60 * min);
    this.tool(c, "Read", { file_path: `${PROJECTS[1].path}\\pages\\precos.html` }, "<h1>Conheça nossos planos incríveis</h1>", now - 3 * 60 * min);
    this.tool(c, "Edit", { file_path: `${PROJECTS[1].path}\\pages\\precos.html`, old_string: "<h1>Conheça nossos planos incríveis</h1>", new_string: "<h1>Planos e preços</h1>" }, "Arquivo atualizado.", now - 3 * 60 * min + min);
    this.ev(c, { kind: "assistant", text: "Revisei o título e as descrições dos três planos, com frases mais curtas e o preço logo no início." }, now - 3 * 60 * min + 2 * min);
    this.ev(c, { kind: "result", text: "Concluído", costUsd: 0.21, durationMs: 94000 }, now - 3 * 60 * min + 2 * min);
    c.info.status = "idle";
    c.info.costUsd = 0.21;
    c.info.updatedAt = now - 3 * 60 * min + 2 * min;
  }

  private newSession(accountId: string, cwd: string, title: string, at = Date.now(), mode: PermissionMode = "default"): DemoSession {
    const id = `demo-${++this.seq}`;
    const s: DemoSession = {
      info: {
        id,
        accountId,
        provider: "claude",
        nativeId: `00000000-demo-4000-8000-${String(this.seq).padStart(12, "0")}`,
        title,
        cwd,
        model: "claude-opus",
        permissionMode: mode,
        status: "idle",
        createdAt: at,
        updatedAt: at,
        pendingPermissions: [],
        costUsd: 0,
      },
      events: [],
      timers: [],
    };
    this.sessions.set(id, s);
    return s;
  }

  // -------------------------------------------------------------------------
  // Eventos

  private evSeq = 0;

  private ev(s: DemoSession, e: Omit<ChatEvent, "id" | "ts"> & { id?: string; ts?: number }, ts = Date.now()) {
    // O cursor do subscribe é numérico: o id gerado sempre vence o de um evento copiado.
    const event: ChatEvent = { ...e, id: String(++this.evSeq), ts };
    s.events.push(event);
    if (e.kind === "assistant" && e.text) s.info.lastText = e.text;
    s.info.updatedAt = Math.max(s.info.updatedAt, ts);
    this.pushTo(s.info.id, { type: "event", sessionId: s.info.id, event });
    return event;
  }

  private tool(s: DemoSession, name: string, input: Record<string, unknown>, output: string, ts = Date.now()) {
    const toolUseId = `tool-${this.evSeq + 1}`;
    this.ev(s, { kind: "tool_use", toolName: name, toolUseId, input: JSON.stringify(input), text: name }, ts);
    this.ev(s, { kind: "tool_result", toolUseId, text: output }, ts);
    this.changed(s);
  }

  private ask(s: DemoSession, toolName: string, summary: string, input: Record<string, unknown>, ts = Date.now()) {
    const req: PermissionRequest = {
      requestId: `perm-${++this.evSeq}`,
      sessionId: s.info.id,
      toolName,
      summary,
      input: JSON.stringify(input, null, 2),
      canAlwaysAllow: true,
      createdAt: ts,
    };
    s.info.pendingPermissions = [...s.info.pendingPermissions, req];
    s.info.status = "waiting_input";
    s.info.updatedAt = Math.max(s.info.updatedAt, ts);
    this.changed(s);
    this.broadcast({ type: "permission", request: req, session: s.info });
  }

  private finishTurn(s: DemoSession, text: string) {
    this.ev(s, { kind: "assistant", text });
    const cost = 0.04 + Math.round(Math.random() * 8) / 100;
    s.info.costUsd = Math.round((s.info.costUsd + cost) * 100) / 100;
    this.ev(s, { kind: "result", text: "Concluído", costUsd: cost, durationMs: 6000 });
    this.setStatus(s, "idle");
    this.changed(s);
  }

  /** Estado da sessão: com pedido de permissão pendente ela continua esperando você. */
  private setStatus(s: DemoSession, status: "running" | "idle") {
    s.info.status = s.info.pendingPermissions.length ? "waiting_input" : status;
  }

  private later(s: DemoSession, ms: number, fn: () => void) {
    s.timers.push(
      setTimeout(() => {
        if (this.sessions.get(s.info.id) === s) fn();
      }, ms),
    );
  }

  private changed(s: DemoSession) {
    s.info = { ...s.info };
    this.broadcast({ type: "session", session: s.info });
  }

  private broadcast(m: unknown) {
    for (const sock of this.sockets) sock.push(m);
  }

  private pushTo(sessionId: string, m: unknown) {
    for (const sock of this.sockets) if (this.subs.get(sock)?.has(sessionId)) sock.push(m);
  }

  /** Simula um turno do agente respondendo a um pedido. */
  private runTurn(s: DemoSession, prompt: string) {
    this.setStatus(s, "running");
    s.info.lastText = "Pensando…";
    this.changed(s);
    const file = `${s.info.cwd}\\README.md`;
    this.later(s, 900, () => this.ev(s, { kind: "thinking", text: `Entendi o pedido: "${prompt.slice(0, 80)}". Primeiro vou olhar o projeto.` }));
    this.later(s, 2000, () => this.tool(s, "Glob", { pattern: "**/*.{ts,tsx,md}" }, "README.md\nsrc/index.ts\nsrc/config.ts"));
    this.later(s, 3200, () => this.tool(s, "Read", { file_path: file }, `# ${s.info.cwd.split("\\").pop()}\n\nProjeto de exemplo.`));
    this.later(s, 4600, () => {
      if (s.info.permissionMode === "plan") return this.finishTurn(s, `Plano:\n1. Ajustar \`src/index.ts\`.\n2. Atualizar o README.\n3. Rodar os testes.\n\n${DEMO_NOTE}`);
      if (s.info.permissionMode === "default")
        return this.ask(s, "Edit", "Editar README.md", {
          file_path: file,
          old_string: "Projeto de exemplo.",
          new_string: "Projeto de exemplo, atualizado pelo agente.",
        });
      this.applyEdit(s, file);
    });
  }

  private applyEdit(s: DemoSession, file: string) {
    this.setStatus(s, "running");
    this.tool(s, "Edit", { file_path: file, old_string: "Projeto de exemplo.", new_string: "Projeto de exemplo, atualizado pelo agente." }, "Arquivo atualizado.");
    this.later(s, 1500, () => this.finishTurn(s, `Feito: atualizei o README.\n\n${DEMO_NOTE}`));
  }

  // -------------------------------------------------------------------------
  // Pedidos do app (mesmos nomes do bridge real)

  handle(sock: DemoSocket, type: string, m: any): unknown {
    const get = (id: string) => {
      const s = this.sessions.get(id);
      if (!s) throw new Error("Sessão não encontrada");
      return s;
    };
    switch (type) {
      case "hello":
        return {
          server: { name: DEMO_HOST.name, version: "demo", platform: "win32", features: ["fork", "pc_link"] },
          accounts: ACCOUNTS,
          projects: PROJECTS,
          sessions: [...this.sessions.values()].map((s) => s.info),
        };
      case "sessions":
        return [...this.sessions.values()].map((s) => s.info);
      case "subscribe": {
        const s = get(m.sessionId);
        this.subs.get(sock)?.add(s.info.id);
        const after = Number(m.afterId) || 0;
        return { info: s.info, events: s.events.filter((e) => Number(e.id) > after) };
      }
      case "unsubscribe":
        this.subs.get(sock)?.delete(m.sessionId);
        return true;
      case "create":
      case "resume": {
        const acc = ACCOUNTS.find((a) => a.id === m.accountId) ?? ACCOUNTS[0];
        const title = String(m.title || m.prompt || "Nova sessão").slice(0, 60);
        const s = this.newSession(acc.id, String(m.cwd || PROJECTS[0].path), title, Date.now(), m.permissionMode || "default");
        if (type === "resume") {
          const past = HISTORY.find((h) => h.nativeId === m.nativeId);
          // Assumir: mesma conversa, some do Histórico enquanto estiver aberta no app.
          // Cópia (fork): ID novo, a original continua no Histórico.
          if (!m.fork) s.info.nativeId = String(m.nativeId);
          for (const e of transcriptFor(m.nativeId)) this.ev(s, e, e.ts);
          if (m.fork) this.ev(s, { kind: "system", text: "Cópia da sessão do PC: a original continua aberta lá, sem as mensagens daqui" });
          if (past && !m.fork) s.info.title = past.title;
        }
        this.subs.get(sock)?.add(s.info.id);
        this.changed(s);
        if (m.prompt) {
          this.ev(s, { kind: "user", text: String(m.prompt) });
          this.runTurn(s, String(m.prompt));
        }
        return s.info;
      }
      case "send": {
        const s = get(m.sessionId);
        const text = String(m.text ?? "");
        this.ev(s, { kind: "user", text });
        this.runTurn(s, text);
        return true;
      }
      case "permission": {
        const s = get(m.sessionId);
        const req = s.info.pendingPermissions.find((r) => r.requestId === m.requestId);
        if (!req) throw new Error("Pedido já respondido");
        s.info.pendingPermissions = s.info.pendingPermissions.filter((r) => r !== req);
        this.setStatus(s, "running");
        this.changed(s);
        if (!m.allow) {
          this.ev(s, { kind: "system", text: m.message ? `Recusado: ${m.message}` : "Recusado pelo usuário" });
          this.later(s, 800, () => this.finishTurn(s, "Tudo bem, não vou fazer essa alteração. Me diga como prefere seguir."));
          return true;
        }
        if (m.always && s.info.permissionMode === "default") s.info.permissionMode = "acceptEdits";
        if (req.toolName === "Bash") {
          this.later(s, 1200, () =>
            this.tool(s, "Bash", JSON.parse(req.input), "PASS  src/frete/calculo.test.ts\n  ✓ CEP com hífen (3 ms)\n  ✓ CEP sem hífen (1 ms)\n\nTests: 2 passed, 2 total"),
          );
          this.later(s, 2400, () => this.finishTurn(s, "Os testes passaram. O frete para 01310-100 agora sai R$ 18,90."));
        } else {
          const input = JSON.parse(req.input);
          this.later(s, 800, () => this.applyEdit(s, input.file_path));
        }
        return true;
      }
      case "set_mode": {
        const s = get(m.sessionId);
        s.info.permissionMode = m.mode;
        this.changed(s);
        return true;
      }
      case "set_model":
        return true;
      case "interrupt": {
        const s = get(m.sessionId);
        for (const t of s.timers) clearTimeout(t);
        s.timers = [];
        s.info.pendingPermissions = [];
        this.ev(s, { kind: "system", text: "Interrompido" });
        s.info.status = "idle";
        this.changed(s);
        return true;
      }
      case "close": {
        const s = get(m.sessionId);
        for (const t of s.timers) clearTimeout(t);
        this.sessions.delete(s.info.id);
        this.broadcast({ type: "removed", sessionId: s.info.id });
        return true;
      }
      case "history": {
        const live = new Set([...this.sessions.values()].map((s) => s.info.nativeId));
        return HISTORY.filter((h) => !live.has(h.nativeId) && (!m.accountId || h.accountId === m.accountId)).map((h) => ({
          ...h,
          updatedAt: Date.now() - (h.updatedAt as number),
        }));
      }
      case "transcript":
        return transcriptFor(m.nativeId);
      case "follow":
        this.startFollow(sock, String(m.accountId), String(m.nativeId));
        return { events: transcriptFor(m.nativeId), link: { linked: !!HISTORY.find((h) => h.nativeId === m.nativeId)?.linked, permissions: [] } };
      case "pc_send": {
        // Sessão "aberta no terminal com agentrelay claude": a mensagem aparece e o PC responde.
        const h = HISTORY.find((x) => x.nativeId === m.nativeId);
        if (!h?.linked) throw new Error("Esta sessão não está ligada ao AgentRelay no PC. Abra-a com: agentrelay claude");
        const push = (kind: ChatEvent["kind"], text: string) =>
          sock.push({ type: "follow_event", accountId: h.accountId, nativeId: h.nativeId, events: [{ id: `${h.nativeId}-pc-${++this.seq}`, ts: Date.now(), kind, text }] });
        push("user", String(m.text ?? ""));
        setTimeout(() => push("assistant", "Recebido do celular. Sigo daqui no terminal do PC."), 1500);
        return null;
      }
      case "pc_permission":
        return null;
      case "unfollow":
        this.stopFollow(sock, `${m.accountId}\n${m.nativeId}`);
        return true;
      case "list_dirs":
        return listDirs(m.path ? String(m.path) : undefined, m.child ? String(m.child) : undefined);
      default:
        throw new Error(`Comando desconhecido: ${type}`);
    }
  }
}

// Sessões abertas fora do app (terminal ou Desktop). updatedAt aqui é "há quanto tempo".
const HISTORY: HistoryItem[] = [
  { nativeId: "h-1", accountId: "trabalho", title: "Migrar autenticação para JWT", cwd: PROJECTS[0].path, gitBranch: "feat/jwt", updatedAt: 90_000, active: true, linked: true },
  { nativeId: "h-2", accountId: "pessoal", title: "Importar extrato do banco em CSV", cwd: PROJECTS[2].path, gitBranch: "main", updatedAt: 5 * 3600_000 },
  { nativeId: "h-3", accountId: "trabalho", title: "Ajustar layout do rodapé no celular", cwd: PROJECTS[1].path, gitBranch: "main", updatedAt: 26 * 3600_000 },
];

function transcriptFor(nativeId: string): ChatEvent[] {
  const h = HISTORY.find((x) => x.nativeId === nativeId);
  if (!h) return [];
  const t0 = Date.now() - (h.updatedAt as number) - 5 * 60_000;
  let n = 0;
  const e = (x: Omit<ChatEvent, "id" | "ts">): ChatEvent => ({ id: `${nativeId}-${++n}`, ts: t0 + n * 30_000, ...x });
  return [
    e({ kind: "user", text: h.title }),
    e({ kind: "thinking", text: "Vou ler os arquivos envolvidos antes de mudar qualquer coisa." }),
    e({ kind: "tool_use", toolName: "Read", toolUseId: `${nativeId}-r`, input: JSON.stringify({ file_path: `${h.cwd}\\src\\index.ts` }), text: "Read" }),
    e({ kind: "tool_result", toolUseId: `${nativeId}-r`, text: "// conteúdo do arquivo" }),
    e({ kind: "assistant", text: `Comecei por aqui. ${DEMO_NOTE}` }),
  ];
}

function listDirs(path?: string, child?: string): DirListing {
  const base = path && child ? `${path}\\${child}` : path || ROOT;
  const known: Record<string, string[]> = {
    "C:\\Users\\voce": ["source", "Documentos"],
    [ROOT]: PROJECTS.map((p) => p.name),
  };
  const parent = base.includes("\\") && base !== "C:\\" ? base.slice(0, base.lastIndexOf("\\")) || "C:\\" : null;
  return { path: base, parent, root: "C:\\", dirs: known[base] ?? (base.startsWith(ROOT + "\\") ? ["src", "tests"] : []) };
}

let bridge: DemoBridge | undefined;

/**
 * "WebSocket" que conversa com o bridge simulado. Só implementa o que o store usa:
 * readyState, send, close e os callbacks on*.
 */
export class DemoSocket {
  readyState = 0; // CONNECTING
  onopen: Listener = null;
  onmessage: Listener = null;
  onerror: Listener = null;
  onclose: Listener = null;

  constructor() {
    bridge ??= new DemoBridge();
    setTimeout(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1; // OPEN
      bridge!.attach(this);
      this.onopen?.({});
    }, 150);
  }

  send(raw: string) {
    if (this.readyState !== 1) return;
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    const { type, reqId } = m;
    setTimeout(() => {
      if (this.readyState !== 1) return;
      try {
        const data = bridge!.handle(this, type, m);
        this.push({ type: "ok", reqId, data: data ?? null });
      } catch (e: any) {
        this.push({ type: "error", reqId, message: String(e?.message ?? e) });
      }
    }, 120);
  }

  push(m: unknown) {
    if (this.readyState !== 1) return;
    setTimeout(() => this.readyState === 1 && this.onmessage?.({ data: JSON.stringify(m) }), 0);
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    bridge?.detach(this);
    setTimeout(() => this.onclose?.({ reason: "" }), 0);
  }
}

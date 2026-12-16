// `codex app-server` falso para os testes: mesmo protocolo JSON-RPC por stdio (sem "jsonrpc").
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

if (process.argv[2] !== "app-server") process.exit(2);
const out = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const note = (method, params) => out({ method, params });
let nextId = 5000;
const waiting = new Map();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    out({ id, method, params });
  });

let threadId;
let policy = "?";
let turnN = 0;
let interrupt;
const old = [
  { type: "userMessage", id: "i1", content: [{ type: "text", text: "pergunta antiga", text_elements: [] }] },
  { type: "reasoning", id: "i2", summary: ["pensei"], content: [] },
  {
    type: "commandExecution",
    id: "i3",
    command: "ls",
    cwd: "/x",
    status: "completed",
    aggregatedOutput: "a.txt\n",
    exitCode: 0,
    commandActions: [],
  },
  { type: "agentMessage", id: "i4", text: "resposta antiga" },
];
// Itens "novos" (gravados por outro processo) vêm de um arquivo JSONL, para testar o acompanhamento.
const extra = () => {
  const f = process.env.FAKE_CODEX_EXTRA;
  if (!f || !existsSync(f)) return [];
  return (
    readFileSync(f, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      // A mesma ID de novo atualiza o item no lugar (ex.: inProgress → completed), como no Codex.
      .reduce((acc, it) => {
        const i = acc.findIndex((x) => x.id === it.id);
        if (i >= 0) acc[i] = it;
        else acc.push(it);
        return acc;
      }, [])
  );
};

async function runTurn(turnId, text) {
  note("turn/started", { threadId, turn: { id: turnId, status: "inProgress", items: [] } });
  let status = "completed";
  if (text === "cmd") {
    const item = {
      type: "commandExecution",
      id: "c1",
      command: "npm test",
      cwd: "/x",
      status: "inProgress",
      aggregatedOutput: null,
      exitCode: null,
      commandActions: [],
    };
    note("item/started", { threadId, turnId, item });
    const r = await ask("item/commandExecution/requestApproval", {
      threadId,
      turnId,
      itemId: "c1",
      command: "npm test",
      cwd: "/x",
      reason: null,
    });
    const ok = r?.decision === "accept" || r?.decision === "acceptForSession";
    note("item/completed", {
      threadId,
      turnId,
      item: {
        ...item,
        status: ok ? "completed" : "declined",
        aggregatedOutput: ok ? `ok ${r.decision}` : "",
        exitCode: ok ? 0 : null,
      },
    });
  } else if (text === "pergunta") {
    const r = await ask("item/tool/requestUserInput", {
      threadId,
      turnId,
      itemId: "q1",
      isBlocking: true,
      autoResolutionMs: null,
      questions: [
        {
          id: "cor",
          header: "Cor",
          question: "Qual cor?",
          isOther: false,
          isSecret: false,
          options: [
            { label: "Azul", description: "" },
            { label: "Verde", description: "" },
          ],
        },
      ],
    });
    note("item/completed", {
      threadId,
      turnId,
      item: { type: "agentMessage", id: "a-q", text: `resposta=${JSON.stringify(r.answers)}` },
    });
  } else if (text === "slow") {
    await new Promise((r) => (interrupt = r));
    status = "interrupted";
  } else {
    note("item/completed", {
      threadId,
      turnId,
      item: { type: "reasoning", id: `r${turnId}`, summary: ["raciocínio"], content: [] },
    });
    const msg = text === "policy?" ? `policy=${policy}` : "Olá do Codex";
    note("item/completed", { threadId, turnId, item: { type: "agentMessage", id: `m${turnId}`, text: msg } });
  }
  note("turn/completed", { threadId, turn: { id: turnId, status, items: [], error: null, durationMs: 5 } });
}

async function handle(m) {
  const p = m.params ?? {};
  switch (m.method) {
    case "initialize":
      return { userAgent: "fake", codexHome: process.env.CODEX_HOME ?? "", platformFamily: "unix", platformOs: "linux" };
    case "thread/start":
      threadId = "t1";
      policy = p.approvalPolicy;
      return { thread: { id: threadId }, model: "gpt-fake" };
    case "thread/resume":
      threadId = p.threadId;
      policy = p.approvalPolicy;
      return { thread: { id: threadId }, model: "gpt-fake" };
    case "thread/list":
      return {
        data: [
          {
            id: "t0",
            name: null,
            preview: "pergunta antiga",
            ephemeral: false,
            parentThreadId: null,
            updatedAt: 1797000000,
            createdAt: 1796990000,
            cwd: "/x",
            source: "cli",
            status: { type: "notLoaded" },
            gitInfo: { branch: "main" },
          },
          {
            id: "sub",
            preview: "subagente",
            ephemeral: false,
            parentThreadId: "t0",
            updatedAt: 1797000001,
            cwd: "/x",
            source: { subAgent: "review" },
            status: { type: "notLoaded" },
          },
        ],
        nextCursor: null,
      };
    case "thread/items/list": {
      const all = [...old, ...extra()].map((item) => ({ turnId: "x", item, startedAtMs: null, completedAtMs: null }));
      return { data: p.sortDirection === "desc" ? all.reverse() : all, nextCursor: null, backwardsCursor: null };
    }
    case "turn/start": {
      if (p.approvalPolicy) policy = p.approvalPolicy;
      const turnId = `turn${++turnN}`;
      const text = p.input?.[0]?.text ?? "";
      // "slowstart": o ID do turno demora a chegar (testa o "Parar" antes do ID).
      if (text === "slowstart") await new Promise((r) => setTimeout(r, 300));
      setImmediate(() => runTurn(turnId, text === "slowstart" ? "slow" : text));
      return { turn: { id: turnId, status: "inProgress", items: [] } };
    }
    case "turn/interrupt":
      interrupt?.();
      return {};
    default:
      throw Object.assign(new Error(`não suportado: ${m.method}`), { code: -32601 });
  }
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.method && m.id === undefined) return; // notificações (initialized)
  if (!m.method) return waiting.get(m.id)?.(m.result);
  try {
    out({ id: m.id, result: await handle(m) });
  } catch (e) {
    out({ id: m.id, error: { code: e.code ?? -32603, message: e.message } });
  }
});

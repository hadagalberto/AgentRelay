// Agente ACP falso para os testes: fala JSON-RPC por stdio como `opencode acp` / `agy acp`.
import { createInterface } from "node:readline";

const out = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (sessionId, u) => out({ method: "session/update", params: { sessionId, update: u } });
let nextId = 1000;
const waiting = new Map();
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    out({ id, method, params });
  });

let mode = "build";
let model = "fake/modelo-a";
let cancel;
const configOptions = () => [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: model,
    options: [
      { value: "fake/modelo-a", name: "A" },
      { value: "fake/modelo-b", name: "B" },
    ],
  },
];

async function handle(m) {
  const p = m.params ?? {};
  switch (m.method) {
    case "initialize":
      // Linhas JSON que não são mensagens: o cliente deve ignorar sem cair.
      process.stdout.write("null\n[1]\n42\n");
      return { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }, authMethods: [] };
    case "session/list":
      return { sessions: [{ sessionId: "s0", cwd: "/tmp/projeto", title: "Sessão antiga", updatedAt: "2026-12-01T10:00:00Z" }] };
    case "session/new":
      if (process.env.FAKE_NO_MODES) return { sessionId: "s1" };
      return {
        sessionId: "s1",
        modes: {
          currentModeId: mode,
          availableModes: [
            { id: "build", name: "Build" },
            { id: "plan", name: "Plan" },
          ],
        },
        configOptions: configOptions(),
      };
    case "session/load":
      update(p.sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "pergunta antiga" } });
      update(p.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "resposta " } });
      update(p.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "antiga" } });
      update(p.sessionId, {
        sessionUpdate: "tool_call",
        toolCallId: "t-old",
        title: "ls",
        kind: "execute",
        status: "completed",
        rawInput: { command: "ls" },
        content: [{ type: "content", content: { type: "text", text: "a.txt" } }],
      });
      return {
        modes: {
          currentModeId: mode,
          availableModes: [
            { id: "build", name: "Build" },
            { id: "plan", name: "Plan" },
          ],
        },
        configOptions: configOptions(),
      };
    case "session/close":
      return {};
    case "session/set_mode":
      // Entrar no plano demora um pouco (testa trocas de modo seguidas).
      if (p.modeId === "plan") await new Promise((r) => setTimeout(r, 100));
      mode = p.modeId;
      return {};
    case "session/set_config_option":
      if (p.configId === "model") model = p.value;
      return { configOptions: configOptions() };
    case "session/prompt": {
      const sid = p.sessionId;
      const text = p.prompt?.[0]?.text ?? "";
      if (text === "modo?") {
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `modo=${mode} modelo=${model}` } });
        return { stopReason: "end_turn" };
      }
      if (text === "perm" || text === "edit") {
        const kind = text === "edit" ? "edit" : "execute";
        const tid = `t${nextId++}`;
        update(sid, {
          sessionUpdate: "tool_call",
          toolCallId: tid,
          title: kind === "edit" ? "Editar a.txt" : "rm -rf build",
          kind,
          status: "pending",
          rawInput: { command: "rm -rf build" },
        });
        const r = await ask("session/request_permission", {
          sessionId: sid,
          toolCall: {
            toolCallId: tid,
            title: kind === "edit" ? "Editar a.txt" : "rm -rf build",
            kind,
            rawInput: { command: "rm -rf build" },
          },
          options: [
            { optionId: "once", name: "Permitir", kind: "allow_once" },
            { optionId: "always", name: "Sempre", kind: "allow_always" },
            { optionId: "no", name: "Negar", kind: "reject_once" },
          ],
        });
        const chosen = r?.outcome?.outcome === "selected" ? r.outcome.optionId : "cancelled";
        update(sid, {
          sessionUpdate: "tool_call_update",
          toolCallId: tid,
          status: chosen === "no" || chosen === "cancelled" ? "failed" : "completed",
          content: [{ type: "content", content: { type: "text", text: `escolha=${chosen}` } }],
        });
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Fei" } });
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "to" } });
        return { stopReason: "end_turn" };
      }
      if (text === "slow") {
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "pensando..." } });
        await new Promise((r) => (cancel = r));
        return { stopReason: "cancelled" };
      }
      if (text === "crash") process.exit(3);
      update(sid, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hmm" } });
      update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Olá, " } });
      update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "mundo" } });
      update(sid, { sessionUpdate: "usage_update", used: 10, size: 100, cost: { amount: 0.25, currency: "USD" } });
      return { stopReason: "end_turn" };
    }
    default:
      throw Object.assign(new Error(`não suportado: ${m.method}`), { code: -32601 });
  }
}

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  const m = JSON.parse(line);
  if (m.method === "session/cancel") return cancel?.();
  if (!m.method) return waiting.get(m.id)?.(m.result);
  try {
    out({ id: m.id, result: await handle(m) });
  } catch (e) {
    out({ id: m.id, error: { code: e.code ?? -32603, message: e.message } });
  }
});

import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { AccountConfig, ChatEvent, LiveRun, PermissionDecision, PermissionRequest, SessionStatus } from "../types.js";
import { CodexProvider, codexPolicy, normalizeCodexItem } from "./codex.js";

const here = dirname(fileURLToPath(import.meta.url));
const fake = join(here, "fixtures", "fake-codex.mjs");
const dir = mkdtempSync(join(tmpdir(), "agentrelay-codex-"));
const extraFile = join(dir, "extra.jsonl");
process.env.FAKE_CODEX_EXTRA = extraFile;

const provider = new CodexProvider({ prefixArgs: [fake] });
after(() => {
  provider.dispose();
  // No Windows o processo filho pode levar um instante para soltar a pasta.
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    /* limpeza de pasta temporária é best effort */
  }
});
const account: AccountConfig = {
  id: "cx",
  name: "Codex",
  provider: "codex",
  profileDir: join(dir, "home"),
  command: process.execPath,
};

// Sessões abertas no teste fecham mesmo quando uma asserção falha (senão o processo filho segura o runner).
const runs: LiveRun[] = [];
afterEach(() => {
  for (const r of runs.splice(0)) r.close();
});
const start: typeof provider.start = (...args) => {
  const r = provider.start(...args);
  runs.push(r);
  return r;
};

const waitFor = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("tempo esgotado");
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** Sink que guarda tudo e responde pedidos de permissão com `decide`. */
function makeSink(decide: (r: any) => PermissionDecision | Promise<PermissionDecision> = () => ({ allow: true })) {
  const s = {
    events: [] as Omit<ChatEvent, "id" | "ts">[],
    statuses: [] as SessionStatus[],
    nativeIds: [] as string[],
    models: [] as string[],
    costs: [] as number[],
    asks: [] as Omit<PermissionRequest, "requestId" | "sessionId" | "createdAt">[],
    get status() {
      return s.statuses.at(-1);
    },
    sink: {
      event: (e: any) => s.events.push(e),
      nativeId: (id: string) => s.nativeIds.push(id),
      model: (m: string) => s.models.push(m),
      status: (st: SessionStatus) => s.statuses.push(st),
      cost: (c: number) => s.costs.push(c),
      requestPermission: async (r: any) => {
        s.asks.push(r);
        return decide(r);
      },
    },
  };
  return s;
}

test("codexPolicy traduz os modos do app", () => {
  assert.deepEqual(codexPolicy("default"), { approvalPolicy: "untrusted", sandbox: "workspace-write" });
  assert.deepEqual(codexPolicy("acceptEdits"), { approvalPolicy: "on-request", sandbox: "workspace-write" });
  assert.deepEqual(codexPolicy("plan"), { approvalPolicy: "on-request", sandbox: "read-only" });
  assert.deepEqual(codexPolicy("bypassPermissions"), { approvalPolicy: "never", sandbox: "danger-full-access" });
});

test("normalizeCodexItem converte os itens da conversa", () => {
  assert.deepEqual(normalizeCodexItem({ type: "userMessage", id: "1", content: [{ type: "text", text: "oi" }] }), [
    { kind: "user", text: "oi" },
  ]);
  assert.deepEqual(
    normalizeCodexItem({ type: "userMessage", id: "1", content: [{ type: "text", text: "oi" }] }, { includeUser: false }),
    [],
  );
  assert.deepEqual(normalizeCodexItem({ type: "agentMessage", id: "2", text: "olá" }), [{ kind: "assistant", text: "olá" }]);
  assert.deepEqual(normalizeCodexItem({ type: "reasoning", id: "3", summary: [], content: ["a", "b"] }), [
    { kind: "thinking", text: "a\nb" },
  ]);
  const cmd = normalizeCodexItem({
    type: "commandExecution",
    id: "4",
    command: "false",
    status: "failed",
    aggregatedOutput: "",
    exitCode: 1,
  });
  assert.equal(cmd[0].kind, "tool_use");
  assert.equal(cmd[0].text, "$ false");
  assert.equal(cmd[1].kind, "tool_result");
  assert.equal(cmd[1].isError, true);
  const edit = normalizeCodexItem({
    type: "fileChange",
    id: "5",
    status: "completed",
    changes: [{ path: "a.ts", kind: { type: "update" }, diff: "+x" }],
  });
  assert.equal(edit[0].text, "Edit a.ts");
  assert.equal(edit[1].text, "Alterado: a.ts");
  assert.deepEqual(normalizeCodexItem({ type: "imageView", id: "6", path: "x" }), []);
});

test("histórico lista as sessões e ignora subagentes", async () => {
  const h = await provider.listHistory(account, 20);
  assert.equal(h.length, 1);
  assert.equal(h[0].nativeId, "t0");
  assert.equal(h[0].title, "pergunta antiga");
  assert.equal(h[0].source, "codex-cli");
  assert.equal(h[0].gitBranch, "main");
  assert.equal(h[0].updatedAt, 1797000000 * 1000);
});

test("transcrição carrega os itens em ordem", async () => {
  const t = await provider.loadTranscript(account, "t0");
  assert.deepEqual(
    t.map((e) => e.kind),
    ["user", "thinking", "tool_use", "tool_result", "assistant"],
  );
  assert.equal(t[3].text, "a.txt");
});

test("acompanhar ao vivo entrega só os itens novos", async () => {
  const got: Omit<ChatEvent, "id" | "ts">[] = [];
  const f = await provider.followTranscript(account, "t0", (evs) => got.push(...evs));
  try {
    assert.equal(f.initial.length, 5);
    appendFileSync(extraFile, JSON.stringify({ type: "agentMessage", id: "n1", text: "nova" }) + "\n");
    await waitFor(() => got.length > 0);
    assert.deepEqual(got, [{ kind: "assistant", text: "nova" }]);
  } finally {
    f.stop();
  }
});

test("acompanhar ao vivo: item antigo que conclui depois de um mais novo também chega", async () => {
  const got: Omit<ChatEvent, "id" | "ts">[] = [];
  const add = (it: object) => appendFileSync(extraFile, JSON.stringify(it) + "\n");
  add({ type: "agentMessage", id: "p1", text: "parcial", status: "inProgress" });
  const f = await provider.followTranscript(account, "t0", (evs) => got.push(...evs));
  try {
    add({ type: "agentMessage", id: "q1", text: "depois" });
    await waitFor(() => got.length === 1);
    add({ type: "agentMessage", id: "p1", text: "antes", status: "completed" });
    await waitFor(() => got.length === 2);
    assert.deepEqual(got, [
      { kind: "assistant", text: "depois" },
      { kind: "assistant", text: "antes" },
    ]);
  } finally {
    f.stop();
  }
});

test("sessão nova: turno simples, política inicial e fila", async () => {
  const s = makeSink();
  const run = start(account, { cwd: dir, prompt: "policy?", permissionMode: "default" }, s.sink);
  await waitFor(() => s.events.some((e) => e.kind === "result"));
  assert.deepEqual(s.nativeIds, ["t1"]);
  assert.deepEqual(s.models, ["gpt-fake"]);
  assert.ok(s.events.some((e) => e.kind === "assistant" && e.text === "policy=untrusted"));
  assert.ok(s.events.some((e) => e.kind === "thinking"));
  await waitFor(() => s.status === "idle");

  // Mudar o modo vale para o próximo turno.
  await run.setPermissionMode!("bypassPermissions");
  run.send("policy?");
  await waitFor(() => s.events.filter((e) => e.kind === "result").length === 2);
  assert.ok(s.events.some((e) => e.kind === "assistant" && e.text === "policy=never"));
  run.close();
});

test("aprovação de comando passa pelo app e volta ao Codex", async () => {
  const s = makeSink(() => ({ allow: true, always: true }));
  const run = start(account, { cwd: dir, prompt: "cmd" }, s.sink);
  await waitFor(() => s.events.some((e) => e.kind === "result"));
  assert.equal(s.asks.length, 1);
  assert.equal(s.asks[0].summary, "$ npm test");
  assert.equal(s.asks[0].canAlwaysAllow, true);
  const uses = s.events.filter((e) => e.kind === "tool_use");
  assert.equal(uses.length, 1, "tool_use anunciado uma vez só");
  const res = s.events.find((e) => e.kind === "tool_result");
  assert.equal(res?.text, "ok acceptForSession");
  run.close();
});

test("perguntas ao usuário voltam com as respostas por id", async () => {
  const s = makeSink((r) => ({ allow: true, answers: { [r.questions[0].question]: "Verde" } }));
  const run = start(account, { cwd: dir, prompt: "pergunta" }, s.sink);
  await waitFor(() => s.events.some((e) => e.kind === "result"));
  assert.equal(s.asks[0].questions?.[0].options.length, 2);
  assert.ok(s.events.some((e) => e.text === `resposta=${JSON.stringify({ cor: { answers: ["Verde"] } })}`));
  run.close();
});

test("interromper encerra o turno e retomar usa o id antigo", async () => {
  const s = makeSink();
  const run = start(account, { cwd: dir, resumeNativeId: "t0" }, s.sink);
  await waitFor(() => s.status === "idle");
  assert.deepEqual(s.nativeIds, ["t0"]);
  run.send("slow");
  await waitFor(() => s.statuses.includes("running"));
  await new Promise((r) => setTimeout(r, 100));
  await run.interrupt();
  await waitFor(() => s.events.some((e) => e.kind === "result"));
  assert.equal(s.events.find((e) => e.kind === "result")?.text, "Turno interrompido");
  run.close();
  assert.equal(s.status, "closed");
});

test("comando inexistente vira erro legível", async () => {
  const s = makeSink();
  start({ ...account, command: join(dir, "nao-existe") }, { cwd: dir, prompt: "oi" }, s.sink);
  await waitFor(() => s.status === "error");
  assert.match(String(s.events.find((e) => e.kind === "error")?.text), /Não encontrei o comando|terminou/);
});

test("parar antes de o turno ter ID ainda interrompe", async () => {
  const s = makeSink();
  const run = start(account, { cwd: dir }, s.sink);
  await waitFor(() => s.status === "idle");
  run.send("slowstart");
  await new Promise((r) => setTimeout(r, 50));
  await run.interrupt();
  await waitFor(() => s.events.some((e) => e.kind === "result"));
  assert.equal(s.events.find((e) => e.kind === "result")?.text, "Turno interrompido");
});

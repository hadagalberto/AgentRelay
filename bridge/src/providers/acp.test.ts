import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { AccountConfig, ChatEvent, LiveRun, PermissionDecision, PermissionRequest, SessionStatus } from "../types.js";
import { AcpAggregator, AcpProvider, OPENCODE, acpEnv, autoApproves, pickPermissionOption } from "./acp.js";

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "agentrelay-acp-"));
const provider = new AcpProvider({
  kind: "fake",
  label: "Fake",
  command: process.execPath,
  args: [join(here, "fixtures", "fake-acp.mjs")],
});
after(() => {
  provider.dispose();
  // No Windows o processo filho pode levar um instante para soltar a pasta.
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    /* limpeza de pasta temporária é best effort */
  }
});
const account: AccountConfig = { id: "oc", name: "Fake", provider: "fake" };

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

const results = (s: ReturnType<typeof makeSink>) => s.events.filter((e) => e.kind === "result").length;

test("o agregador junta pedaços e fecha ferramentas", () => {
  const out: Omit<ChatEvent, "id" | "ts">[] = [];
  const a = new AcpAggregator((e) => out.push(e));
  a.update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "pen" } });
  a.update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "sando" } });
  a.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Oi " } });
  a.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "você" } });
  a.update({
    sessionUpdate: "tool_call",
    toolCallId: "1",
    title: "Ler a.ts",
    kind: "read",
    status: "pending",
    rawInput: { path: "a.ts" },
  });
  a.update({ sessionUpdate: "tool_call_update", toolCallId: "1", status: "in_progress" });
  a.update({
    sessionUpdate: "tool_call_update",
    toolCallId: "1",
    status: "completed",
    content: [{ type: "content", content: { type: "text", text: "conteúdo" } }],
  });
  a.update({ sessionUpdate: "tool_call_update", toolCallId: "1", status: "completed" }); // repetido: ignora
  a.update({ sessionUpdate: "plan", entries: [{ content: "passo", status: "pending" }] });
  a.update({ sessionUpdate: "plan", entries: [{ content: "passo", status: "pending" }] }); // igual: ignora
  a.flush();
  assert.deepEqual(
    out.map((e) => [e.kind, e.text]),
    [
      ["thinking", "pensando"],
      ["assistant", "Oi você"],
      ["tool_use", "Ler a.ts"],
      ["tool_result", "conteúdo"],
      ["system", "Plano:\n☐ passo"],
    ],
  );
  assert.equal(out[2].toolName, "Read");
});

test("escolha da opção de permissão e aprovação automática", () => {
  const opts = [
    { optionId: "a1", kind: "allow_once" },
    { optionId: "aa", kind: "allow_always" },
    { optionId: "r1", kind: "reject_once" },
  ];
  assert.equal(pickPermissionOption(opts, true), "a1");
  assert.equal(pickPermissionOption(opts, true, true), "aa");
  assert.equal(pickPermissionOption(opts, false), "r1");
  // Nunca amplia o escopo: "uma vez" sem allow_once (ou negar sem reject_once) cancela.
  assert.equal(pickPermissionOption([{ optionId: "x", kind: "allow_always" }], true), undefined);
  assert.equal(pickPermissionOption([{ optionId: "x", kind: "reject_always" }], false), undefined);
  assert.equal(pickPermissionOption([{ optionId: "o", kind: "allow_once" }], true, true), "o");
  assert.equal(pickPermissionOption([], false), undefined);
  assert.equal(autoApproves("bypassPermissions", "execute"), true);
  assert.equal(autoApproves("acceptEdits", "edit"), true);
  assert.equal(autoApproves("acceptEdits", "execute"), false);
  assert.equal(autoApproves("default", "edit"), false);
});

test("opencode separa o perfil pelo XDG_DATA_HOME", () => {
  assert.equal(acpEnv(OPENCODE, { id: "x", name: "x", provider: "opencode", profileDir: "/p" }).XDG_DATA_HOME, "/p");
  const plain = acpEnv(OPENCODE, { id: "x", name: "x", provider: "opencode" });
  assert.equal(plain.XDG_DATA_HOME, process.env.XDG_DATA_HOME);
});

test("histórico e transcrição via session/list e session/load", async () => {
  const h = await provider.listHistory(account, 10);
  assert.equal(h.length, 1);
  assert.equal(h[0].nativeId, "s0");
  assert.equal(h[0].title, "Sessão antiga");
  assert.equal(h[0].cwd, "/tmp/projeto");
  const t = await provider.loadTranscript(account, "s0");
  assert.deepEqual(
    t.map((e) => [e.kind, e.text]),
    [
      ["user", "pergunta antiga"],
      ["assistant", "resposta antiga"],
      ["tool_use", "ls"],
      ["tool_result", "a.txt"],
    ],
  );
});

test("sessão nova: texto em pedaços vira uma mensagem, custo e modelo", async () => {
  const s = makeSink();
  const run = start(account, { cwd: dir, prompt: "oi" }, s.sink);
  await waitFor(() => results(s) === 1);
  assert.deepEqual(s.nativeIds, ["s1"]);
  assert.deepEqual(s.models, ["fake/modelo-a"]);
  assert.deepEqual(s.costs, [0.25]);
  assert.deepEqual(
    s.events.map((e) => e.kind),
    ["thinking", "assistant", "result"],
  );
  assert.equal(s.events[1].text, "Olá, mundo");
  await waitFor(() => s.status === "idle");

  // Modelo e modo de plano mudam a sessão do agente.
  await run.setModel!("fake/modelo-b");
  await run.setPermissionMode!("plan");
  run.send("modo?");
  await waitFor(() => results(s) === 2);
  assert.ok(s.events.some((e) => e.text === "modo=plan modelo=fake/modelo-b"));
  await run.setPermissionMode!("default");
  run.send("modo?");
  await waitFor(() => results(s) === 3);
  assert.ok(s.events.some((e) => e.text === "modo=build modelo=fake/modelo-b"));
  // Trocas seguidas sem esperar: aplicadas em ordem, e o prompt só sai depois delas.
  // Termina em Planejar (diferente do modo atual): um prompt que saísse antes responderia "build".
  const a = run.setPermissionMode!("plan");
  const b = run.setPermissionMode!("default");
  const c = run.setPermissionMode!("plan");
  run.send("modo?");
  await Promise.all([a, b, c]);
  await waitFor(() => results(s) === 4);
  assert.equal(s.events.filter((e) => e.text === "modo=plan modelo=fake/modelo-b").length, 2);
  run.close();
});

test("permissão: pergunta no app, respeita 'sempre' e a negação", async () => {
  let answer: PermissionDecision = { allow: true, always: true };
  const s = makeSink(() => answer);
  const run = start(account, { cwd: dir, prompt: "perm" }, s.sink);
  await waitFor(() => results(s) === 1);
  assert.equal(s.asks.length, 1);
  assert.equal(s.asks[0].summary, "rm -rf build");
  assert.equal(s.asks[0].toolName, "Bash");
  assert.equal(s.asks[0].canAlwaysAllow, true);
  assert.ok(s.events.some((e) => e.kind === "tool_result" && e.text === "escolha=always"));
  assert.ok(s.events.some((e) => e.kind === "assistant" && e.text === "Feito"));

  answer = { allow: false };
  run.send("perm");
  await waitFor(() => results(s) === 2);
  const last = s.events.filter((e) => e.kind === "tool_result").at(-1);
  assert.equal(last?.text, "escolha=no");
  assert.equal(last?.isError, true);
  run.close();
});

test("aceitar edições aprova edição sozinho, mas ainda pergunta comandos", async () => {
  const s = makeSink();
  const run = start(account, { cwd: dir, prompt: "edit", permissionMode: "acceptEdits" }, s.sink);
  await waitFor(() => results(s) === 1);
  assert.equal(s.asks.length, 0);
  run.send("perm");
  await waitFor(() => results(s) === 2);
  assert.equal(s.asks.length, 1);
  run.close();
});

test("retomar não repete o histórico; mensagens durante o turno entram na fila", async () => {
  const s = makeSink();
  const run = start(account, { cwd: dir, resumeNativeId: "s0" }, s.sink);
  await waitFor(() => s.status === "idle");
  assert.deepEqual(s.nativeIds, ["s0"]);
  assert.equal(s.events.length, 0, "o histórico reenviado pelo session/load não volta como evento");
  run.send("slow");
  run.send("oi");
  await waitFor(() => s.statuses.includes("running"));
  await new Promise((r) => setTimeout(r, 300)); // o agente já está no meio do turno lento
  await run.interrupt();
  await waitFor(() => results(s) >= 1);
  assert.equal(s.events.find((e) => e.kind === "result")?.text, "Turno interrompido");
  // A fila foi descartada pela interrupção: nada de "Olá, mundo".
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(results(s), 1);
  run.close();
});

test("agente que cai vira erro", async () => {
  const s = makeSink();
  start(account, { cwd: dir, prompt: "crash" }, s.sink);
  await waitFor(() => s.status === "error");
  assert.ok(s.events.some((e) => e.kind === "error"));
});

test("sem modo plano: não envia o pedido e recusa trocar para Planejar", async () => {
  process.env.FAKE_NO_MODES = "1";
  const s = makeSink();
  let run: LiveRun;
  try {
    run = start(account, { cwd: dir, prompt: "oi", permissionMode: "plan" }, s.sink);
  } finally {
    delete process.env.FAKE_NO_MODES;
  }
  await waitFor(() => s.status === "idle");
  assert.equal(results(s), 0, "o pedido não roda fora do modo plano");
  assert.ok(s.events.some((e) => e.kind === "error" && /Planejar/.test(String(e.text))));
  // Continua em "Planejar" sem o agente ter o modo: um envio novo também não roda.
  const errs = s.events.filter((e) => e.kind === "error").length;
  run.send("de novo");
  await waitFor(() => s.events.filter((e) => e.kind === "error").length > errs);
  assert.equal(results(s), 0, "o envio seguinte também não roda fora do modo plano");
  await assert.rejects(run.setPermissionMode!("plan"), /Planejar/);
  await run.setPermissionMode!("default");
  run.send("oi");
  await waitFor(() => results(s) === 1);
});

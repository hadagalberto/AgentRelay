import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { BridgeConfig } from "./config.js";
import { Hub } from "./hub.js";
import { OwnerStore } from "./owners.js";
import { ClaudeProvider, findTranscriptFile, importTranscriptAs } from "./providers/claude.js";
import type { AccountConfig, AgentProvider, StartParams } from "./types.js";

const tmp = mkdtempSync(join(tmpdir(), "agentrelay-hub-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const ID = "0e58e4dd-5594-41eb-8e7c-de06ae74347e";
const line = (text: string, extra: object = {}) =>
  JSON.stringify({ type: "user", sessionId: ID, message: { role: "user", content: text }, ...extra }) + "\n";

/** Grava a sessão ID em <dir>/projects/-repo com o conteúdo dado e a data de modificação `mtime` (s). */
function writeCopy(dir: string, body: string, mtime: number) {
  const proj = join(dir, "projects", "-repo");
  mkdirSync(proj, { recursive: true });
  const f = join(proj, `${ID}.jsonl`);
  writeFileSync(f, body);
  utimesSync(f, mtime, mtime);
  return f;
}

const acc = (id: string, profileDir: string): AccountConfig => ({ id, name: id, provider: "claude", profileDir });

function makeHub(accounts: AccountConfig[]) {
  const started: StartParams[] = [];
  const real = new ClaudeProvider();
  // Provider "claude" que lê o disco de verdade, mas não abre o Claude Code.
  const fake: AgentProvider = {
    kind: "claude",
    listHistory: async () => [],
    loadTranscript: async () => [],
    followTranscript: (a, id, on) => real.followTranscript(a, id, on),
    start: (_a, params) => {
      started.push(params);
      return { send() {}, interrupt: async () => {}, close() {} };
    },
  };
  const cfg = {
    accounts,
    projects: [],
    defaultPermissionMode: "default",
    maxEventsPerSession: 500,
  } as unknown as BridgeConfig;
  const hub = new Hub(cfg, new Map([["claude", fake]]), new OwnerStore());
  return { hub, started };
}

test("importTranscriptAs grava a sessão com outro ID e troca o sessionId das linhas", () => {
  const from = join(tmp, "imp-from");
  const to = join(tmp, "imp-to");
  writeCopy(from, line("oi") + "linha quebrada\n" + line("tchau"), 1_700_000_000);
  const NEW = "11111111-2222-3333-4444-555555555555";
  importTranscriptAs(from, to, ID, NEW);
  const out = readFileSync(findTranscriptFile(to, NEW)!, "utf8").split("\n");
  assert.equal(JSON.parse(out[0]).sessionId, NEW);
  assert.equal(out[1], "linha quebrada");
  assert.equal(JSON.parse(out[2]).sessionId, NEW);
  assert.equal(findTranscriptFile(to, ID), undefined, "o ID original não é criado no destino");
  assert.throws(() => importTranscriptAs(from, to, ID, NEW), "não sobrescreve um ID que já existe");
  assert.throws(() => importTranscriptAs(from, to, ID, "../x"), /inválido/);
});

test("continuar numa cópia parte da versão mais recente sem tocar na versão da conta", async () => {
  const a = join(tmp, "fork-a");
  const b = join(tmp, "fork-b");
  const oldA = writeCopy(a, line("antiga"), 1_700_000_000);
  writeCopy(b, line("antiga") + line("nova, só em B"), 1_700_000_500);
  const { hub, started } = makeHub([acc("a", a), acc("b", b)]);

  const info = await hub.create("a", { cwd: tmp, resumeNativeId: ID, fork: true });
  assert.equal(started.length, 1);
  const p = started[0];
  assert.notEqual(p.resumeNativeId, ID, "retoma um ID novo");
  assert.equal(p.fork, false, "a cópia já foi feita: sem fork do SDK");
  assert.equal(info.nativeId, p.resumeNativeId);
  const copy = readFileSync(findTranscriptFile(a, p.resumeNativeId!)!, "utf8");
  assert.match(copy, /nova, só em B/);
  assert.equal(readFileSync(oldA, "utf8"), line("antiga"), "a versão da conta A continua igual");
  hub.shutdown();
});

test("continuar numa cópia sem outra versão mais recente usa o fork do SDK", async () => {
  const a = join(tmp, "fork2-a");
  writeCopy(a, line("só em A"), 1_700_000_000);
  const { hub, started } = makeHub([acc("a", a)]);
  await hub.create("a", { cwd: tmp, resumeNativeId: ID, fork: true });
  assert.equal(started[0].resumeNativeId, ID);
  assert.equal(started[0].fork, true);
  hub.shutdown();
});

test("follow guarda a pasta da cópia escolhida ao começar e a conta dona de um terminal", async () => {
  const a = join(tmp, "follow-a");
  const b = join(tmp, "follow-b");
  writeCopy(a, line("A"), 1_700_000_000);
  const fileB = writeCopy(b, line("B"), 1_700_000_500);
  const { hub } = makeHub([acc("a", a), acc("b", b)]);
  const seen: (string | undefined)[] = [];
  const f = await hub.follow("a", ID, (_e, _r, dir) => seen.push(dir));
  assert.equal(f.profileDir, b, "lê a cópia mais recente");
  // A cópia de A fica mais nova depois: o follow continua na de B.
  utimesSync(findTranscriptFile(a, ID)!, 1_700_001_000, 1_700_001_000);
  assert.equal(hub.transcriptProfileDir("a", ID), a);
  writeFileSync(fileB, line("B") + line("mais B"));
  for (let i = 0; i < 100 && !seen.length; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(seen[0], b);
  f.stop();
  assert.equal(hub.ownerOf(ID, b), "b");
  assert.equal(hub.ownerOf(ID, join(tmp, "sem-conta")), undefined);
  hub.shutdown();
});

test("follow prefere a cópia do terminal ligado e a cópia nova é gravada só para o dono", async () => {
  const a = join(tmp, "pref-a");
  const b = join(tmp, "pref-b");
  writeCopy(a, line("A"), 1_700_000_000);
  writeCopy(b, line("B"), 1_700_000_500);
  const { hub } = makeHub([acc("a", a), acc("b", b)]);
  const f = await hub.follow("a", ID, () => {}, a);
  assert.equal(f.profileDir, a, "terminal ligado em A: lê A mesmo com B mais nova");
  f.stop();
  if (process.platform !== "win32") {
    const NEW = "99999999-2222-3333-4444-555555555555";
    importTranscriptAs(b, a, ID, NEW);
    assert.equal(statSync(findTranscriptFile(a, NEW)!).mode & 0o777, 0o600);
  }
  hub.shutdown();
});

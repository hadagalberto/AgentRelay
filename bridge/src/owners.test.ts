import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { DATA_DIR } from "./config.js";
import { newestCopyDir, ownersPathFor } from "./hub.js";
import { OwnerStore, resolveOwner, sameProfileDir } from "./owners.js";
import { importTranscript, readTranscriptSource } from "./providers/claude.js";
import type { AccountConfig } from "./types.js";

const tmp = mkdtempSync(join(tmpdir(), "agentrelay-owners-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const shared = join(tmp, ".claude");
const own = join(tmp, ".claude-pessoal");
const acc = (id: string, profileDir: string, sources?: string[]): AccountConfig => ({
  id,
  name: id,
  provider: "claude",
  profileDir,
  ...(sources ? { sources } : {}),
});
const dirOf = (a: AccountConfig) => a.profileDir!;

test("sem regras, a sessão fica com a conta dona da pasta", () => {
  const accounts = [acc("corp", shared), acc("pessoal", own)];
  const o = resolveOwner(accounts, dirOf, shared, "s1", "claude-desktop", new OwnerStore());
  assert.equal(o?.id, "corp");
});

test("origem reivindicada por outra conta vence a pasta", () => {
  const accounts = [acc("corp", shared), acc("pessoal", own, ["claude-desktop"])];
  const store = new OwnerStore();
  assert.equal(resolveOwner(accounts, dirOf, shared, "s1", "claude-desktop", store)?.id, "pessoal");
  assert.equal(resolveOwner(accounts, dirOf, shared, "s2", "cli", store)?.id, "corp");
  assert.equal(resolveOwner(accounts, dirOf, shared, "s3", undefined, store)?.id, "corp");
});

test("duas contas na mesma pasta separadas por origem", () => {
  const accounts = [acc("corp", shared, ["cli"]), acc("pessoal", shared, ["claude-desktop"])];
  const store = new OwnerStore();
  assert.equal(resolveOwner(accounts, dirOf, shared, "a", "cli", store)?.id, "corp");
  assert.equal(resolveOwner(accounts, dirOf, shared, "b", "claude-desktop", store)?.id, "pessoal");
  // origem sem regra: primeira conta da pasta
  assert.equal(resolveOwner(accounts, dirOf, shared, "c", "claude-vscode", store)?.id, "corp");
});

test("sessão aberta pelo AgentRelay mantém a conta usada, persistida em disco", () => {
  const file = join(tmp, "data", "owners.json");
  const accounts = [acc("corp", shared), acc("pessoal", own)];
  new OwnerStore(file).set("s9", "pessoal");
  const reloaded = new OwnerStore(file);
  assert.equal(resolveOwner(accounts, dirOf, shared, "s9", "sdk-ts", reloaded)?.id, "pessoal");
  // conta removida do config: cai nas regras normais
  reloaded.set("s10", "sumiu");
  assert.equal(resolveOwner(accounts, dirOf, shared, "s10", undefined, reloaded)?.id, "corp");
});

test("arquivo que não é de vínculos é ignorado e nunca sobrescrito", () => {
  const bad = join(tmp, "bad.json");
  writeFileSync(bad, "{nope");
  const s1 = new OwnerStore(bad);
  assert.equal(s1.get("x"), undefined);
  s1.set("x", "corp");
  assert.equal(readFileSync(bad, "utf8"), "{nope");

  const cfg = join(tmp, "a.json.owners");
  const cfgText = JSON.stringify({ accounts: [{ id: "corp" }], port: 7777 });
  writeFileSync(cfg, cfgText);
  const s2 = new OwnerStore(cfg);
  s2.set("y", "corp");
  assert.equal(s2.get("y"), "corp"); // vale em memória
  assert.equal(readFileSync(cfg, "utf8"), cfgText); // o config continua intacto
});

test("sameProfileDir: maiúsculas só importam em disco que diferencia", () => {
  assert.ok(sameProfileDir("/Users/A/.claude/", "/users/a/.claude", true));
  assert.ok(!sameProfileDir("/tmp/Profile", "/tmp/profile", false));
  assert.ok(sameProfileDir("/tmp/profile/", "/tmp/profile", false));
  assert.ok(!sameProfileDir("/u/.claude", "/u/.claude-2"));
  // Pastas que existem: decide pela identidade real, não pelo nome.
  const up = join(tmp, "Profile");
  const low = join(tmp, "profile");
  mkdirSync(up, { recursive: true });
  mkdirSync(low, { recursive: true });
  const distinct = readdirSync(tmp).includes("Profile") && readdirSync(tmp).includes("profile");
  assert.equal(sameProfileDir(up, low, true), !distinct);
  assert.ok(sameProfileDir(up, join(up, "..", "Profile"), false));
});

test("readTranscriptSource lê o entrypoint e importTranscript copia a sessão", () => {
  const id = "11111111-2222-3333-4444-555555555555";
  const proj = join(shared, "projects", "-home-me-repo");
  mkdirSync(proj, { recursive: true });
  const file = join(proj, `${id}.jsonl`);
  writeFileSync(
    file,
    JSON.stringify({ type: "summary" }) + "\n" + JSON.stringify({ type: "user", entrypoint: "claude-desktop", sessionId: id }) + "\n",
  );
  assert.equal(readTranscriptSource(file), "claude-desktop");

  const plain = join(proj, "x.jsonl");
  writeFileSync(plain, JSON.stringify({ type: "user" }) + "\n");
  assert.equal(readTranscriptSource(plain), undefined);
  assert.equal(readTranscriptSource(join(proj, "missing.jsonl")), undefined);

  importTranscript(shared, own, id);
  const copied = join(own, "projects", "-home-me-repo", `${id}.jsonl`);
  assert.equal(readFileSync(copied, "utf8"), readFileSync(file, "utf8"));
});

test("importTranscript atualiza a cópia quando a original mudou depois", async () => {
  const id = "99999999-2222-3333-4444-555555555555";
  const proj = join(shared, "projects", "-home-me-other");
  mkdirSync(proj, { recursive: true });
  const src = join(proj, `${id}.jsonl`);
  writeFileSync(src, "a\n");
  importTranscript(shared, own, id);
  const dest = join(own, "projects", "-home-me-other", `${id}.jsonl`);
  assert.equal(readFileSync(dest, "utf8"), "a\n");
  // cópia em dia: não muda
  writeFileSync(dest, "b\n");
  importTranscript(shared, own, id);
  assert.equal(readFileSync(dest, "utf8"), "b\n");
  // original mais nova: substitui
  const later = new Date(Date.now() + 60_000);
  writeFileSync(src, "a\nc\n");
  utimesSync(src, later, later);
  importTranscript(shared, own, id);
  assert.equal(readFileSync(dest, "utf8"), "a\nc\n");
  // canônica explícita: substitui mesmo com horário igual e guarda backup da anterior
  writeFileSync(dest, "own\n");
  utimesSync(dest, later, later);
  importTranscript(shared, own, id, true);
  assert.equal(readFileSync(dest, "utf8"), "a\nc\n");
  const baks = readdirSync(dirname(dest)).filter((f) => f.startsWith(`${id}.jsonl.`) && f.endsWith(".bak"));
  // uma de cada substituição: "b" (original mais nova) e "own" (canônica explícita)
  const kept = baks.map((f) => readFileSync(join(dirname(dest), f), "utf8")).sort();
  assert.deepEqual(kept, ["b\n", "own\n"]);
});

test("ownersPathFor separa os vínculos de cada config", () => {
  assert.equal(ownersPathFor(join(DATA_DIR, "config.json")), join(DATA_DIR, "owners.json"));
  assert.equal(ownersPathFor("/x/a.json"), "/x/a.json.owners");
  assert.notEqual(ownersPathFor("/x/a.json"), ownersPathFor("/x/b.json"));
  assert.notEqual(ownersPathFor("/x/a.json"), ownersPathFor("/x/a"));
  // nunca aponta para outro config .json
  assert.ok(!ownersPathFor("/x/a.json").endsWith(".json"));
});

test("newestCopyDir: mais recente vence; empate ou diferença < 1 ms fica a primeira pasta", () => {
  const id = "77777777-2222-3333-4444-555555555555";
  const a = join(tmp, "nA");
  const b = join(tmp, "nB");
  for (const d of [a, b]) {
    mkdirSync(join(d, "projects", "p"), { recursive: true });
    writeFileSync(join(d, "projects", "p", `${id}.jsonl`), "x\n");
  }
  const fa = join(a, "projects", "p", `${id}.jsonl`);
  const fb = join(b, "projects", "p", `${id}.jsonl`);
  const t = 1_700_000_000; // segundos
  utimesSync(fa, t, t);
  utimesSync(fb, t, t);
  assert.equal(newestCopyDir([a, b], id), a);
  assert.equal(newestCopyDir([b, a], id), b);
  utimesSync(fb, t + 0.0004, t + 0.0004); // 0,4 ms depois: mesmo ms inteiro
  assert.equal(newestCopyDir([a, b], id), a);
  utimesSync(fb, t + 5, t + 5);
  assert.equal(newestCopyDir([a, b], id), b);
  assert.equal(newestCopyDir([join(tmp, "nada")], id), undefined);
});

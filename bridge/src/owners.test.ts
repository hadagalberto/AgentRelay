import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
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

test("arquivo de donos corrompido é ignorado", () => {
  const file = join(tmp, "bad.json");
  writeFileSync(file, "{nope");
  assert.equal(new OwnerStore(file).get("x"), undefined);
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

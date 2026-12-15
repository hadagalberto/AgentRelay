import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadConfig, loadConfigWithToken, lockPath, setConfigPath, updateConfig } from "./config.js";

const tmp = mkdtempSync(join(tmpdir(), "agentrelay-config-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
let cfgPath = "";
beforeEach(() => {
  cfgPath = join(tmp, `config-${n++}.json`);
  setConfigPath(cfgPath);
});

test("updateConfig relê o arquivo: uma gravação não desfaz a outra", () => {
  updateConfig((c) => void c.projects.push({ name: "a", path: "/a" }));
  // Simula outro processo gravando por fora depois da nossa leitura.
  const stale = loadConfig();
  updateConfig((c) => void c.projects.push({ name: "b", path: "/b" }));
  updateConfig((c) => {
    c.tailscale.serve = !stale.tailscale.serve;
  });
  assert.deepEqual(
    loadConfig().projects.map((p) => p.name),
    ["a", "b"],
  );
  assert.equal(existsSync(lockPath()), false, "lock liberado");
});

test("mutate que devolve false não grava; erro libera o lock", () => {
  updateConfig(() => false);
  assert.equal(existsSync(cfgPath), false);
  assert.throws(() =>
    updateConfig(() => {
      throw new Error("boom");
    }),
  );
  assert.equal(existsSync(lockPath()), false);
});

test("loadConfigWithToken grava o token só na primeira vez e o mantém", () => {
  const a = loadConfigWithToken();
  const b = loadConfigWithToken();
  assert.ok(a.token);
  assert.equal(b.token, a.token);
  assert.equal(JSON.parse(readFileSync(cfgPath, "utf8")).token, a.token);
});

test("lock de processo morto nesta máquina é recuperado na hora", () => {
  writeFileSync(lockPath(), JSON.stringify({ pid: 2 ** 22 + 12345, host: hostname(), nonce: "velho" }));
  const t0 = Date.now();
  updateConfig((c) => void c.projects.push({ name: "x", path: "/x" }));
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(existsSync(lockPath()), false);
});

test("lock vivo e recente não é roubado", () => {
  writeFileSync(lockPath(), JSON.stringify({ pid: process.pid, host: hostname(), nonce: "outro" }));
  assert.throws(() => updateConfig(() => {}), /travado/);
  assert.equal(JSON.parse(readFileSync(lockPath(), "utf8")).nonce, "outro", "lock alheio intacto");
  rmSync(lockPath());
});

test("lock antigo de outra máquina é recuperado", () => {
  writeFileSync(lockPath(), JSON.stringify({ pid: process.pid, host: "outra-maquina", nonce: "x" }));
  const old = (Date.now() - 60_000) / 1000;
  utimesSync(lockPath(), old, old);
  updateConfig((c) => void c.projects.push({ name: "y", path: "/y" }));
  assert.equal(loadConfig().projects.length, 1);
});

test("processos concorrentes não perdem gravações", async () => {
  const here = fileURLToPath(new URL(".", import.meta.url));
  const script = `
    import { setConfigPath, updateConfig } from ${JSON.stringify(pathToFileURL(join(here, "config.ts")).href)};
    setConfigPath(process.argv[1]);
    for (let i = 0; i < 10; i++) updateConfig((c) => void c.projects.push({ name: process.argv[2] + i, path: "/" + process.argv[2] + i }));
  `;
  const run = (tag: string) =>
    new Promise<number>((res) => {
      const p = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script, cfgPath, tag], {
        stdio: "inherit",
      });
      p.on("exit", (code) => res(code ?? 1));
    });
  const codes = await Promise.all(["p", "q", "r", "s"].map(run));
  assert.deepEqual(codes, [0, 0, 0, 0]);
  assert.equal(loadConfig().projects.length, 40);
});

test("lock de processo vivo nesta máquina não é roubado nem quando é antigo", () => {
  writeFileSync(lockPath(), JSON.stringify({ pid: process.pid, host: hostname(), nonce: "vivo" }));
  const old = (Date.now() - 120_000) / 1000;
  utimesSync(lockPath(), old, old);
  assert.throws(() => updateConfig(() => {}), /travado/);
  assert.equal(JSON.parse(readFileSync(lockPath(), "utf8")).nonce, "vivo");
  rmSync(lockPath());
});

test("um .break abandonado nunca é apagado por terceiros; o erro orienta a limpeza", () => {
  writeFileSync(lockPath(), JSON.stringify({ pid: 2 ** 22 + 54321, host: hostname(), nonce: "morto" }));
  writeFileSync(lockPath() + ".break", JSON.stringify({ pid: 2 ** 22 + 54322, host: hostname(), nonce: "rec" }));
  assert.throws(() => updateConfig(() => {}), /\.break/);
  assert.ok(existsSync(lockPath() + ".break"));
  rmSync(lockPath() + ".break");
  updateConfig((c) => void c.projects.push({ name: "z", path: "/z" }));
  assert.equal(existsSync(lockPath()), false);
});

test("lock sem dono legível nunca é recuperado sozinho", () => {
  writeFileSync(lockPath(), "");
  const old = (Date.now() - 120_000) / 1000;
  utimesSync(lockPath(), old, old);
  assert.throws(() => updateConfig(() => {}), /travado/);
  assert.ok(existsSync(lockPath()));
  rmSync(lockPath());
});

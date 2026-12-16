import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveCommand } from "./jsonrpc.js";

const win = process.platform === "win32";

test("resolveCommand (Windows): nome simples só vale pelo PATH absoluto", { skip: !win }, () => {
  const dir = mkdtempSync(join(tmpdir(), "agentrelay-path-"));
  try {
    const bin = join(dir, "bin");
    writeFileSync(join(dir, "fakecli.cmd"), "@echo off\r\n"); // na "pasta do projeto"
    // Não está no PATH: falha com ENOENT em vez de deixar o cmd.exe achar o da pasta atual.
    assert.throws(() => resolveCommand("fakecli", { PATH: `.;${bin}`, PATHEXT: ".CMD" }), { code: "ENOENT" });
    // No PATH absoluto: devolve o caminho completo.
    // (o Windows não diferencia maiúsculas: a extensão vem como está no PATHEXT)
    assert.equal(resolveCommand("fakecli", { PATH: dir, PATHEXT: ".CMD" }).toLowerCase(), join(dir, "fakecli.cmd").toLowerCase());
    // Caminho absoluto configurado continua valendo como está.
    const abs = join(dir, "fakecli.cmd");
    assert.equal(resolveCommand(abs, { PATH: "" }), abs);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("resolveCommand (fora do Windows): devolve o nome como está", { skip: win }, () => {
  assert.equal(resolveCommand("fakecli", { PATH: "" }), "fakecli");
});

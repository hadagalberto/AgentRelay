// Quem é dono de cada sessão quando várias contas gravam o histórico na mesma pasta.
//
// O Claude Desktop e o CLI gravam as transcrições em ~/.claude/projects mesmo quando
// estão logados em contas diferentes. A pasta, sozinha, não diz de qual conta é a sessão.
// A atribuição usa, nesta ordem:
//   1. sessões abertas pelo próprio AgentRelay (sabemos com que conta foram criadas);
//   2. a origem gravada na transcrição (`entrypoint`: "cli", "claude-desktop", "claude-vscode"...)
//      comparada com `sources` de cada conta;
//   3. a conta dona da pasta (a primeira, se houver mais de uma).

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { AccountConfig } from "./types.js";

/** Lembra com que conta o AgentRelay abriu cada sessão (id nativo → id da conta). */
export class OwnerStore {
  private map = new Map<string, string>();
  /** Última gravação falhou: a próxima chamada de `set` tenta de novo, mesmo sem mudança. */
  private dirty = false;

  constructor(private file?: string) {
    if (!file || !existsSync(file)) return;
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as unknown;
      const entries = raw && typeof raw === "object" && !Array.isArray(raw) ? Object.entries(raw) : null;
      if (!entries || entries.some(([, v]) => typeof v !== "string")) {
        // Não é um arquivo de vínculos (ex.: um config com esse nome): nunca sobrescreve.
        this.file = undefined;
        return;
      }
      for (const [k, v] of entries) this.map.set(k, v as string);
    } catch {
      // Não é JSON: pode ser qualquer arquivo do usuário, então também não sobrescreve.
      this.file = undefined;
    }
  }

  get(nativeId: string) {
    return this.map.get(nativeId);
  }

  set(nativeId: string, accountId: string) {
    if (this.map.get(nativeId) === accountId && !this.dirty) return;
    this.map.set(nativeId, accountId);
    if (!this.file) return;
    this.dirty = true;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      // Temporário com nome único e flag "wx": nunca sobrescreve um arquivo que já exista.
      const tmp = `${this.file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.map), null, 2), { mode: 0o600, flag: "wx" });
      renameSync(tmp, this.file);
      this.dirty = false;
    } catch {
      /* sem disco: a atribuição vale só até o bridge reiniciar */
    }
  }
}

/**
 * Compara pastas de perfil. Se as duas existem, compara a identidade real (dispositivo + inode),
 * o que acerta em qualquer disco, sensível a maiúsculas ou não. Se alguma ainda não existe,
 * ignora maiúsculas só no Windows/macOS.
 */
export function sameProfileDir(a: string, b: string, caseInsensitive = process.platform === "win32" || process.platform === "darwin") {
  const x = resolve(a);
  const y = resolve(b);
  if (x === y) return true;
  try {
    // bigint: no NTFS o identificador do arquivo pode passar de 2^53.
    const sa = statSync(x, { bigint: true });
    const sb = statSync(y, { bigint: true });
    return sa.dev === sb.dev && sa.ino === sb.ino;
  } catch {
    return caseInsensitive && x.toLowerCase() === y.toLowerCase();
  }
}

/**
 * Decide a conta de uma sessão achada em `dir`.
 * `dirOf` devolve a pasta efetiva de cada conta (ex.: ~/.claude quando profileDir é vazio).
 */
export function resolveOwner(
  accounts: AccountConfig[],
  dirOf: (a: AccountConfig) => string,
  dir: string,
  nativeId: string,
  source: string | undefined,
  owners: OwnerStore,
): AccountConfig | undefined {
  const known = owners.get(nativeId);
  const byId = known ? accounts.find((a) => a.id === known) : undefined;
  if (byId) return byId;

  const inDir = accounts.filter((a) => sameProfileDir(dirOf(a), dir));
  if (source) {
    const claims = accounts.filter((a) => a.sources?.includes(source));
    const match = claims.find((a) => inDir.includes(a)) ?? claims[0];
    if (match) return match;
  }
  // Sem regra para esta origem: fica com a conta da pasta que não restringe origens.
  return inDir.find((a) => !a.sources?.length) ?? inDir[0];
}

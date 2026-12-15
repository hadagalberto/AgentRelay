import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { TailscaleOptions } from "./remote.js";
import type { AccountConfig, PermissionMode, ProjectConfig } from "./types.js";

export interface BridgeConfig {
  host: string;
  port: number;
  /** Token que o app envia em cada conexão. Gerado no primeiro uso. */
  token: string;
  accounts: AccountConfig[];
  /** Pastas favoritas para abrir sessões novas pelo celular. */
  projects: ProjectConfig[];
  defaultPermissionMode: PermissionMode;
  /** Quantos eventos manter em memória por sessão. */
  maxEventsPerSession: number;
  /** Acesso remoto pelo Tailscale. */
  tailscale: TailscaleOptions;
}

/** Pasta de dados do AgentRelay: ~/.agentrelay (ou AGENTRELAY_HOME). */
export const DATA_DIR = resolve(process.env.AGENTRELAY_HOME ?? join(homedir(), ".agentrelay"));

/** Config em uso: --config, AGENTRELAY_CONFIG ou ~/.agentrelay/config.json. */
export let CONFIG_PATH = resolve(process.env.AGENTRELAY_CONFIG ?? join(DATA_DIR, "config.json"));

export function setConfigPath(p: string) {
  CONFIG_PATH = resolve(p);
}

export const ACCOUNT_COLORS = ["#D97757", "#5B9BF0", "#3FB97F", "#B98AF0", "#E5B341", "#E56B9B"];

export function defaultConfig(): BridgeConfig {
  return {
    host: "0.0.0.0",
    port: 8787,
    token: "",
    accounts: [],
    projects: [],
    defaultPermissionMode: "default",
    maxEventsPerSession: 2000,
    tailscale: { enabled: "auto", serve: false },
  };
}

export function expandHome(p: string | undefined): string | undefined {
  if (!p) return p;
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return resolve(homedir(), p.slice(2));
  return resolve(p);
}

export function configExists() {
  return existsSync(CONFIG_PATH);
}

/** Lê o config (sem criar nada). Caminhos com ~ são expandidos. */
export function loadConfig(): BridgeConfig {
  const base = defaultConfig();
  let cfg = base;
  if (existsSync(CONFIG_PATH)) {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    cfg = { ...base, ...raw, tailscale: { ...base.tailscale, ...(raw.tailscale ?? {}) } };
  }
  if (!cfg.token) cfg.token = randomBytes(24).toString("base64url");

  const ids = new Set<string>();
  for (const a of cfg.accounts) {
    if (!a.id || ids.has(a.id)) throw new Error(`Conta com id vazio ou repetido: "${a.id}" em ${CONFIG_PATH}`);
    ids.add(a.id);
    a.profileDir = expandHome(a.profileDir);
  }
  cfg.projects = cfg.projects.map((p) => ({ ...p, path: expandHome(p.path)! }));
  return cfg;
}

export function saveConfig(cfg: BridgeConfig) {
  // Se o config é um link simbólico, grava no arquivo apontado (o rename trocaria o link por um arquivo).
  const target = existsSync(CONFIG_PATH) ? realpathSync(CONFIG_PATH) : CONFIG_PATH;
  mkdirSync(dirname(target), { recursive: true });
  // Grava num temporário 0600 e troca com rename (atômico): uma interrupção nunca deixa o config truncado.
  // "wx" (O_EXCL) não segue symlink pré-criado; o sufixo aleatório evita colisão.
  const tmp = `${target}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try {
    if (process.platform !== "win32") fchmodSync(fd, 0o600);
    writeFileSync(fd, JSON.stringify(cfg, null, 2) + "\n", "utf8");
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw e;
  }
  closeSync(fd);
  renameSync(tmp, target);
}

/** Exclusão entre processos (start e pair simultâneos) por um arquivo .lock criado com O_EXCL. */
function withConfigLock<T>(fn: () => T): T {
  const lock = CONFIG_PATH + ".lock";
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      closeSync(openSync(lock, "wx", 0o600));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      // Lock abandonado por um processo que morreu: descarta depois de 10s.
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { force: true });
      } catch {
        /* sumiu entre as chamadas */
      }
      if (Date.now() > deadline) throw new Error(`Config travado por outro processo: ${lock}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

/**
 * Grava o config só se o arquivo não existe ou existe, é válido e ainda não tem token (primeiro uso).
 * Um arquivo ilegível (ex.: outra operação no meio da gravação) nunca é sobrescrito aqui.
 * Devolve o token em vigor: o salvo no arquivo, se outro processo já gravou um.
 */
export function persistTokenIfNew(cfg: BridgeConfig): string {
  return withConfigLock(() => {
    if (!existsSync(CONFIG_PATH)) {
      saveConfig(cfg);
      return cfg.token;
    }
    let stored: { token?: string };
    try {
      stored = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    } catch {
      return cfg.token;
    }
    if (stored.token) return stored.token;
    saveConfig(cfg);
    return cfg.token;
  });
}

export function rotateToken(cfg: BridgeConfig) {
  cfg.token = randomBytes(24).toString("base64url");
}

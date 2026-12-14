import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fchmodSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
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
  mkdirSync(dirname(CONFIG_PATH), { recursive: true });
  // Abre, restringe a 0600 (também se o arquivo já existia) e só então grava o token.
  const fd = openSync(CONFIG_PATH, "w", 0o600);
  try {
    if (process.platform !== "win32") fchmodSync(fd, 0o600);
    writeSync(fd, JSON.stringify(cfg, null, 2) + "\n", null, "utf8");
  } finally {
    closeSync(fd);
  }
}

/** Grava o config só se ele ainda não tem token salvo (primeiro uso). */
export function persistTokenIfNew(cfg: BridgeConfig) {
  let saved = "";
  try {
    saved = JSON.parse(readFileSync(CONFIG_PATH, "utf8")).token ?? "";
  } catch {
    /* ainda não existe */
  }
  if (!saved) saveConfig(cfg);
}

export function rotateToken(cfg: BridgeConfig) {
  cfg.token = randomBytes(24).toString("base64url");
}

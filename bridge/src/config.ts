import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { TailscaleOptions } from "./remote.js";
import type { AccountConfig, PermissionMode, ProjectConfig } from "./types.js";

export interface BridgeConfig {
  host: string;
  port: number;
  /** Token que o app envia em cada conexão. Gerado no primeiro start. */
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

export const CONFIG_PATH = resolve(process.env.AGENTRELAY_CONFIG ?? "config.json");

const defaults: BridgeConfig = {
  host: "0.0.0.0",
  port: 8787,
  token: "",
  accounts: [{ id: "principal", name: "Claude (principal)", provider: "claude", color: "#D97757" }],
  projects: [],
  defaultPermissionMode: "default",
  maxEventsPerSession: 2000,
  tailscale: { enabled: "auto", serve: false },
};

export function expandHome(p: string | undefined): string | undefined {
  if (!p) return p;
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return resolve(homedir(), p.slice(2));
  return resolve(p);
}

export function loadConfig(): BridgeConfig {
  let cfg: BridgeConfig = { ...defaults };
  if (existsSync(CONFIG_PATH)) {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    cfg = { ...defaults, ...raw, tailscale: { ...defaults.tailscale, ...(raw.tailscale ?? {}) } };
  }
  let changed = !existsSync(CONFIG_PATH);
  if (!cfg.token) {
    cfg.token = randomBytes(24).toString("base64url");
    changed = true;
  }
  if (changed) saveConfig(cfg);

  const ids = new Set<string>();
  for (const a of cfg.accounts) {
    if (!a.id || ids.has(a.id)) throw new Error(`Conta com id vazio ou repetido: "${a.id}"`);
    ids.add(a.id);
    a.profileDir = expandHome(a.profileDir);
  }
  cfg.projects = cfg.projects.map((p) => ({ ...p, path: expandHome(p.path)! }));
  return cfg;
}

export function saveConfig(cfg: BridgeConfig) {
  writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + "\n", "utf8");
}

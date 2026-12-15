import { randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  linkSync,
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
import { homedir, hostname } from "node:os";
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

/** Lê e valida o config; `hadToken` diz se o token veio do arquivo (false = gerado agora). */
function readConfig(): { cfg: BridgeConfig; hadToken: boolean } {
  const base = defaultConfig();
  let cfg = base;
  if (existsSync(CONFIG_PATH)) {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
    cfg = { ...base, ...raw, tailscale: { ...base.tailscale, ...(raw.tailscale ?? {}) } };
  }
  const hadToken = !!cfg.token;
  if (!hadToken) cfg.token = randomBytes(24).toString("base64url");

  const ids = new Set<string>();
  for (const a of cfg.accounts) {
    if (!a.id || ids.has(a.id)) throw new Error(`Conta com id vazio ou repetido: "${a.id}" em ${CONFIG_PATH}`);
    ids.add(a.id);
    a.profileDir = expandHome(a.profileDir);
  }
  cfg.projects = cfg.projects.map((p) => ({ ...p, path: expandHome(p.path)! }));
  return { cfg, hadToken };
}

/** Lê o config (sem criar nada). Caminhos com ~ são expandidos. Só para leitura: para gravar, use updateConfig. */
export function loadConfig(): BridgeConfig {
  return readConfig().cfg;
}

function writeConfigFile(cfg: BridgeConfig) {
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

// ---------------------------------------------------------------------------
// Lock entre processos (start, pair, setup e comandos de conta podem rodar ao mesmo tempo).
//
// O arquivo config.json.lock é criado com O_EXCL e guarda o dono: pid, máquina e um nonce.
//  - Só quem tem o nonce apaga o lock ou grava o config (posse verificável).
//  - Um lock abandonado (processo morto nesta máquina, ou mais velho que LOCK_STALE_MS) é
//    recuperado com rename para um nome único: só um processo vence o rename, e ele confere
//    que levou exatamente o lock velho que viu. Se levou um lock novo de outro processo, devolve.

/** Idade a partir da qual um lock é tido como abandonado mesmo com o processo vivo (ou em outra máquina). */
export const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 5_000;

interface LockOwner {
  pid: number;
  host: string;
  nonce: string;
}

export function lockPath() {
  return CONFIG_PATH + ".lock";
}

function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function pidAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

function parseOwner(raw: string): LockOwner | undefined {
  try {
    const o = JSON.parse(raw);
    if (typeof o?.pid === "number" && typeof o?.host === "string" && typeof o?.nonce === "string") return o;
  } catch {
    /* lock vazio (recém-criado) ou de uma versão antiga */
  }
  return undefined;
}

function tryCreateLock(lock: string, me: LockOwner): boolean {
  let fd: number;
  try {
    fd = openSync(lock, "wx", 0o600);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  }
  try {
    writeFileSync(fd, JSON.stringify(me), "utf8");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return true;
}

/** Tenta recuperar um lock abandonado. Nunca apaga um lock que não seja exatamente o observado. */
function reclaimIfStale(lock: string) {
  let raw: string;
  let ino: number;
  let mtimeMs: number;
  try {
    const st = statSync(lock);
    ino = st.ino;
    mtimeMs = st.mtimeMs;
    raw = readFileSync(lock, "utf8");
  } catch {
    return; // sumiu entre as chamadas
  }
  const owner = parseOwner(raw);
  const dead = owner !== undefined && owner.host === hostname() && !pidAlive(owner.pid);
  if (!dead && Date.now() - mtimeMs <= LOCK_STALE_MS) return;

  const grave = `${lock}.${process.pid}.${randomBytes(6).toString("hex")}.stale`;
  try {
    renameSync(lock, grave);
  } catch {
    return; // outro processo recuperou primeiro
  }
  let same = false;
  try {
    same = statSync(grave).ino === ino && readFileSync(grave, "utf8") === raw;
  } catch {
    /* trata como diferente */
  }
  if (!same) {
    // Levamos o lock novo de outro processo: devolve (link falha se alguém já ocupou a vaga).
    try {
      linkSync(grave, lock);
    } catch {
      /* o dono vai notar a perda ao conferir a posse antes de gravar */
    }
  }
  rmSync(grave, { force: true });
}

function ownsLock(lock: string, me: LockOwner) {
  try {
    return parseOwner(readFileSync(lock, "utf8"))?.nonce === me.nonce;
  } catch {
    return false;
  }
}

/** Exclusão entre processos para ler-modificar-gravar o config. */
function withConfigLock<T>(fn: (save: (cfg: BridgeConfig) => void) => T): T {
  const lock = lockPath();
  mkdirSync(dirname(lock), { recursive: true });
  const me: LockOwner = { pid: process.pid, host: hostname(), nonce: randomBytes(12).toString("hex") };
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (!tryCreateLock(lock, me)) {
    reclaimIfStale(lock);
    if (Date.now() > deadline) throw new Error(`Config travado por outro processo: ${lock}`);
    sleepSync(50);
  }
  const save = (cfg: BridgeConfig) => {
    if (!ownsLock(lock, me)) throw new Error(`Perdi o lock do config (${lock}); nada foi gravado. Tente de novo.`);
    writeConfigFile(cfg);
  };
  try {
    return fn(save);
  } finally {
    if (ownsLock(lock, me)) rmSync(lock, { force: true });
  }
}

/**
 * Lê o config de novo dentro do lock, aplica `mutate` e grava. Toda gravação passa por aqui,
 * para uma operação nunca desfazer a outra. `mutate` pode devolver false para não gravar.
 * Devolve o config como ficou no arquivo.
 */
export function updateConfig(mutate: (cfg: BridgeConfig) => void | boolean): BridgeConfig {
  return withConfigLock((save) => {
    const { cfg } = readConfig();
    if (mutate(cfg) !== false) save(cfg);
    return cfg;
  });
}

/**
 * Lê o config uma vez só (token e contas da mesma leitura). No primeiro uso, grava o token gerado.
 * Um token gravado por outro processo nunca é trocado: a leitura acontece dentro do lock.
 */
export function loadConfigWithToken(): BridgeConfig {
  return withConfigLock((save) => {
    const { cfg, hadToken } = readConfig();
    if (!hadToken) save(cfg);
    return cfg;
  });
}

export function rotateToken(cfg: BridgeConfig) {
  cfg.token = randomBytes(24).toString("base64url");
}

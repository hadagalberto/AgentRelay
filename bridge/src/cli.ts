#!/usr/bin/env node
// CLI do AgentRelay. `agentrelay` sem argumentos faz o setup na primeira vez e
// depois só inicia o servidor.
import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CHANNEL_NAME, runChannel } from "./channel.js";
import { createInterface } from "node:readline/promises";
import {
  ACCOUNT_COLORS,
  CONFIG_PATH,
  DATA_DIR,
  configExists,
  expandCommand,
  expandHome,
  loadConfig,
  loadConfigWithToken,
  rotateToken,
  setConfigPath,
  updateConfig,
  type BridgeConfig,
} from "./config.js";
import { ANTIGRAVITY, OPENCODE, acpEnv } from "./providers/acp.js";
import { claudeEnv, claudeProfileDir, readTranscriptSource } from "./providers/claude.js";
import { codexEnv } from "./providers/codex.js";
import { cliEnv, resolveCommand, shellQuote } from "./providers/jsonrpc.js";
import { discoverEndpoints, tailscaleServeActive, tailscaleStatus } from "./remote.js";
import { printPairing, startServer, VERSION } from "./server.js";
import type { AccountConfig } from "./types.js";

const isWin = process.platform === "win32";
const c = {
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  green: (s: string) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s: string) => `\x1b[33m${s}\x1b[0m`,
  red: (s: string) => `\x1b[31m${s}\x1b[0m`,
  cyan: (s: string) => `\x1b[36m${s}\x1b[0m`,
};

// ---------------------------------------------------------------------------
// Argumentos: posicionais + --flag valor / --flag

// Tudo depois de "--" vai direto para o programa chamado (ex.: agentrelay claude -- --model opus).
const rawArgs = process.argv.slice(2);
const dashDash = rawArgs.indexOf("--");
const argv = dashDash >= 0 ? rawArgs.slice(0, dashDash) : rawArgs;
const passthrough = dashDash >= 0 ? rawArgs.slice(dashDash + 1) : [];
const flags: Record<string, string | true> = {};
const pos: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const [k, v] = a.slice(2).split("=", 2);
    if (v !== undefined) flags[k] = v;
    else if (argv[i + 1] && !argv[i + 1].startsWith("-")) flags[k] = argv[++i];
    else flags[k] = true;
  } else if (a === "-h") flags.help = true;
  else if (a === "-v") flags.version = true;
  else pos.push(a);
}
if (typeof flags.config === "string") setConfigPath(flags.config);
const str = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);

// ---------------------------------------------------------------------------
// Utilidades

let rl: ReturnType<typeof createInterface> | undefined;
async function ask(q: string, def = ""): Promise<string> {
  rl ??= createInterface({ input: process.stdin, output: process.stdout });
  const a = (await rl.question(`${q}${def ? c.dim(` (${def})`) : ""}: `)).trim();
  return a || def;
}
async function confirm(q: string, def = true): Promise<boolean> {
  const a = (await ask(`${q} ${def ? "[S/n]" : "[s/N]"}`)).toLowerCase();
  return a ? a.startsWith("s") || a.startsWith("y") : def;
}
function closePrompt() {
  rl?.close();
  rl = undefined;
}

/** O que muda de um CLI para outro: comando, login, pasta de perfil e como instalar. */
interface ProviderCli {
  label: string;
  command: string;
  install: string;
  loginArgs: string[];
  /** Prefixo das pastas de perfil extras (~/.claude-<id>); sem prefixo = não há pasta por conta. */
  dirPrefix?: string;
  /** Pasta padrão, só para mostrar. */
  defaultDir: string;
  env(a: AccountConfig): Record<string, string>;
}

const PROVIDERS: Record<string, ProviderCli> = {
  claude: {
    label: "Claude Code",
    command: "claude",
    install: "https://code.claude.com/docs/en/setup",
    loginArgs: ["auth", "login"],
    dirPrefix: ".claude",
    defaultDir: "~/.claude",
    env: claudeEnv,
  },
  codex: {
    label: "Codex",
    command: "codex",
    install: "npm i -g @openai/codex",
    loginArgs: ["login"],
    dirPrefix: ".codex",
    defaultDir: "~/.codex",
    env: codexEnv,
  },
  opencode: {
    label: "opencode",
    command: "opencode",
    install: "npm i -g opencode-ai",
    loginArgs: ["auth", "login"],
    dirPrefix: ".opencode",
    defaultDir: "~/.local/share/opencode",
    env: (a) => acpEnv(OPENCODE, a),
  },
  antigravity: {
    label: "Antigravity CLI",
    command: "agy",
    install: "https://antigravity.google/docs/cli/install",
    loginArgs: ["login"],
    defaultDir: "(chaveiro do sistema)",
    env: (a) => acpEnv(ANTIGRAVITY, a),
  },
};

/** Só os providers conhecidos (nada herdado de Object.prototype, como "toString"). */
function knownProvider(kind: string): ProviderCli | undefined {
  return Object.hasOwn(PROVIDERS, kind) ? PROVIDERS[kind] : undefined;
}

function providerCli(kind: string): ProviderCli {
  const p = knownProvider(kind);
  if (!p) fail(`Provider desconhecido: "${kind}". Use: ${Object.keys(PROVIDERS).join(", ")}.`);
  return p;
}

function cmdOf(a: AccountConfig) {
  return a.command || providerCli(a.provider).command;
}

/** Como `spawnSync`/`spawn` com shell no Windows: comando resolvido pelo PATH e argumentos entre aspas. */
function cliArgs(command: string, args: string[], env?: Record<string, string>) {
  return [shellQuote(resolveCommand(command, env ?? process.env)), args.map(shellQuote)] as const;
}

/** Roda o CLI e espera. Um comando que não está no PATH vira um resultado com erro ENOENT. */
function runCli(command: string, args: string[], env?: Record<string, string>): SpawnSyncReturns<string> {
  let resolved: readonly [string, string[]];
  try {
    resolved = cliArgs(command, args, env);
  } catch (e) {
    return { pid: 0, output: [], status: null, signal: null, stdout: "", stderr: "", error: e as Error };
  }
  return spawnSync(resolved[0], resolved[1], { env, encoding: "utf8", shell: isWin, timeout: 30_000 });
}

function hasCli(command: string): boolean {
  // Sem chaves de API no ambiente: a sondagem não precisa delas.
  return runCli(command, ["--version"], cliEnv({})).status === 0;
}

function hasClaude(): boolean {
  return hasCli("claude");
}

interface AuthInfo {
  loggedIn: boolean;
  email?: string;
  plan?: string;
  method?: string;
  /** Não deu para confirmar (ex.: CLI sem comando de status conhecido). */
  unknown?: boolean;
  /** O executável do CLI não foi encontrado. */
  missing?: boolean;
}

function cliMissing(r: ReturnType<typeof spawnSync>) {
  return (
    (r.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT" ||
    /not recognized|não é reconhecido|command not found/i.test(String(r.stderr ?? ""))
  );
}

function authStatus(account: AccountConfig): AuthInfo {
  const cli = providerCli(account.provider);
  const env = cli.env(account);
  const run = (args: string[]) => runCli(cmdOf(account), args, env);
  switch (account.provider) {
    case "claude": {
      const r = run(["auth", "status", "--json"]);
      if (cliMissing(r)) return { loggedIn: false, missing: true };
      try {
        const j = JSON.parse(r.stdout);
        return {
          loggedIn: !!j.loggedIn,
          email: j.email ?? j.account?.email ?? j.emailAddress,
          plan: j.subscriptionType ?? j.plan,
          method: j.authMethod,
        };
      } catch {
        return { loggedIn: false };
      }
    }
    case "codex": {
      const r = run(["login", "status"]);
      if (cliMissing(r)) return { loggedIn: false, missing: true };
      if (r.error) return { loggedIn: false };
      const line = `${r.stdout ?? ""}\n${r.stderr ?? ""}`
        .split("\n")
        .map((l) => l.trim())
        .find((l) => /logged in/i.test(l));
      return { loggedIn: r.status === 0, method: r.status === 0 ? line?.replace(/^logged in (using|with)\s*/i, "") : undefined };
    }
    case "opencode": {
      // `opencode auth list` só formata este arquivo; ler direto evita depender do texto.
      const base = account.profileDir ?? process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share");
      try {
        const keys = Object.keys(JSON.parse(readFileSync(join(base, "opencode", "auth.json"), "utf8")));
        return { loggedIn: keys.length > 0, method: keys.join(", ") || undefined };
      } catch {
        return { loggedIn: false };
      }
    }
    default: {
      const r = run(["login", "--status"]);
      if (cliMissing(r)) return { loggedIn: false, missing: true };
      if (r.error) return { loggedIn: false };
      const out = `${r.stdout ?? ""}`.trim().split("\n")[0];
      return { loggedIn: r.status === 0 && !/not|não/i.test(out), unknown: r.status !== 0 && !out, method: out || undefined };
    }
  }
}

function describeAuth(a: AuthInfo) {
  if (a.missing) return c.yellow("CLI não encontrado (instale ou use --command)");
  if (a.unknown) return c.dim("(login não verificado)");
  if (!a.loggedIn) return c.red("não logada");
  return c.green(
    `logada${a.email ? ` como ${a.email}` : ""}${a.plan ? ` (${a.plan})` : ""}${!a.email && a.method ? ` (${a.method})` : ""}`,
  );
}

function login(account: AccountConfig): Promise<number> {
  const cli = providerCli(account.provider);
  if (account.profileDir) mkdirSync(account.profileDir, { recursive: true });
  console.log(c.cyan(`\nAbrindo o login da conta "${account.name}" (${cli.label})…`));
  return new Promise((res) => {
    const env = cli.env(account);
    const failed = (e: Error) => {
      console.log(c.red(`Não consegui abrir \`${cmdOf(account)}\`: ${e.message}. Instale com: ${cli.install}`));
      res(1);
    };
    let cmd: string, args: string[];
    try {
      [cmd, args] = cliArgs(cmdOf(account), cli.loginArgs, env);
    } catch (e) {
      return failed(e as Error);
    }
    const child = spawn(cmd, args, { env, stdio: "inherit", shell: isWin });
    child.on("error", failed);
    child.on("exit", (code) => res(code ?? 0));
  });
}

/** Pasta de perfil de uma conta extra: ~/.claude-<id>, ~/.codex-<id>... */
function extraDir(provider: string, id: string) {
  const prefix = providerCli(provider).dirPrefix;
  return prefix ? join(homedir(), `${prefix}-${id}`) : undefined;
}

function displayDir(a: AccountConfig) {
  return a.profileDir ?? providerCli(a.provider).defaultDir;
}

/** Perfis do Claude Code que já existem: ~/.claude e ~/.claude-* (e CLAUDE_CONFIG_DIR). */
function discoverProfiles(): string[] {
  const home = homedir();
  const out = new Set<string>();
  if (existsSync(join(home, ".claude"))) out.add("");
  try {
    for (const name of readdirSync(home)) {
      if (!/^\.claude[-_.]/.test(name) || name === ".claude.json") continue;
      const p = join(home, name);
      try {
        if (statSync(p).isDirectory()) out.add(p);
      } catch {
        /* ignora */
      }
    }
  } catch {
    /* ignora */
  }
  if (process.env.CLAUDE_CONFIG_DIR) out.add(resolve(process.env.CLAUDE_CONFIG_DIR));
  return [...out];
}

function slug(s: string) {
  return (
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "conta"
  );
}

function uniqueId(cfg: BridgeConfig, base: string) {
  let id = slug(base);
  let n = 2;
  while (cfg.accounts.some((a) => a.id === id)) id = `${slug(base)}-${n++}`;
  return id;
}

function nextColor(cfg: BridgeConfig) {
  return ACCOUNT_COLORS[cfg.accounts.length % ACCOUNT_COLORS.length];
}

/**
 * Grava uma conta nova relendo o config dentro do lock. Devolve o config gravado; a conta só
 * entrou se `saved.accounts.includes(acc)`.
 *  - `dedupDir` (só no setup, que descobre pastas): se outro processo já cadastrou a mesma pasta,
 *    mantém o cadastro de lá. No `account add` a pasta não identifica a conta: várias contas podem
 *    dividir a mesma pasta, separadas pelas origens (`sources`).
 *  - Se o ID foi tomado nesse meio-tempo, escolhe outro (ou falha, se o ID foi pedido explicitamente).
 */
// Dentro de updateConfig, erros são lançados (nunca process.exit), para o lock ser liberado.
function persistAccount(
  acc: AccountConfig,
  opts: { explicitId?: boolean; dedupDir?: boolean; autoDir?: boolean } = {},
): BridgeConfig {
  return updateConfig((f) => {
    // Pasta gerada automaticamente (~/.claude-<id>) acompanha o ID final, escolhido aqui dentro do lock.
    if (opts.autoDir && f.accounts.some((a) => a.id === acc.id)) {
      acc.id = uniqueId(f, acc.id);
      acc.profileDir = extraDir(acc.provider, acc.id);
    }
    // Provider sem pasta por conta (Antigravity): o login é um só por computador. Revalida aqui,
    // com o config relido, porque outro processo pode ter cadastrado uma enquanto este perguntava o nome.
    const other = !providerCli(acc.provider).dirPrefix && f.accounts.find((a) => a.provider === acc.provider);
    if (other && opts.dedupDir) return false; // setup: mantém o cadastro que já existe
    if (other)
      throw new Error(
        `Já existe uma conta do ${providerCli(acc.provider).label} ("${other.id}"): o login dele é um só por computador.`,
      );
    if (
      opts.dedupDir &&
      f.accounts.some((a) => a.provider === acc.provider && sameDir(a.profileDir, acc.profileDir, acc.provider))
    )
      return false;
    if (f.accounts.some((a) => a.id === acc.id)) {
      if (opts.explicitId) throw new Error(`Já existe uma conta com o ID "${acc.id}".`);
      acc.id = uniqueId(f, acc.id);
    }
    f.accounts.push(acc);
  });
}

/** Pasta que o CLI usa quando a conta não define uma. */
function defaultProfileDir(provider: string) {
  if (provider === "codex") return process.env.CODEX_HOME ?? join(homedir(), ".codex");
  if (provider === "opencode") return process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share");
  if (provider === "claude") return join(homedir(), ".claude");
  return "";
}

/** Mesma pasta de perfil (vazio = a pasta padrão do CLI). */
function sameDir(a?: string, b?: string, provider = "claude") {
  const norm = (p?: string) => {
    const full = p || defaultProfileDir(provider);
    return full ? resolve(full).toLowerCase() : "";
  };
  return norm(a) === norm(b);
}

// ---------------------------------------------------------------------------
// Comandos

async function setup() {
  console.log(c.bold(`\nAgentRelay v${VERSION} · configuração\n`));
  const cfg = loadConfig();
  // Instalado no PATH, ou já cadastrado com um executável próprio (--command).
  const others = (["codex", "opencode", "antigravity"] as const).filter(
    (k) => hasCli(PROVIDERS[k].command) || cfg.accounts.some((a) => a.provider === k && a.command && hasCli(a.command)),
  );
  const claudeOk = hasClaude();
  if (!claudeOk && !others.length) {
    console.log(c.red("Não encontrei nenhum agente de código instalado. Instale um deles e rode de novo:"));
    for (const p of Object.values(PROVIDERS)) console.log(`  ${p.label}: ${p.install}`);
    console.log();
    process.exit(1);
  }

  // 1. Contas que já existem no PC
  const offered = new Set<string>(); // contas cujo login já foi oferecido nesta execução
  console.log(c.bold("1. Contas do Claude Code"));
  if (!claudeOk) console.log(c.dim(`   Claude Code não instalado (${PROVIDERS.claude.install}); pulando.`));
  else await setupClaude(cfg, offered);

  // 1b. Outros agentes (Codex, opencode, Antigravity) que já estão instalados
  if (others.length) {
    console.log(c.bold("\n1b. Outros agentes"));
    for (const kind of others) await setupOther(cfg, kind);
  }

  await setupRest(cfg);
}

/** Oferece a conta padrão de um CLI instalado que ainda não tem conta no AgentRelay. */
async function setupOther(cfg: BridgeConfig, kind: string) {
  const cli = PROVIDERS[kind];
  const mine = cfg.accounts.filter((a) => a.provider === kind);
  if (mine.length) {
    for (const a of mine) {
      const auth = authStatus(a);
      console.log(`   • ${a.name} [${cli.label}] ${c.dim(displayDir(a))}: ${describeAuth(auth)}`);
      // Conta salva num setup interrompido antes do login: oferece concluir.
      if (!auth.loggedIn && !auth.unknown && !auth.missing && (await confirm("     Fazer login agora?", true))) {
        closePrompt();
        await login(a);
      }
    }
    return;
  }
  const probe: AccountConfig = { id: "_", name: "_", provider: kind };
  const auth = authStatus(probe);
  console.log(`   Encontrei o ${c.cyan(cli.label)}: ${describeAuth(auth)}`);
  if (!(await confirm(`   Adicionar o ${cli.label}?`, auth.loggedIn))) return;
  const name = await ask("   Nome para mostrar no app", cli.label);
  const acc: AccountConfig = { id: uniqueId(cfg, kind), name, provider: kind, color: nextColor(cfg) };
  const saved = persistAccount(acc, { dedupDir: true });
  cfg.accounts = saved.accounts;
  if (!saved.accounts.includes(acc)) return;
  if (!auth.loggedIn && (await confirm("   Fazer login agora?", true))) {
    closePrompt();
    await login(acc);
  }
}

async function setupClaude(cfg: BridgeConfig, offered: Set<string>) {
  for (const dir of discoverProfiles()) {
    const profileDir = dir || undefined;
    if (cfg.accounts.some((a) => a.provider === "claude" && sameDir(a.profileDir, profileDir))) continue;
    const probe: AccountConfig = { id: "_", name: "_", provider: "claude", profileDir };
    const auth = authStatus(probe);
    const label = profileDir ?? join(homedir(), ".claude");
    console.log(`   Encontrei ${c.cyan(label)}: ${describeAuth(auth)}`);
    if (!(await confirm("   Adicionar esta conta?", auth.loggedIn))) continue;
    const suggested =
      auth.email?.split("@")[0] ?? (profileDir ? basename(profileDir).replace(/^\.claude[-_.]?/, "") : "principal");
    const name = await ask("   Nome para mostrar no app", suggested ? `Claude ${suggested}` : "Claude");
    const acc: AccountConfig = {
      id: uniqueId(cfg, suggested || name),
      name,
      provider: "claude",
      profileDir,
      color: nextColor(cfg),
    };
    // Reconcilia com o que ficou gravado antes de anunciar a conta ou abrir o login.
    const saved = persistAccount(acc, { dedupDir: true });
    cfg.accounts = saved.accounts;
    if (!saved.accounts.includes(acc)) {
      console.log(c.yellow("   Outro comando cadastrou esta pasta agora há pouco; mantendo o cadastro dele."));
      continue;
    }
    if (!auth.loggedIn) offered.add(acc.id);
    if (!auth.loggedIn && (await confirm("   Fazer login agora?", true))) {
      closePrompt();
      await login(acc);
    }
  }
  for (const a of cfg.accounts.filter((x) => x.provider === "claude")) console.log(`   • ${a.name} ${c.dim(displayDir(a))}`);
  // Conta salva num setup anterior que foi interrompido antes do login: oferece o login de novo.
  for (const a of cfg.accounts) {
    if (a.provider !== "claude" || offered.has(a.id) || authStatus(a).loggedIn) continue;
    if (await confirm(`   ${a.name} ainda não fez login. Fazer agora?`, true)) {
      closePrompt();
      await login(a);
    }
  }

  while (
    await confirm(
      cfg.accounts.length ? "   Adicionar outra conta (novo login)?" : "   Adicionar uma conta?",
      !cfg.accounts.length,
    )
  ) {
    const name = await ask("   Nome da conta", `Claude ${cfg.accounts.length + 1}`);
    const id = uniqueId(cfg, name.replace(/^claude\s*/i, "") || name);
    const profileDir = extraDir("claude", id);
    const acc: AccountConfig = { id, name, provider: "claude", profileDir, color: nextColor(cfg) };
    const saved = persistAccount(acc, { dedupDir: true, autoDir: true });
    cfg.accounts = saved.accounts;
    if (!saved.accounts.includes(acc)) {
      console.log(c.yellow(`   ${acc.profileDir} acabou de ser cadastrada por outro comando; pulei esta conta.`));
      continue;
    }
    closePrompt();
    await login(acc);
  }
}

async function setupRest(cfg: BridgeConfig) {
  // 2. Acesso remoto
  console.log(c.bold("\n2. Acesso remoto"));
  let serve: boolean | undefined;
  const ts = await tailscaleStatus();
  if (ts?.Self && cfg.tailscale.enabled === false) {
    console.log(c.yellow("   Tailscale desativado no config (tailscale.enabled = false); mantendo assim."));
  } else if (ts?.Self) {
    console.log(`   Tailscale ligado: ${c.green(ts.Self.DNSName?.replace(/\.$/, "") ?? "ok")}`);
    serve = await confirm(
      "   Usar HTTPS pela tailnet (tailscale serve)? Precisa do HTTPS ligado na tailnet",
      cfg.tailscale.serve,
    );
  } else {
    console.log(c.yellow("   Tailscale não encontrado. O app vai funcionar só na mesma rede Wi-Fi."));
    console.log(
      c.dim(
        "   Para acessar de qualquer lugar, instale em https://tailscale.com/download (PC e celular) e rode o setup de novo.",
      ),
    );
  }

  // 3. Pastas favoritas
  console.log(c.bold("\n3. Pastas de projetos (atalhos no app)"));
  const newProjects: { name: string; path: string }[] = [];
  for (;;) {
    const p = await ask("   Caminho de uma pasta (Enter para pular)");
    if (!p) break;
    const full = expandHome(p)!;
    if (!existsSync(full)) {
      console.log(c.red(`   ${full} não existe.`));
      continue;
    }
    if (!cfg.projects.some((x) => x.path === full) && !newProjects.some((x) => x.path === full))
      newProjects.push({ name: basename(full) || full, path: full });
  }

  // Grava só o que mudou nesta etapa, sobre o config relido (outro comando pode ter mexido nele).
  updateConfig((f) => {
    if (serve !== undefined) f.tailscale.serve = serve;
    for (const p of newProjects) if (!f.projects.some((x) => x.path === p.path)) f.projects.push(p);
  });
  console.log(c.green(`\nPronto! Configuração salva em ${CONFIG_PATH}`));
  const start = await confirm("\nIniciar o AgentRelay agora?", true);
  closePrompt();
  if (start) {
    const fresh = loadConfigWithToken();
    applyServerFlags(fresh);
    startServer(fresh);
  } else console.log(`Para iniciar depois: ${c.bold("agentrelay start")}\n`);
}

async function accounts() {
  const cfg = loadConfig();
  if (!cfg.accounts.length) return console.log("Nenhuma conta. Rode: agentrelay setup");
  for (const a of cfg.accounts) {
    const known = !!knownProvider(a.provider);
    const auth = known ? describeAuth(authStatus(a)) : c.dim("(provider desconhecido)");
    const src = a.sources?.length ? `  origens: ${a.sources.join(", ")}` : "";
    const dir = known ? displayDir(a) : (a.profileDir ?? "");
    console.log(`• ${c.bold(a.id)}  ${a.name} [${a.provider}]  ${c.dim(dir)}${src}\n    ${auth}`);
  }
}

async function accountAdd() {
  const cfg = loadConfig();
  const provider = str("provider") ?? "claude";
  const cli = providerCli(provider);
  const sameKind = cfg.accounts.filter((a) => a.provider === provider);
  const name = pos[2] ?? str("name") ?? (await ask("Nome da conta", `${cli.label} ${sameKind.length + 1}`));
  const explicitId = flags.id === undefined ? undefined : (str("id") ?? "");
  if (explicitId !== undefined) {
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(explicitId)) fail(`ID inválido: "${explicitId}". Use letras, números, - ou _.`);
    if (cfg.accounts.some((a) => a.id === explicitId)) fail(`Já existe uma conta com o ID "${explicitId}".`);
  }
  const prefix = new RegExp(`^(${provider}|${cli.label})\\s*`, "i");
  const id = explicitId ?? uniqueId(cfg, name.replace(prefix, "") || name);
  if (!cli.dirPrefix && str("dir"))
    fail(`O ${cli.label} não tem pasta por conta: o login fica no chaveiro do sistema, um por computador.`);
  if (!cli.dirPrefix && sameKind.length)
    fail(`Já existe uma conta do ${cli.label} ("${sameKind[0].id}"): o login dele é um só por computador.`);
  if (provider === "claude" && str("command"))
    fail("--command ainda não vale para o Claude Code: o bridge usa o Claude Agent SDK, que traz o próprio CLI.");
  // Claude: sem --dir, cada conta nova ganha a própria pasta (o setup já cuida da ~/.claude).
  // Codex/opencode: a primeira conta usa a pasta padrão do CLI, onde o login já costuma estar.
  const useDefault =
    !!flags.default ||
    !cli.dirPrefix ||
    (provider !== "claude" && !str("dir") && !sameKind.some((a) => sameDir(a.profileDir, undefined, provider)));
  const profileDir = useDefault ? undefined : (expandHome(str("dir")) ?? extraDir(provider, id));
  const acc: AccountConfig = { id, name, provider, profileDir, color: nextColor(cfg) };
  if (str("command")) acc.command = expandCommand(str("command"));
  const sources = parseSources(str("sources") ?? str("source"));
  if (sources?.length) acc.sources = sources;
  const autoDir = !useDefault && !str("dir");
  persistAccount(acc, { explicitId: explicitId !== undefined, autoDir: autoDir && explicitId === undefined });
  console.log(c.green(`Conta "${name}" (${acc.id}, ${cli.label}) adicionada usando ${displayDir(acc)}.`));
  if (!hasCli(cmdOf(acc))) {
    console.log(c.yellow(`Não achei o comando \`${cmdOf(acc)}\`. Instale com: ${cli.install}`));
    console.log(c.dim("Ou informe o caminho do executável com --command <caminho>."));
    return closePrompt();
  }
  const auth = authStatus(acc);
  if (!auth.loggedIn && !auth.unknown) {
    const go = flags["no-login"] ? false : await confirm("Fazer login agora?", true);
    closePrompt();
    if (go) process.exit(await login(acc));
  }
  closePrompt();
}

/** "cli, claude-desktop" → ["cli", "claude-desktop"]; "nenhuma"/"none" → []. */
function parseSources(v: string | undefined): string[] | undefined {
  if (v === undefined) return undefined;
  if (/^(none|nenhuma|-)$/i.test(v.trim())) return [];
  return [
    ...new Set(
      v
        .split(/[\s,]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
}

/** Quantas sessões de cada origem existem em cada pasta de perfil (ajuda a escolher as origens). */
function sourceStats(cfg: BridgeConfig) {
  const dirs = new Map<string, Map<string, number>>();
  for (const a of cfg.accounts.filter((x) => x.provider === "claude")) {
    const dir = claudeProfileDir(a);
    if ([...dirs.keys()].some((d) => sameDir(d, dir))) continue;
    const counts = new Map<string, number>();
    const root = join(dir, "projects");
    let folders: string[] = [];
    try {
      folders = readdirSync(root);
    } catch {
      /* pasta sem histórico */
    }
    for (const f of folders) {
      let files: string[] = [];
      try {
        files = readdirSync(join(root, f)).filter((x) => x.endsWith(".jsonl"));
      } catch {
        continue;
      }
      for (const file of files) {
        const src = readTranscriptSource(join(root, f, file)) ?? "desconhecida";
        counts.set(src, (counts.get(src) ?? 0) + 1);
      }
    }
    dirs.set(dir, counts);
  }
  return dirs;
}

function accountSources() {
  const cfg = loadConfig();
  const id = pos[2];
  const a = cfg.accounts.find((x) => x.id === id);
  if (!a) {
    if (id) fail(`Conta "${id}" não existe.`);
    console.log(c.bold("Sessões no histórico por origem:"));
    for (const [dir, counts] of sourceStats(cfg)) {
      const list = [...counts].map(([k, n]) => `${k} (${n})`).join(", ") || "nenhuma sessão";
      console.log(`  ${dir}: ${list}`);
    }
    console.log(`\nUse: agentrelay account sources <id> cli,claude-desktop   (ou "nenhuma" para limpar)`);
    return;
  }
  const list = parseSources(pos.slice(3).join(",") || undefined);
  if (list === undefined) {
    console.log(`${a.id}: ${a.sources?.length ? a.sources.join(", ") : "(sessões da própria pasta)"}`);
    return;
  }
  updateConfig((f) => {
    // Confere que ainda é a mesma conta (o ID pode ter sido removido e reaproveitado nesse meio-tempo).
    const cur = f.accounts.find((x) => x.id === a.id);
    if (!cur || cur.provider !== a.provider || cur.profileDir !== a.profileDir)
      throw new Error(`A conta "${a.id}" mudou ou foi removida enquanto o comando rodava. Rode de novo.`);
    if (list.length) cur.sources = list;
    else delete cur.sources;
  });
  console.log(c.green(`Conta "${a.id}": ${list.length ? `sessões de ${list.join(", ")}` : "sessões da própria pasta"}.`));
  console.log(c.dim("Reinicie o agentrelay para aplicar."));
}

function accountRemove() {
  const id = pos[2];
  updateConfig((f) => {
    const before = f.accounts.length;
    f.accounts = f.accounts.filter((a) => a.id !== id);
    if (f.accounts.length === before) throw new Error(`Conta "${id}" não existe.`);
  });
  console.log(`Conta "${id}" removida do AgentRelay (o login e o histórico continuam na pasta do perfil).`);
}

async function loginCmd() {
  const cfg = loadConfig();
  const id = pos[1] ?? pos[2];
  const acc = cfg.accounts.find((a) => a.id === id);
  if (!acc) return fail(`Conta "${id ?? ""}" não existe. Contas: ${cfg.accounts.map((a) => a.id).join(", ") || "(nenhuma)"}`);
  process.exit(await login(acc));
}

function projectAdd() {
  const p = expandHome(pos[2]);
  if (!p || !existsSync(p)) return fail(`Pasta não encontrada: ${pos[2] ?? ""}`);
  updateConfig((f) => {
    if (f.projects.some((x) => x.path === p)) return false;
    f.projects.push({ name: str("name") ?? basename(p), path: p });
  });
  console.log(`Projeto ${p} adicionado.`);
}

function projectRemove() {
  const key = pos[2];
  const target = expandHome(key);
  updateConfig((f) => {
    f.projects = f.projects.filter((x) => x.name !== key && x.path !== target);
  });
  console.log("Projeto removido.");
}

/** Aspas para o cmd.exe (o spawn com shell no Windows junta os argumentos com espaço). */
function winQuote(arg: string) {
  return arg === "" || /[\s"&|<>^()%!]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

/**
 * Abre o Claude Code no terminal com o canal do AgentRelay: a sessão segue no PC e o celular
 * pode mandar mensagens e responder pedidos de permissão nela, sem pará-la.
 */
async function claudeCmd() {
  const cfg = loadConfig();
  const claudeAccounts = cfg.accounts.filter((a) => a.provider === "claude");
  const id = pos[1];
  let acc = id ? cfg.accounts.find((a) => a.id === id) : claudeAccounts.length === 1 ? claudeAccounts[0] : undefined;
  if (!acc) {
    const ids = claudeAccounts.map((a) => a.id).join(", ") || "(nenhuma)";
    return fail(id ? `Conta "${id}" não existe. Contas: ${ids}` : `Diga qual conta usar: agentrelay claude <conta>. Contas: ${ids}`);
  }
  if (acc.provider !== "claude") return fail(`A conta "${acc.id}" não é do Claude Code.`);

  // O Claude Code inicia o canal como servidor MCP só nesta sessão (não mexe no config do usuário).
  const self = fileURLToPath(import.meta.url);
  const args = self.endsWith(".ts") ? ["--import", "tsx", self] : [self];
  args.push("channel", "--config", CONFIG_PATH);
  // Um arquivo por execução: duas sessões abertas juntas (com --config diferentes) não trocam de bridge.
  const mcpFile = join(DATA_DIR, `channel-mcp-${process.pid}.json`);
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(mcpFile, JSON.stringify({ mcpServers: { [CHANNEL_NAME]: { command: process.execPath, args } } }, null, 2) + "\n");
  const cleanup = () => rmSync(mcpFile, { force: true });

  // As opções do canal vão por último: --dangerously-load-development-channels aceita uma lista e
  // engoliria um prompt que viesse logo depois dela. Se o usuário passou um "--" para o Claude,
  // elas entram antes dele (depois do "--" tudo vira texto).
  const own = ["--mcp-config", mcpFile, "--dangerously-load-development-channels", `server:${CHANNEL_NAME}`];
  const user = [...pos.slice(2), ...passthrough];
  const sep = user.indexOf("--");
  const claudeArgs = sep < 0 ? [...user, ...own] : [...user.slice(0, sep), ...own, ...user.slice(sep)];
  console.log(c.dim(`AgentRelay: abrindo o Claude Code (conta "${acc.name}") ligado ao celular.`));
  console.log(c.dim('Confirme o aviso "development channels" com "I am using this for local development".\n'));
  const child = spawn("claude", isWin ? claudeArgs.map(winQuote) : claudeArgs, {
    env: claudeEnv(acc),
    stdio: "inherit",
    shell: isWin,
  });
  child.on("error", (e) => {
    cleanup();
    fail(`Não consegui abrir o Claude Code: ${e.message}`);
  });
  child.on("exit", (code, signal) => {
    cleanup();
    process.exit(signal ? 1 : (code ?? 0));
  });
  // Ctrl+C vai para o Claude Code (mesmo grupo de processos); o AgentRelay só espera ele sair.
  process.on("SIGINT", () => undefined);
}

function applyServerFlags(cfg: BridgeConfig) {
  if (str("port")) cfg.port = Number(str("port"));
  if (str("host")) cfg.host = str("host")!;
}

async function start() {
  if (!configExists()) {
    const legacy = resolve("config.json");
    if (existsSync(legacy) && legacy !== CONFIG_PATH) {
      console.log(c.yellow(`Achei ${legacy} (formato da v0.1). Para usá-lo: agentrelay --config ${legacy}`));
      console.log(c.yellow(`ou mova-o para ${CONFIG_PATH}. Interrompa (Ctrl+C) se não quiser um config novo.`));
    }
    console.log(c.yellow("Nenhuma configuração encontrada. Vamos configurar primeiro."));
    return setup();
  }
  // Token e contas saem da mesma leitura do arquivo.
  const cfg = loadConfigWithToken();
  applyServerFlags(cfg);
  if (!cfg.accounts.length) console.log(c.yellow("Nenhuma conta configurada. Rode: agentrelay setup"));
  startServer(cfg);
}

async function pair() {
  // Salva só o token novo: --host/--port valem apenas para o QR, nunca viram configuração.
  const cfg = flags.rotate ? updateConfig(rotateToken) : loadConfigWithToken();
  if (flags.rotate) {
    console.log(c.yellow("Token trocado. Reinicie o AgentRelay e pareie o celular de novo."));
  }
  applyServerFlags(cfg);
  const endpoints = await discoverEndpoints(cfg.host, cfg.port, { ...cfg.tailscale, serve: false });
  // Só anuncia o HTTPS se o Tailscale está habilitado e o `tailscale serve` leva /ws a esta porta.
  if (cfg.tailscale.enabled !== false && cfg.tailscale.serve && (await tailscaleServeActive(cfg.port))) {
    const ts = await tailscaleStatus();
    const dns = ts?.Self?.DNSName?.replace(/\.$/, "");
    if (dns) endpoints.unshift({ kind: "tailscale-https", url: `wss://${dns}`, label: `Tailscale HTTPS (${dns})` });
  }
  printPairing(cfg.token, endpoints);
}

function help() {
  console.log(`${c.bold(`AgentRelay v${VERSION}`)} · controle sessões de agentes de código de várias contas pelo celular

${c.bold("Uso")}
  agentrelay                         configura na primeira vez e inicia
  agentrelay setup                   assistente: contas, login, Tailscale e pastas
  agentrelay start [--port N]        inicia o servidor e mostra o QR code
  agentrelay pair [--rotate]         mostra o QR code de novo (--rotate troca o token)

  agentrelay accounts                lista as contas e o status do login
  agentrelay account add [nome]      adiciona uma conta. Opções:
                                       --provider claude|codex|opencode|antigravity
                                       --dir <pasta> perfil próprio (login e histórico)
                                       --default usa a pasta padrão do CLI
                                       --command <caminho> executável fora do PATH
  agentrelay account remove <id>     remove uma conta do AgentRelay
  agentrelay account sources [id] [origens]
                                     quais sessões externas são desta conta, pela
                                     origem (cli, claude-desktop, claude-vscode...).
                                     Sem argumentos, mostra as origens no histórico
  agentrelay login <id>              faz login numa conta (abre o navegador)

  agentrelay claude [conta] [-- args]
                                     abre o Claude Code no terminal ligado ao celular:
                                     o app manda mensagens e aprova pedidos nesta
                                     sessão sem pará-la (canais do Claude Code)

  agentrelay project add <pasta>     adiciona um atalho de pasta no app
  agentrelay project remove <pasta>

${c.bold("Opções")}
  --config <arquivo>                 usa outro arquivo de config
                                     (padrão: ${CONFIG_PATH})
`);
}

function fail(msg: string): never {
  console.error(c.red(msg));
  process.exit(1);
}

// ---------------------------------------------------------------------------

async function main() {
  if (flags.version) return console.log(VERSION);
  if (flags.help) return help();
  const [cmd, sub] = pos;
  switch (cmd) {
    case undefined:
      return start();
    case "setup":
      return setup();
    case "start":
      return start();
    case "pair":
      return pair();
    case "accounts":
      return accounts();
    case "account":
      if (sub === "add") return accountAdd();
      if (sub === "remove" || sub === "rm") return accountRemove();
      if (sub === "sources" || sub === "source" || sub === "origens") return accountSources();
      if (sub === "list" || !sub) return accounts();
      return fail(`Subcomando desconhecido: account ${sub}`);
    case "login":
      return loginCmd();
    case "project":
      if (sub === "add") return projectAdd();
      if (sub === "remove" || sub === "rm") return projectRemove();
      return fail(`Subcomando desconhecido: project ${sub ?? ""}`);
    case "claude":
      return claudeCmd();
    case "channel":
      // Iniciado pelo próprio Claude Code (servidor MCP por stdio); não é para rodar à mão.
      return runChannel(VERSION);
    case "help":
      return help();
    default:
      help();
      fail(`Comando desconhecido: ${cmd}`);
  }
}

main().catch((e) => fail(String(e?.message ?? e)));

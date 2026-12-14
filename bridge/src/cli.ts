// Utilitário de linha de comando para gerenciar as contas do bridge.
//   npm run accounts                       lista as contas e se estão logadas
//   npm run add -- <id> "<nome>" [pasta]   adiciona uma conta do Claude
//   npm run login -- <id>                  faz login (abre o navegador) naquela conta
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { expandHome, loadConfig, saveConfig } from "./config.js";
import { claudeEnv } from "./providers/claude.js";

const [cmd, ...args] = process.argv.slice(2);
const cfg = loadConfig();
const isWin = process.platform === "win32";

function account(id: string | undefined) {
  const a = cfg.accounts.find((x) => x.id === id);
  if (!a) {
    console.error(`Conta "${id}" não existe. Contas: ${cfg.accounts.map((x) => x.id).join(", ")}`);
    process.exit(1);
  }
  return a;
}

switch (cmd) {
  case "accounts": {
    for (const a of cfg.accounts) {
      let status = "?";
      if (a.provider === "claude") {
        const r = spawnSync("claude", ["auth", "status"], { env: claudeEnv(a), encoding: "utf8", shell: isWin });
        status = r.status === 0 ? r.stdout.trim().split("\n").slice(0, 3).join(" | ") : "não logada (rode: npm run login -- " + a.id + ")";
      }
      console.log(`• ${a.id} — ${a.name} [${a.provider}] ${a.profileDir ?? "(perfil padrão)"}\n    ${status}`);
    }
    break;
  }
  case "add": {
    const [id, name, dir] = args;
    if (!id || !name) {
      console.error('Uso: npm run add -- <id> "<nome>" [pasta do perfil]');
      process.exit(1);
    }
    if (cfg.accounts.some((a) => a.id === id)) {
      console.error(`Já existe uma conta "${id}".`);
      process.exit(1);
    }
    const profileDir = expandHome(dir) ?? join(homedir(), `.claude-${id}`);
    mkdirSync(profileDir, { recursive: true });
    cfg.accounts.push({ id, name, provider: "claude", profileDir });
    saveConfig(cfg);
    console.log(`Conta "${id}" adicionada usando ${profileDir}.\nAgora rode: npm run login -- ${id}`);
    break;
  }
  case "login": {
    const a = account(args[0]);
    if (a.profileDir) mkdirSync(a.profileDir, { recursive: true });
    console.log(`Fazendo login na conta "${a.name}" (${a.profileDir ?? "perfil padrão ~/.claude"})…`);
    const child = spawn("claude", ["auth", "login"], { env: claudeEnv(a), stdio: "inherit", shell: isWin });
    child.on("exit", (code) => process.exit(code ?? 0));
    break;
  }
  default:
    console.log(`Comandos:
  npm run accounts                        lista as contas e o status do login
  npm run add -- <id> "<nome>" [pasta]    adiciona uma conta do Claude Code
  npm run login -- <id>                   faz login na conta (abre o navegador)`);
}

// Descobre como o celular pode alcançar o bridge: Tailscale (IP 100.x ou
// HTTPS via `tailscale serve`) e IPs da rede local. Gera o link de pareamento
// que o app lê pelo QR code.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { hostname, networkInterfaces } from "node:os";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Endpoint {
  kind: "tailscale-https" | "tailscale" | "lan" | "local";
  url: string;
  label: string;
}

export interface TailscaleOptions {
  /** "auto": usa se estiver instalado e logado. */
  enabled: boolean | "auto";
  /** Publica o bridge com HTTPS na tailnet via `tailscale serve` (wss://maquina.tailnet.ts.net). */
  serve: boolean;
}

function tailscaleBinary(): string {
  if (process.platform === "win32") {
    const p = "C:\\Program Files\\Tailscale\\tailscale.exe";
    if (existsSync(p)) return p;
  }
  if (process.platform === "darwin") {
    const p = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
    if (existsSync(p)) return p;
  }
  return "tailscale";
}

interface TsStatus {
  BackendState?: string;
  Self?: { DNSName?: string; TailscaleIPs?: string[]; HostName?: string };
}

export async function tailscaleStatus(): Promise<TsStatus | null> {
  try {
    const { stdout } = await run(tailscaleBinary(), ["status", "--json"], { timeout: 5000, windowsHide: true });
    const st = JSON.parse(stdout) as TsStatus;
    return st.BackendState === "Running" ? st : null;
  } catch {
    return null;
  }
}

export async function tailscaleServe(port: number): Promise<boolean> {
  try {
    await run(tailscaleBinary(), ["serve", "--bg", "--https=443", `http://127.0.0.1:${port}`], {
      timeout: 15000,
      windowsHide: true,
    });
    return true;
  } catch (err: any) {
    console.warn(`[tailscale] não consegui ativar o "tailscale serve": ${String(err?.stderr || err?.message || err).trim()}`);
    console.warn(`[tailscale] HTTPS precisa estar ligado na tailnet: https://login.tailscale.com/admin/dns`);
    return false;
  }
}

/** O `tailscale serve` está ativo e encaminhando para 127.0.0.1:<port>? */
/**
 * Confere se o `tailscale serve` HTTPS (443) roteia o caminho /ws para este bridge.
 * Usa a regra de prefixo mais longo que cobre /ws, como o próprio serve faz.
 */
export async function tailscaleServeActive(port: number): Promise<boolean> {
  try {
    const { stdout } = await run(tailscaleBinary(), ["serve", "status", "--json"], { timeout: 5000, windowsHide: true });
    return serveRoutesWs(JSON.parse(stdout), port);
  } catch {
    return false;
  }
}

type ServeWeb = Record<string, { Handlers?: Record<string, { Proxy?: string }> }>;
type ServeStatus = { Web?: ServeWeb; Foreground?: Record<string, { Web?: ServeWeb }> };

export function serveRoutesWs(status: ServeStatus, port: number): boolean {
  const target = new RegExp(`^(https?://)?(127\\.0\\.0\\.1|localhost):${port}/?$`);
  // Rotas de `serve --bg` ficam em Web; as de um `serve` em primeiro plano ficam em Foreground[sessão].Web.
  const webs = [status.Web ?? {}, ...Object.values(status.Foreground ?? {}).map((f) => f.Web ?? {})];
  for (const [hostPort, web] of webs.flatMap((w) => Object.entries(w))) {
    if (!hostPort.endsWith(":443")) continue;
    const prefixes = Object.keys(web.Handlers ?? {})
      .filter((p) => p === "/" || p === "/ws" || p === "/ws/")
      .sort((a, b) => b.length - a.length);
    const best = prefixes[0];
    if (best && target.test(web.Handlers![best].Proxy ?? "")) return true;
  }
  return false;
}

export async function tailscaleServeOff(): Promise<void> {
  try {
    await run(tailscaleBinary(), ["serve", "--https=443", "off"], { timeout: 10000, windowsHide: true });
  } catch {
    /* já estava desligado */
  }
}

function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces()))
    for (const i of list ?? [])
      if (i.family === "IPv4" && !i.internal && !i.address.startsWith("100.") && !i.address.startsWith("169.254."))
        out.push(i.address);
  return out;
}

export async function discoverEndpoints(host: string, port: number, ts: TailscaleOptions): Promise<Endpoint[]> {
  const eps: Endpoint[] = [];
  const localOnly = host === "127.0.0.1" || host === "localhost";

  if (ts.enabled !== false) {
    const st = await tailscaleStatus();
    if (st?.Self) {
      const dns = st.Self.DNSName?.replace(/\.$/, "");
      if (ts.serve && dns && (await tailscaleServe(port)))
        eps.push({ kind: "tailscale-https", url: `wss://${dns}`, label: `Tailscale HTTPS (${dns})` });
      if (!localOnly) {
        const ip4 = st.Self.TailscaleIPs?.find((ip) => ip.includes("."));
        if (dns) eps.push({ kind: "tailscale", url: `ws://${dns}:${port}`, label: `Tailscale (${dns})` });
        else if (ip4) eps.push({ kind: "tailscale", url: `ws://${ip4}:${port}`, label: `Tailscale (${ip4})` });
      }
    } else if (ts.enabled === true) {
      console.warn("[tailscale] Tailscale não está rodando/logado neste PC.");
    }
  }
  if (!localOnly)
    for (const ip of lanAddresses()) eps.push({ kind: "lan", url: `ws://${ip}:${port}`, label: `Rede local (${ip})` });
  eps.push({ kind: "local", url: `ws://127.0.0.1:${port}`, label: "Somente este PC" });
  return eps;
}

/** Link lido pelo app: agentrelay://pair?name=...&token=...&url=...&url=... */
export function pairingLink(token: string, endpoints: Endpoint[]): string {
  const p = new URLSearchParams();
  p.set("name", hostname());
  p.set("token", token);
  for (const e of endpoints) if (e.kind !== "local") p.append("url", e.url);
  return `agentrelay://pair?${p.toString()}`;
}

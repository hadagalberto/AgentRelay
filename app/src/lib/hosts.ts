// PCs pareados (cada um roda um bridge). Guardados no armazenamento seguro do aparelho.
import * as SecureStore from "expo-secure-store";

export interface Host {
  id: string;
  name: string;
  /** Endereços tentados em ordem: ws(s)://host:porta */
  urls: string[];
  token: string;
}

const INDEX_KEY = "agentrelay.hosts";
const hostKey = (id: string) => `agentrelay.host.${id}`;

export async function loadHosts(): Promise<Host[]> {
  const raw = await SecureStore.getItemAsync(INDEX_KEY);
  const ids: string[] = raw ? JSON.parse(raw) : [];
  const out: Host[] = [];
  for (const id of ids) {
    const h = await SecureStore.getItemAsync(hostKey(id));
    if (h) out.push(JSON.parse(h));
  }
  return out;
}

export async function saveHosts(hosts: Host[]): Promise<void> {
  const old = await SecureStore.getItemAsync(INDEX_KEY);
  const oldIds: string[] = old ? JSON.parse(old) : [];
  for (const h of hosts) await SecureStore.setItemAsync(hostKey(h.id), JSON.stringify(h));
  for (const id of oldIds) if (!hosts.some((h) => h.id === id)) await SecureStore.deleteItemAsync(hostKey(id));
  await SecureStore.setItemAsync(INDEX_KEY, JSON.stringify(hosts.map((h) => h.id)));
}

/**
 * Lê o link de pareamento gerado pelo bridge:
 *   agentrelay://pair?name=PC&token=XYZ&url=wss://...&url=ws://...
 */
export function parsePairingLink(link: string): Omit<Host, "id"> | null {
  const text = link.trim();
  const q = text.indexOf("?");
  if (!text.startsWith("agentrelay://") || q < 0) return null;
  const params = new URLSearchParams(text.slice(q + 1));
  const token = params.get("token");
  const urls = params.getAll("url").filter((u) => /^wss?:\/\//.test(u));
  if (!token || urls.length === 0) return null;
  return { name: params.get("name") || "PC", token, urls };
}

export function newHostId() {
  return Math.random().toString(36).slice(2, 10);
}

import { Platform } from "react-native";
import type { SessionStatus } from "./protocol";

export const colors = {
  bg: "#0F1115",
  card: "#181B22",
  cardAlt: "#1F232C",
  border: "#2A2F3A",
  text: "#E8EAF0",
  muted: "#8B93A5",
  accent: "#D97757",
  accentSoft: "#F0A68A",
  ok: "#3FB97F",
  warn: "#E5B341",
  danger: "#E5534B",
  info: "#5B9BF0",
  userBubble: "#2B3445",
  codeBg: "#0B0D11",
  added: "#3FB97F",
  removed: "#E5534B",
};

export const mono = Platform.select({ ios: "Menlo", default: "monospace" });

/** Cor com transparência: `alpha(colors.ok, 0.15)`. Só para cores #RRGGBB. */
export function alpha(hex: string, a: number) {
  return hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
}

export const statusInfo: Record<SessionStatus, { label: string; color: string }> = {
  starting: { label: "Iniciando", color: colors.info },
  running: { label: "Trabalhando", color: colors.info },
  waiting_input: { label: "Aguardando você", color: colors.warn },
  idle: { label: "Pronto", color: colors.ok },
  error: { label: "Erro", color: colors.danger },
  closed: { label: "Encerrada", color: colors.muted },
};

export const providerLabel: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "opencode",
};

export function timeAgo(ts: number) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

export function shortPath(p: string) {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join("/") || p;
}

import * as SecureStore from "expo-secure-store";
import { Platform, StyleSheet, useColorScheme } from "react-native";
import { create } from "zustand";
import type { SessionStatus } from "./protocol";

export interface Palette {
  scheme: "dark" | "light";
  bg: string;
  /** Superfícies elevadas: cartões, campos, compositor. */
  card: string;
  cardAlt: string;
  border: string;
  text: string;
  muted: string;
  faint: string;
  accent: string;
  accentSoft: string;
  onAccent: string;
  ok: string;
  warn: string;
  danger: string;
  info: string;
  userBubble: string;
  codeBg: string;
  tabBar: string;
  added: string;
  removed: string;
}

/** Escuro, neutro, no estilo do app do Cursor. */
export const darkPalette: Palette = {
  scheme: "dark",
  bg: "#0B0B0C",
  card: "#161618",
  cardAlt: "#1F1F22",
  border: "#262629",
  text: "#EDEDEF",
  muted: "#8E8E93",
  faint: "#5A5A60",
  accent: "#E07A55",
  accentSoft: "#F2A585",
  onAccent: "#FFFFFF",
  ok: "#3FB97F",
  warn: "#E5B341",
  danger: "#F0605A",
  info: "#6AA5F5",
  userBubble: "#1F1F22",
  codeBg: "#111113",
  tabBar: "#0B0B0C",
  added: "#3FB97F",
  removed: "#F0605A",
};

export const lightPalette: Palette = {
  scheme: "light",
  bg: "#FFFFFF",
  card: "#F4F4F5",
  cardAlt: "#EAEAEC",
  border: "#E4E4E7",
  text: "#18181B",
  muted: "#71717A",
  faint: "#A1A1AA",
  accent: "#D2643C",
  accentSoft: "#B4532F",
  onAccent: "#FFFFFF",
  ok: "#1F9D63",
  warn: "#B7791F",
  danger: "#D93F38",
  info: "#2F6FD6",
  userBubble: "#F0F0F2",
  codeBg: "#F6F6F7",
  tabBar: "#FFFFFF",
  added: "#1F9D63",
  removed: "#D93F38",
};

export type ThemePref = "dark" | "light" | "system";

interface ThemeState {
  pref: ThemePref;
  setPref(p: ThemePref): void;
}

const THEME_KEY = "agentrelay.theme";

/** Preferência de tema. Começa no escuro; "system" segue o aparelho. */
let chosenWhileLoading = false;

export const useThemePref = create<ThemeState>((set) => ({
  pref: "dark",
  setPref(pref) {
    chosenWhileLoading = true;
    set({ pref });
    SecureStore.setItemAsync(THEME_KEY, pref).catch(() => undefined);
  },
}));

export async function loadThemePref() {
  const v = await SecureStore.getItemAsync(THEME_KEY).catch(() => null);
  // Não desfaz uma escolha que o usuário fez enquanto a leitura estava pendente.
  if (!chosenWhileLoading && (v === "dark" || v === "light" || v === "system")) useThemePref.setState({ pref: v });
}

/** Cores do tema ativo. */
export function useColors(): Palette {
  const pref = useThemePref((s) => s.pref);
  const system = useColorScheme();
  const scheme = pref === "system" ? (system === "light" ? "light" : "dark") : pref;
  return scheme === "light" ? lightPalette : darkPalette;
}

/**
 * Estilos que dependem do tema: `const useStyles = makeStyles((colors) => ({ ... }))`
 * e, no componente, `const styles = useStyles()`. Calculado uma vez por tema.
 */
type StyleArg = Parameters<typeof StyleSheet.create>[0];

export function makeStyles<S extends StyleArg>(fn: (colors: Palette) => S & StyleArg) {
  const cache = new WeakMap<Palette, Readonly<S>>();
  return function useStyles(): Readonly<S> {
    const c = useColors();
    let st = cache.get(c);
    if (!st) {
      st = StyleSheet.create(fn(c)) as Readonly<S>;
      cache.set(c, st);
    }
    return st;
  };
}

export const mono = Platform.select({ ios: "Menlo", default: "monospace" });

/** Cor com transparência: `alpha(colors.ok, 0.15)`. Só para cores #RRGGBB. */
export function alpha(hex: string, a: number) {
  return hex + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
}

export function statusInfo(c: Palette): Record<SessionStatus, { label: string; color: string }> {
  return {
    starting: { label: "Iniciando", color: c.info },
    running: { label: "Trabalhando", color: c.info },
    waiting_input: { label: "Aguardando você", color: c.warn },
    idle: { label: "Pronto", color: c.ok },
    error: { label: "Erro", color: c.danger },
    closed: { label: "Encerrada", color: c.faint },
  };
}

export const providerLabel: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "opencode",
  antigravity: "Antigravity",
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

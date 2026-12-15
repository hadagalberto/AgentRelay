import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { ActivityIndicator, Alert, Pressable, Text, View } from "react-native";
import type { SessionStatus } from "@/lib/protocol";
import { conn, type SessionRef } from "@/lib/store";
import { alpha, makeStyles, shortPath, statusInfo, timeAgo, useColors, type Palette } from "@/lib/theme";

/** Ícone de status à esquerda da linha, como no app do Cursor. */
export function StatusIcon({ status, colors }: { status: SessionStatus; colors: Palette }) {
  if (status === "running" || status === "starting") return <ActivityIndicator size="small" color={colors.info} style={{ width: 18 }} />;
  const map: Record<string, [keyof typeof Ionicons.glyphMap, string]> = {
    waiting_input: ["alert-circle", colors.warn],
    idle: ["checkmark-circle", colors.ok],
    error: ["close-circle", colors.danger],
    closed: ["ellipse-outline", colors.faint],
  };
  const [name, color] = map[status] ?? ["ellipse-outline", colors.faint];
  return <Ionicons name={name} size={18} color={color} style={{ width: 18 }} />;
}

/**
 * Uma sessão na lista. Quando há um único pedido de permissão simples, dá para
 * permitir ou negar ali mesmo, sem abrir a conversa.
 */
// Ferramentas cujo resumo mostra a ação inteira (Glob/Grep omitem o "path", então ficam de fora).
const QUICK_TOOLS = new Set(["Read", "WebSearch", "WebFetch"]);

export function SessionRow({ item, onPress, showHost }: { item: SessionRef; onPress: () => void; showHost: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const { session: s, account } = item;
  const st = statusInfo(colors)[s.status];
  const pending = s.pendingPermissions;
  // Só ferramentas de leitura têm decisão rápida na lista: o resumo delas mostra tudo o que será feito.
  // O resumo aparece inteiro (sem corte de linhas). Edições, comandos e o resto abrem a sessão,
  // onde o pedido aparece com a entrada completa.
  const quick = pending.length === 1 && QUICK_TOOLS.has(pending[0].toolName) ? pending[0] : undefined;
  const [deciding, setDeciding] = useState(false);
  const status: SessionStatus = pending.length ? "waiting_input" : s.status;

  const decide = async (allow: boolean) => {
    if (!quick) return;
    setDeciding(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    try {
      await conn(item.hostId).call("permission", { sessionId: s.id, requestId: quick.requestId, allow });
    } catch (e: any) {
      Alert.alert("Erro", String(e?.message ?? e));
    } finally {
      setDeciding(false);
    }
  };

  const meta = [
    pending.length ? `${pending.length} pedido${pending.length > 1 ? "s" : ""}` : st.label,
    account?.name ?? s.accountId,
    showHost ? item.hostName : undefined,
    shortPath(s.cwd),
  ].filter(Boolean);

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.card }]}>
      <View style={styles.icon}>
        <StatusIcon status={status} colors={colors} />
      </View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={styles.title} numberOfLines={1}>
            {s.title}
          </Text>
          <Text style={styles.time}>{timeAgo(s.updatedAt)}</Text>
        </View>
        <View style={styles.metaRow}>
          {account?.color ? <View style={[styles.accDot, { backgroundColor: account.color }]} /> : null}
          <Text style={styles.meta} numberOfLines={1}>
            <Text style={pending.length ? { color: colors.warn, fontWeight: "600" } : undefined}>{meta[0]}</Text>
            {meta.length > 1 ? ` · ${meta.slice(1).join(" · ")}` : ""}
          </Text>
        </View>
        {quick ? (
          <View style={styles.ask}>
            <Text style={styles.askText} selectable>
              <Text style={{ fontWeight: "700" }}>{quick.toolName}</Text> {quick.summary}
            </Text>
            <View style={styles.askBtns}>
              <Pressable disabled={deciding} onPress={() => decide(false)} style={({ pressed }) => [styles.askBtn, styles.deny, pressed && { opacity: 0.7 }]}>
                <Text style={[styles.askBtnText, { color: colors.text }]}>Negar</Text>
              </Pressable>
              <Pressable disabled={deciding} onPress={() => decide(true)} style={({ pressed }) => [styles.askBtn, styles.allow, pressed && { opacity: 0.8 }]}>
                <Text style={[styles.askBtnText, { color: colors.bg }]}>Permitir</Text>
              </Pressable>
            </View>
          </View>
        ) : s.lastText ? (
          <Text style={styles.last} numberOfLines={2}>
            {s.lastText}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  row: { flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingVertical: 11 },
  icon: { paddingTop: 1 },
  body: { flex: 1, gap: 3 },
  top: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { color: colors.text, fontSize: 16, fontWeight: "500", flex: 1 },
  time: { color: colors.faint, fontSize: 12.5 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  accDot: { width: 6, height: 6, borderRadius: 3 },
  meta: { color: colors.muted, fontSize: 13, flex: 1 },
  last: { color: colors.faint, fontSize: 13.5, lineHeight: 19 },
  ask: { backgroundColor: colors.card, borderRadius: 12, padding: 10, gap: 10, marginTop: 6, borderWidth: 1, borderColor: alpha(colors.warn, 0.35) },
  askText: { color: colors.text, fontSize: 13.5, lineHeight: 19 },
  askBtns: { flexDirection: "row", gap: 8 },
  askBtn: { flex: 1, borderRadius: 10, paddingVertical: 9, alignItems: "center" },
  deny: { backgroundColor: colors.cardAlt },
  allow: { backgroundColor: colors.text },
  askBtnText: { fontWeight: "600", fontSize: 14 },
}));

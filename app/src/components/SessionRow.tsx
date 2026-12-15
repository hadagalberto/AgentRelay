import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { conn, type SessionRef } from "@/lib/store";
import { alpha, colors, providerLabel, shortPath, statusInfo, timeAgo } from "@/lib/theme";
import { Avatar, PulseDot } from "./ui";

/**
 * Uma sessão na lista. Quando há um único pedido de permissão simples, dá para
 * permitir ou negar ali mesmo, sem abrir a conversa.
 */
export function SessionRow({
  item,
  onPress,
  showHost,
  first,
}: {
  item: SessionRef;
  onPress: () => void;
  showHost: boolean;
  first?: boolean;
}) {
  const { session: s, account } = item;
  const st = statusInfo[s.status];
  const pending = s.pendingPermissions;
  const quick =
    pending.length === 1 && !pending[0].questions?.length && pending[0].toolName !== "ExitPlanMode" ? pending[0] : undefined;
  const working = s.status === "running" || s.status === "starting";
  const [deciding, setDeciding] = useState(false);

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

  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, !first && styles.sep, pressed && { backgroundColor: colors.cardAlt }]}>
      <Avatar name={account?.name ?? s.accountId} color={account?.color} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.top}>
          <Text style={styles.title} numberOfLines={1}>
            {s.title}
          </Text>
          <Text style={styles.time}>{timeAgo(s.updatedAt)}</Text>
        </View>
        <Text style={styles.sub} numberOfLines={1}>
          {account?.name ?? s.accountId}
          {showHost ? ` · ${item.hostName}` : ""} · {shortPath(s.cwd)}
        </Text>
        {quick ? (
          <View style={styles.ask}>
            <Text style={styles.askText} numberOfLines={2}>
              <Text style={{ fontWeight: "700", color: colors.warn }}>{quick.toolName} </Text>
              {quick.summary}
            </Text>
            <View style={styles.askBtns}>
              <Pressable disabled={deciding} onPress={() => decide(false)} style={[styles.askBtn, styles.deny]}>
                <Text style={[styles.askBtnText, { color: colors.danger }]}>Negar</Text>
              </Pressable>
              <Pressable disabled={deciding} onPress={() => decide(true)} style={[styles.askBtn, styles.allow]}>
                <Text style={[styles.askBtnText, { color: "#0B0D11" }]}>Permitir</Text>
              </Pressable>
            </View>
          </View>
        ) : s.lastText ? (
          <Text style={styles.last} numberOfLines={2}>
            {s.lastText}
          </Text>
        ) : null}
        <View style={styles.meta}>
          <PulseDot color={st.color} active={working} size={7} />
          <Text style={[styles.metaText, { color: st.color, fontWeight: "600" }]}>{st.label}</Text>
          <Text style={styles.metaText}>· {providerLabel[s.provider] ?? s.provider}</Text>
          {pending.length > 1 || (pending.length === 1 && !quick) ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{pending.length} pendente{pending.length > 1 ? "s" : ""}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 },
  title: { color: colors.text, fontSize: 15.5, fontWeight: "700", flex: 1 },
  time: { color: colors.muted, fontSize: 12 },
  sub: { color: colors.muted, fontSize: 12.5 },
  last: { color: colors.muted, fontSize: 13.5, lineHeight: 19 },
  meta: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap", marginTop: 2 },
  metaText: { color: colors.muted, fontSize: 12 },
  badge: { backgroundColor: alpha(colors.warn, 0.16), borderRadius: 9, paddingHorizontal: 8, paddingVertical: 1, marginLeft: "auto" },
  badgeText: { color: colors.warn, fontSize: 11.5, fontWeight: "700" },
  ask: {
    backgroundColor: alpha(colors.warn, 0.08),
    borderColor: alpha(colors.warn, 0.35),
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 8,
    marginTop: 4,
  },
  askText: { color: colors.text, fontSize: 13, lineHeight: 18 },
  askBtns: { flexDirection: "row", gap: 8 },
  askBtn: { flex: 1, borderRadius: 8, paddingVertical: 8, alignItems: "center" },
  deny: { borderWidth: 1, borderColor: alpha(colors.danger, 0.5) },
  allow: { backgroundColor: colors.ok },
  askBtnText: { fontWeight: "700", fontSize: 13.5 },
});

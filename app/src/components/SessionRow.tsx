import { Pressable, StyleSheet, Text, View } from "react-native";
import type { SessionRef } from "@/lib/store";
import { colors, providerLabel, shortPath, statusInfo, timeAgo } from "@/lib/theme";
import { Dot } from "./ui";

export function SessionRow({ item, onPress, showHost }: { item: SessionRef; onPress: () => void; showHost: boolean }) {
  const { session: s, account } = item;
  const st = statusInfo[s.status];
  const pending = s.pendingPermissions.length;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]}>
      <View style={[styles.bar, { backgroundColor: account?.color ?? colors.accent }]} />
      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.top}>
          <Text style={styles.account} numberOfLines={1}>
            {account?.name ?? s.accountId}
            {showHost ? ` · ${item.hostName}` : ""}
          </Text>
          <Text style={styles.time}>{timeAgo(s.updatedAt)}</Text>
        </View>
        <Text style={styles.title} numberOfLines={1}>
          {s.title}
        </Text>
        {s.lastText ? (
          <Text style={styles.last} numberOfLines={2}>
            {s.lastText}
          </Text>
        ) : null}
        <View style={styles.meta}>
          <Dot color={st.color} />
          <Text style={[styles.metaText, { color: st.color }]}>{st.label}</Text>
          <Text style={styles.metaText}>· {shortPath(s.cwd)}</Text>
          <Text style={styles.metaText}>· {providerLabel[s.provider] ?? s.provider}</Text>
          {pending ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{pending}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  bar: { width: 4, borderRadius: 2 },
  top: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  account: { color: colors.muted, fontSize: 12, fontWeight: "600", flex: 1 },
  time: { color: colors.muted, fontSize: 12 },
  title: { color: colors.text, fontSize: 15, fontWeight: "600" },
  last: { color: colors.muted, fontSize: 13 },
  meta: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  metaText: { color: colors.muted, fontSize: 12 },
  badge: { backgroundColor: colors.warn, borderRadius: 9, minWidth: 18, paddingHorizontal: 5, alignItems: "center", marginLeft: "auto" },
  badgeText: { color: "#000", fontSize: 12, fontWeight: "700" },
});

import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { Avatar, Chip, Empty, PulseDot } from "@/components/ui";
import type { HistoryItem } from "@/lib/protocol";
import { conn, useStore } from "@/lib/store";
import { colors, shortPath, timeAgo } from "@/lib/theme";

interface Row extends HistoryItem {
  hostId: string;
  hostName: string;
}

/** Sessões que já existem no disco do PC: CLI, Claude Desktop ou criadas pelo app. */
export default function History() {
  const { hosts, hostState } = useStore(useShallow((s) => ({ hosts: s.hosts, hostState: s.hostState })));
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<string | null>(null);
  const onlineIds = hosts.filter((h) => hostState[h.id]?.conn === "online").map((h) => h.id).join(",");

  const fetchRows = useCallback(async () => {
    const all: Row[] = [];
    await Promise.all(
      hosts
        .filter((h) => onlineIds.split(",").includes(h.id))
        .map(async (h) => {
          try {
            const items = await conn(h.id).call<HistoryItem[]>("history", { limit: 100 });
            for (const it of items) all.push({ ...it, hostId: h.id, hostName: h.name });
          } catch {
            /* PC caiu no meio */
          }
        }),
    );
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [hosts, onlineIds]);

  useEffect(() => {
    let alive = true;
    fetchRows().then((r) => {
      if (!alive) return;
      setRows(r);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [fetchRows]);

  const refresh = async () => {
    setLoading(true);
    setRows(await fetchRows());
    setLoading(false);
  };

  const accountOf = (r: Row) => hostState[r.hostId]?.accounts.find((a) => a.id === r.accountId);
  const chips = useMemo(
    () => hosts.flatMap((h) => (hostState[h.id]?.accounts ?? []).map((a) => ({ key: `${h.id}:${a.id}`, a, hostName: h.name }))),
    [hosts, hostState],
  );
  const visible = filter ? rows.filter((r) => `${r.hostId}:${r.accountId}` === filter) : rows;

  return (
    <View style={styles.screen}>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label="Todas" active={!filter} onPress={() => setFilter(null)} />
          {chips.map((c) => (
            <Chip
              key={c.key}
              label={hosts.length > 1 ? `${c.a.name} · ${c.hostName}` : c.a.name}
              color={c.a.color}
              active={filter === c.key}
              onPress={() => setFilter(filter === c.key ? null : c.key)}
            />
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={visible}
        keyExtractor={(r) => `${r.hostId}:${r.accountId}:${r.nativeId}`}
        contentContainerStyle={{ padding: 12 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={colors.muted} />}
        renderItem={({ item, index }) => {
          const acc = accountOf(item);
          return (
            <Pressable
              style={({ pressed }) => [
                styles.row,
                index === 0 && styles.rowTop,
                index === visible.length - 1 && styles.rowBottom,
                index > 0 && styles.sep,
                pressed && { backgroundColor: colors.cardAlt },
              ]}
              onPress={() =>
                router.push({
                  pathname: "/transcript",
                  params: {
                    hostId: item.hostId,
                    accountId: item.accountId,
                    nativeId: item.nativeId,
                    cwd: item.cwd ?? "",
                    title: item.title,
                  },
                })
              }
            >
              <Avatar name={acc?.name ?? item.accountId} color={acc?.color} size={32} />
              <View style={{ flex: 1, gap: 3 }}>
                <View style={styles.top}>
                  <Text style={styles.title} numberOfLines={2}>
                    {item.title}
                  </Text>
                  {item.active ? (
                    <View style={styles.liveTag}>
                      <PulseDot color={colors.ok} size={6} />
                      <Text style={styles.live}>ao vivo</Text>
                    </View>
                  ) : (
                    <Text style={styles.time}>{timeAgo(item.updatedAt)}</Text>
                  )}
                </View>
                <Text style={styles.meta} numberOfLines={1}>
                  {acc?.name ?? item.accountId}
                  {hosts.length > 1 ? ` · ${item.hostName}` : ""} · {item.cwd ? shortPath(item.cwd) : "?"}
                  {item.gitBranch ? ` · ⎇ ${item.gitBranch}` : ""}
                </Text>
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={!loaded ? <ActivityIndicator color={colors.muted} style={{ marginTop: 32 }} /> : <Empty icon="◷" title="Nada no histórico" hint="As sessões que você abrir no terminal, no Claude Desktop ou pelo app aparecem aqui." />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  chips: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  row: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: colors.card,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.border,
  },
  rowTop: { borderTopWidth: 1, borderTopLeftRadius: 14, borderTopRightRadius: 14 },
  rowBottom: { borderBottomWidth: 1, borderBottomLeftRadius: 14, borderBottomRightRadius: 14 },
  sep: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: 8 },
  title: { color: colors.text, fontSize: 15, fontWeight: "600", flex: 1 },
  time: { color: colors.muted, fontSize: 12 },
  meta: { color: colors.muted, fontSize: 12.5 },
  liveTag: { flexDirection: "row", alignItems: "center", gap: 5 },
  live: { color: colors.ok, fontSize: 12, fontWeight: "700" },
});

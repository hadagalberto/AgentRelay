import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Chip, Empty, PulseDot, ScreenHeader } from "@/components/ui";
import type { HistoryItem } from "@/lib/protocol";
import { conn, useStore } from "@/lib/store";
import { makeStyles, shortPath, timeAgo, useColors } from "@/lib/theme";

interface Row extends HistoryItem {
  hostId: string;
  hostName: string;
}

/** Sessões que já existem no disco do PC: CLI, Claude Desktop ou criadas pelo app. */
export default function History() {
  const styles = useStyles();
  const colors = useColors();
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
      <ScreenHeader title="Histórico" subtitle="Sessões do terminal, do Desktop e do app" />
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
        contentContainerStyle={{ paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={colors.muted} />}
        renderItem={({ item }) => {
          const acc = accountOf(item);
          return (
            <Pressable
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.card }]}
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
              <View style={styles.icon}>
                {item.active ? <PulseDot color={colors.ok} size={8} /> : <Ionicons name="chatbubble-outline" size={16} color={colors.faint} />}
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <View style={styles.top}>
                  <Text style={styles.title} numberOfLines={1}>
                    {item.title}
                  </Text>
                  {item.linked ? <Ionicons name="phone-portrait-outline" size={12} color={colors.ok} accessibilityLabel="Ligada ao celular" /> : null}
                  <Text style={[styles.time, item.active && { color: colors.ok, fontWeight: "600" }]}>
                    {item.active ? "ao vivo" : timeAgo(item.updatedAt)}
                  </Text>
                </View>
                <View style={styles.metaRow}>
                  {acc?.color ? <View style={[styles.accDot, { backgroundColor: acc.color }]} /> : null}
                  <Text style={styles.meta} numberOfLines={1}>
                    {acc?.name ?? item.accountId}
                    {hosts.length > 1 ? ` · ${item.hostName}` : ""} · {item.cwd ? shortPath(item.cwd) : "?"}
                    {item.gitBranch ? ` · ${item.gitBranch}` : ""}
                  </Text>
                </View>
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={!loaded ? <ActivityIndicator color={colors.muted} style={{ marginTop: 32 }} /> : <Empty icon="time-outline" title="Nada no histórico" hint="As sessões que você abrir no terminal, no Claude Desktop ou pelo app aparecem aqui." />}
      />
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  chips: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
  row: { flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingVertical: 11 },
  icon: { width: 18, alignItems: "center", paddingTop: 4 },
  top: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { color: colors.text, fontSize: 16, fontWeight: "500", flex: 1 },
  time: { color: colors.faint, fontSize: 12.5 },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  accDot: { width: 6, height: 6, borderRadius: 3 },
  meta: { color: colors.muted, fontSize: 13, flex: 1 },
}));

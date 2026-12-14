import { router, Stack } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { SessionRow } from "@/components/SessionRow";
import { Button, Chip, Dot, Empty } from "@/components/ui";
import { allSessions, reconnectAll, useStore } from "@/lib/store";
import { colors } from "@/lib/theme";

export default function Home() {
  const { hosts, hostState, ready } = useStore(useShallow((s) => ({ hosts: s.hosts, hostState: s.hostState, ready: s.ready })));
  const [filter, setFilter] = useState<string | null>(null); // "hostId:accountId"

  const sessions = useMemo(() => allSessions({ hosts, hostState }), [hosts, hostState]);
  const accounts = useMemo(
    () =>
      hosts.flatMap((h) =>
        (hostState[h.id]?.accounts ?? []).map((a) => ({ key: `${h.id}:${a.id}`, account: a, hostName: h.name })),
      ),
    [hosts, hostState],
  );
  const visible = filter ? sessions.filter((r) => `${r.hostId}:${r.session.accountId}` === filter) : sessions;
  const online = hosts.filter((h) => hostState[h.id]?.conn === "online").length;

  if (ready && hosts.length === 0) {
    return (
      <View style={styles.screen}>
        <Empty title="Nenhum PC pareado ainda. No PC, instale com 'npm install -g agentrelay', rode 'agentrelay' e leia o QR code que ele mostra.">
          <Button title="Parear um PC" onPress={() => router.push("/pair")} />
        </Empty>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: "row", gap: 16 }}>
              <Pressable onPress={() => router.push("/history")}>
                <Text style={styles.headerBtn}>Histórico</Text>
              </Pressable>
              <Pressable onPress={() => router.push("/hosts")} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Dot color={online === hosts.length ? colors.ok : online ? colors.warn : colors.danger} />
                <Text style={styles.headerBtn}>PCs</Text>
              </Pressable>
            </View>
          ),
        }}
      />
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label={`Todas (${sessions.length})`} active={!filter} onPress={() => setFilter(null)} />
          {accounts.map((a) => (
            <Chip
              key={a.key}
              label={hosts.length > 1 ? `${a.account.name} · ${a.hostName}` : a.account.name}
              color={a.account.color}
              active={filter === a.key}
              onPress={() => setFilter(filter === a.key ? null : a.key)}
            />
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={visible}
        keyExtractor={(r) => r.key}
        contentContainerStyle={{ padding: 12, paddingBottom: 96 }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={reconnectAll} tintColor={colors.muted} />}
        renderItem={({ item }) => (
          <SessionRow
            item={item}
            showHost={hosts.length > 1}
            onPress={() =>
              router.push({ pathname: "/session/[hostId]/[sessionId]", params: { hostId: item.hostId, sessionId: item.session.id } })
            }
          />
        )}
        ListEmptyComponent={
          <Empty title={online ? "Nenhuma sessão ativa. Crie uma nova ou retome uma do histórico." : "Conectando aos PCs…"} />
        }
      />
      <Pressable style={styles.fab} onPress={() => router.push("/new")}>
        <Text style={styles.fabText}>＋ Nova sessão</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  chips: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  headerBtn: { color: colors.accent, fontSize: 15, fontWeight: "600" },
  fab: {
    position: "absolute",
    right: 16,
    bottom: 24,
    backgroundColor: colors.accent,
    borderRadius: 28,
    paddingHorizontal: 20,
    paddingVertical: 14,
    elevation: 4,
  },
  fabText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});

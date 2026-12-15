import { router, Stack } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, SectionList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useShallow } from "zustand/react/shallow";
import { SessionRow } from "@/components/SessionRow";
import { Button, Chip, Dot, Empty } from "@/components/ui";
import { allSessions, reconnectAll, useStore, type SessionRef } from "@/lib/store";
import { alpha, colors } from "@/lib/theme";

type Group = { key: string; title: string; color: string; data: SessionRef[] };

/** Agrupa como uma caixa de entrada: primeiro o que precisa de você, depois o que está rodando. */
function group(list: SessionRef[]): Group[] {
  const need: SessionRef[] = [];
  const working: SessionRef[] = [];
  const rest: SessionRef[] = [];
  for (const r of list) {
    const s = r.session;
    if (s.pendingPermissions.length || s.status === "waiting_input") need.push(r);
    else if (s.status === "running" || s.status === "starting") working.push(r);
    else rest.push(r);
  }
  return [
    { key: "need", title: "Precisa de você", color: colors.warn, data: need },
    { key: "working", title: "Trabalhando", color: colors.info, data: working },
    { key: "rest", title: "Recentes", color: colors.muted, data: rest },
  ].filter((g) => g.data.length);
}

export default function Home() {
  const { hosts, hostState, ready } = useStore(useShallow((s) => ({ hosts: s.hosts, hostState: s.hostState, ready: s.ready })));
  const [filter, setFilter] = useState<string | null>(null); // "hostId:accountId"
  const insets = useSafeAreaInsets();

  const sessions = useMemo(() => allSessions({ hosts, hostState }), [hosts, hostState]);
  const accounts = useMemo(
    () =>
      hosts.flatMap((h) =>
        (hostState[h.id]?.accounts ?? []).map((a) => ({ key: `${h.id}:${a.id}`, account: a, hostName: h.name })),
      ),
    [hosts, hostState],
  );
  const visible = filter ? sessions.filter((r) => `${r.hostId}:${r.session.accountId}` === filter) : sessions;
  const sections = useMemo(() => group(visible), [visible]);
  const online = hosts.filter((h) => hostState[h.id]?.conn === "online").length;

  if (ready && hosts.length === 0) {
    return (
      <View style={styles.screen}>
        <Empty
          icon="⇄"
          title="Conecte seu primeiro PC"
          hint={"No PC, instale com 'npm install -g agentrelay', rode 'agentrelay' e leia aqui o QR code que ele mostra."}
        >
          <Button title="Parear um PC" onPress={() => router.push("/pair")} style={{ alignSelf: "stretch" }} />
        </Empty>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable onPress={() => router.push("/history")} style={styles.headerBtn} hitSlop={6}>
                <Text style={styles.headerBtnText}>Histórico</Text>
              </Pressable>
              <Pressable onPress={() => router.push("/hosts")} style={styles.headerBtn} hitSlop={6}>
                <Dot color={online === hosts.length ? colors.ok : online ? colors.warn : colors.danger} />
                <Text style={styles.headerBtnText}>
                  {online}/{hosts.length} PC{hosts.length > 1 ? "s" : ""}
                </Text>
              </Pressable>
            </View>
          ),
        }}
      />
      {accounts.length > 1 ? (
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Chip label={`Todas · ${sessions.length}`} active={!filter} onPress={() => setFilter(null)} />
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
      ) : null}
      <SectionList
        sections={sections}
        keyExtractor={(r) => r.key}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 110 + insets.bottom }}
        refreshControl={<RefreshControl refreshing={false} onRefresh={reconnectAll} tintColor={colors.muted} />}
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHead}>
            <Text style={[styles.sectionTitle, { color: section.color }]}>{section.title}</Text>
            <View style={[styles.count, { backgroundColor: alpha(section.color, 0.15) }]}>
              <Text style={[styles.countText, { color: section.color }]}>{section.data.length}</Text>
            </View>
          </View>
        )}
        renderItem={({ item, index, section }) => (
          <View
            style={[
              styles.card,
              index === 0 && styles.cardTop,
              index === section.data.length - 1 && styles.cardBottom,
              section.key === "need" && { borderColor: alpha(colors.warn, 0.35) },
            ]}
          >
            <SessionRow
              item={item}
              first={index === 0}
              showHost={hosts.length > 1}
              onPress={() =>
                router.push({ pathname: "/session/[hostId]/[sessionId]", params: { hostId: item.hostId, sessionId: item.session.id } })
              }
            />
          </View>
        )}
        ListEmptyComponent={
          online ? (
            <Empty icon="✦" title="Nenhuma sessão ativa" hint="Comece uma nova sessão ou abra uma do histórico para acompanhar ao vivo.">
              <Button title="Abrir histórico" kind="secondary" onPress={() => router.push("/history")} />
            </Empty>
          ) : (
            <Empty icon="…" title="Conectando aos PCs" hint="Confira se o agentrelay está rodando e se o Tailscale está ligado." />
          )
        }
      />
      <Pressable style={[styles.fab, { bottom: 20 + insets.bottom }]} onPress={() => router.push("/new")}>
        <Text style={styles.fabPlus}>＋</Text>
        <Text style={styles.fabText}>Nova sessão</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  chips: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  headerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  headerBtnText: { color: colors.text, fontSize: 13, fontWeight: "600" },
  sectionHead: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 16, marginBottom: 8, paddingHorizontal: 4 },
  sectionTitle: { fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.6 },
  count: { borderRadius: 9, paddingHorizontal: 7, paddingVertical: 1 },
  countText: { fontSize: 12, fontWeight: "800" },
  card: { backgroundColor: colors.card, borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border, overflow: "hidden" },
  cardTop: { borderTopWidth: 1, borderTopLeftRadius: 14, borderTopRightRadius: 14 },
  cardBottom: { borderBottomWidth: 1, borderBottomLeftRadius: 14, borderBottomRightRadius: 14 },
  fab: {
    position: "absolute",
    right: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: colors.accent,
    borderRadius: 28,
    paddingHorizontal: 20,
    paddingVertical: 14,
    elevation: 6,
    shadowColor: colors.accent,
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  fabPlus: { color: "#fff", fontWeight: "800", fontSize: 18, lineHeight: 20 },
  fabText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});

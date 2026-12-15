import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, SectionList, Text, TextInput, View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { AdBanner } from "@/components/AdBanner";
import { SessionRow } from "@/components/SessionRow";
import { Button, Chip, Empty, IconButton, ScreenHeader } from "@/components/ui";
import { DEMO_HOST } from "@/lib/demo";
import { allSessions, reconnectAll, useStore, type SessionRef } from "@/lib/store";
import { makeStyles, useColors } from "@/lib/theme";

type Group = { key: string; title: string; data: SessionRef[] };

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
    { key: "need", title: "Precisa de você", data: need },
    { key: "working", title: "Em andamento", data: working },
    { key: "rest", title: "Recentes", data: rest },
  ].filter((g) => g.data.length);
}

export default function Home() {
  const styles = useStyles();
  const colors = useColors();
  const { hosts, hostState, ready, addHost } = useStore(
    useShallow((s) => ({ hosts: s.hosts, hostState: s.hostState, ready: s.ready, addHost: s.addHost })),
  );
  const [picked, setFilter] = useState<string | null>(null); // "hostId:accountId"
  const [draft, setDraft] = useState("");

  const sessions = useMemo(() => allSessions({ hosts, hostState }), [hosts, hostState]);
  const accounts = useMemo(
    () =>
      hosts.flatMap((h) =>
        (hostState[h.id]?.accounts ?? []).map((a) => ({ key: `${h.id}:${a.id}`, account: a, hostName: h.name })),
      ),
    [hosts, hostState],
  );
  // Se a conta filtrada sumir (ex.: removida no bridge), o filtro deixa de valer e "Todas" fica ativo.
  const filter = picked && accounts.some((a) => a.key === picked) ? picked : null;
  const visible = filter ? sessions.filter((r) => `${r.hostId}:${r.session.accountId}` === filter) : sessions;
  const sections = useMemo(() => group(visible), [visible]);
  const online = hosts.filter((h) => hostState[h.id]?.conn === "online").length;

  const startTask = () => {
    const prompt = draft.trim();
    setDraft("");
    router.push({ pathname: "/new", params: prompt ? { prompt } : {} });
  };

  if (ready && hosts.length === 0) {
    return (
      <View style={styles.screen}>
        <ScreenHeader title="Sessões" />
        <Empty
          icon="qr-code-outline"
          title="Conecte seu primeiro PC"
          hint={"No PC, instale com 'npm install -g agentrelay', rode 'agentrelay' e leia aqui o QR code que ele mostra."}
        >
          <Button title="Parear um PC" onPress={() => router.push("/pair")} style={{ alignSelf: "stretch" }} />
          <Button
            title="Experimentar sem PC (demonstração)"
            kind="secondary"
            icon="play-circle-outline"
            onPress={() => addHost(DEMO_HOST)}
            style={{ alignSelf: "stretch", marginTop: 10 }}
          />
        </Empty>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScreenHeader
        title="Sessões"
        subtitle={`${online} de ${hosts.length} PC${hosts.length > 1 ? "s" : ""} online`}
        right={<IconButton name="add" label="Nova sessão" onPress={() => router.push("/new")} />}
      />
      {accounts.length > 1 ? (
        <View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Chip label="Todas" active={!filter} onPress={() => setFilter(null)} />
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
        contentContainerStyle={{ paddingBottom: 12, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={false} onRefresh={reconnectAll} tintColor={colors.muted} />}
        renderSectionHeader={({ section }) => (
          <Text style={styles.sectionTitle}>
            {section.title}
            <Text style={styles.sectionCount}>  {section.data.length}</Text>
          </Text>
        )}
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
          online ? (
            <Empty icon="sparkles-outline" title="Nenhuma sessão ativa" hint="Descreva uma tarefa abaixo, ou abra uma sessão do Histórico para acompanhar ao vivo." />
          ) : (
            <Empty icon="cloud-offline-outline" title="Conectando aos PCs" hint="Confira se o agentrelay está rodando no PC e se o Tailscale está ligado." />
          )
        }
      />
      <AdBanner />
      <View style={styles.composerWrap}>
        <View style={styles.composer}>
          <Pressable onPress={() => router.push("/new")} hitSlop={8} accessibilityLabel="Opções da nova sessão">
            <Ionicons name="add" size={22} color={colors.muted} />
          </Pressable>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Descreva uma tarefa…"
            placeholderTextColor={colors.faint}
            returnKeyType="send"
            onSubmitEditing={startTask}
            editable={online > 0}
          />
          <Pressable
            onPress={startTask}
            disabled={!draft.trim()}
            style={[styles.send, !draft.trim() && { backgroundColor: colors.cardAlt }]}
            accessibilityLabel="Começar"
          >
            <Ionicons name="arrow-up" size={18} color={draft.trim() ? colors.bg : colors.faint} />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  chips: { paddingHorizontal: 16, paddingBottom: 8, gap: 8 },
  sectionTitle: { color: colors.muted, fontSize: 13.5, fontWeight: "500", paddingHorizontal: 16, paddingTop: 18, paddingBottom: 4 },
  sectionCount: { color: colors.faint, fontWeight: "400" },
  composerWrap: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10, backgroundColor: colors.bg },
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: colors.card,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
  },
  input: { flex: 1, color: colors.text, fontSize: 15.5, paddingVertical: 6 },
  send: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.text, alignItems: "center", justifyContent: "center" },
}));

import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EventItem } from "@/components/EventItem";
import { Button } from "@/components/ui";
import type { ChatEvent, SessionInfo } from "@/lib/protocol";
import { conn, ConnectionError, useStore } from "@/lib/store";
import { colors } from "@/lib/theme";

/**
 * Mostra uma sessão do histórico do PC. Se ela ainda está aberta no terminal ou no Desktop,
 * acompanha ao vivo (só leitura) e permite assumi-la pelo celular.
 */
export default function Transcript() {
  const { hostId, accountId, nativeId, cwd, title } = useLocalSearchParams<{
    hostId: string;
    accountId: string;
    nativeId: string;
    cwd: string;
    title: string;
  }>();
  const [events, setEvents] = useState<ChatEvent[] | null>(null);
  const [live, setLive] = useState(false);
  const [resuming, setResuming] = useState(false);
  const online = useStore((s) => s.hostState[hostId]?.conn === "online");
  const insets = useSafeAreaInsets();

  useEffect(() => {
    let alive = true;
    let c: ReturnType<typeof conn> | undefined;
    const fail = (e: any) => {
      if (!alive) return;
      setEvents([]);
      Alert.alert("Erro", String(e?.message ?? e));
    };
    // Bridge antigo (sem "follow"), provider sem suporte ou arquivo que sumiu: carrega uma vez, sem ao vivo.
    const loadOnce = async () => {
      if (!alive || !c) return;
      const evs = await c.call<ChatEvent[]>("transcript", { accountId, nativeId });
      if (alive) setEvents(evs);
    };
    (async () => {
      c = conn(hostId);
      try {
        await c.follow(accountId, nativeId, {
          onEvents(evs, reset) {
            if (!alive) return;
            setLive(true);
            setEvents((cur) => {
              if (reset || !cur) return evs;
              const seen = new Set(cur.map((e) => e.id));
              const fresh = evs.filter((e) => !seen.has(e.id));
              return fresh.length ? [...cur, ...fresh] : cur;
            });
          },
          onError(e) {
            if (!alive) return;
            setLive(false);
            // Recusa depois de reconectar: mesmo tratamento da recusa inicial.
            if (!(e instanceof ConnectionError)) loadOnce().catch(fail);
          },
        });
      } catch {
        // (Sem conexão o follow não falha: fica registrado e recomeça quando o PC voltar.)
        await loadOnce();
      }
    })().catch(fail);
    return () => {
      alive = false;
      c?.unfollow(accountId, nativeId);
    };
  }, [hostId, accountId, nativeId]);

  const { items, results } = useMemo(() => {
    const list = events ?? [];
    const results = new Map<string, ChatEvent>();
    for (const e of list) if (e.kind === "tool_result" && e.toolUseId) results.set(e.toolUseId, e);
    return { items: list.filter((e) => e.kind !== "tool_result").reverse(), results };
  }, [events]);

  const resume = async () => {
    if (!cwd) {
      Alert.alert("Pasta desconhecida", "Não sei em qual pasta esta sessão rodou.");
      return;
    }
    setResuming(true);
    try {
      const info = await conn(hostId).call<SessionInfo>("resume", { accountId, nativeId, cwd, title });
      router.replace({ pathname: "/session/[hostId]/[sessionId]", params: { hostId, sessionId: info.id } });
    } catch (e: any) {
      Alert.alert("Não foi possível retomar", String(e?.message ?? e));
    } finally {
      setResuming(false);
    }
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: title || "Sessão do PC" }} />
      {live && (
        <View style={styles.liveBar}>
          <View style={[styles.dot, { backgroundColor: online ? colors.ok : colors.muted }]} />
          <Text style={styles.liveText}>
            {online ? "Ao vivo: mostrando o que acontece nesta sessão no PC" : "PC desconectado, tentando reconectar…"}
          </Text>
        </View>
      )}
      {events === null ? (
        <View style={{ marginTop: 32, alignItems: "center", gap: 8 }}>
          <ActivityIndicator color={colors.muted} />
          {!online ? <Text style={styles.note}>Esperando o PC conectar…</Text> : null}
        </View>
      ) : (
        <FlatList
          inverted
          data={items}
          keyExtractor={(e) => e.id}
          renderItem={({ item }) => <EventItem ev={item} result={item.toolUseId ? results.get(item.toolUseId) : undefined} />}
          contentContainerStyle={{ padding: 12 }}
        />
      )}
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <Text style={styles.note}>
          Assumir continua esta conversa pelo celular. Feche-a antes no terminal ou no Claude Desktop, senão as duas
          seguem separadas a partir daqui.
        </Text>
        <Button title="Assumir pelo celular" onPress={resume} loading={resuming} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  footer: { padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  note: { color: colors.muted, fontSize: 12 },
  liveBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.card,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  liveText: { color: colors.muted, fontSize: 12 },
});

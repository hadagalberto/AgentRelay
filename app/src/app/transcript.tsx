import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EventItem } from "@/components/EventItem";
import { Button } from "@/components/ui";
import type { ChatEvent, SessionInfo } from "@/lib/protocol";
import { conn } from "@/lib/store";
import { colors } from "@/lib/theme";

/** Mostra uma sessão antiga e permite retomá-la pelo celular. */
export default function Transcript() {
  const { hostId, accountId, nativeId, cwd, title } = useLocalSearchParams<{
    hostId: string;
    accountId: string;
    nativeId: string;
    cwd: string;
    title: string;
  }>();
  const [events, setEvents] = useState<ChatEvent[] | null>(null);
  const [resuming, setResuming] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    conn(hostId)
      .call<ChatEvent[]>("transcript", { accountId, nativeId })
      .then(setEvents)
      .catch((e) => {
        setEvents([]);
        Alert.alert("Erro", String(e?.message ?? e));
      });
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
      <Stack.Screen options={{ title: title || "Sessão antiga" }} />
      {events === null ? (
        <ActivityIndicator color={colors.muted} style={{ marginTop: 32 }} />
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
          Retomar abre uma continuação desta conversa no PC. Se ela ainda estiver aberta num terminal, as duas seguem separadas.
        </Text>
        <Button title="Retomar pelo celular" onPress={resume} loading={resuming} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  footer: { padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  note: { color: colors.muted, fontSize: 12 },
});

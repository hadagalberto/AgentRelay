import { router } from "expo-router";
import { Alert, FlatList, StyleSheet, Text, View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { Button, Dot, Empty } from "@/components/ui";
import { reconnectAll, useStore, type ConnState } from "@/lib/store";
import { colors, providerLabel } from "@/lib/theme";

const connLabel: Record<ConnState, { label: string; color: string }> = {
  connecting: { label: "Conectando…", color: colors.warn },
  online: { label: "Online", color: colors.ok },
  offline: { label: "Offline", color: colors.danger },
  unauthorized: { label: "Token inválido, pareie de novo", color: colors.danger },
};

export default function Hosts() {
  const { hosts, hostState, removeHost } = useStore(
    useShallow((s) => ({ hosts: s.hosts, hostState: s.hostState, removeHost: s.removeHost })),
  );

  return (
    <View style={styles.screen}>
      <FlatList
        data={hosts}
        keyExtractor={(h) => h.id}
        contentContainerStyle={{ padding: 12, gap: 8 }}
        renderItem={({ item: h }) => {
          const st = hostState[h.id];
          const c = connLabel[st?.conn ?? "connecting"];
          return (
            <View style={styles.card}>
              <View style={styles.top}>
                <Text style={styles.name}>{st?.server?.name ?? h.name}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Dot color={c.color} />
                  <Text style={{ color: c.color, fontSize: 12 }}>{c.label}</Text>
                </View>
              </View>
              {st?.url ? <Text style={styles.small}>{st.url}</Text> : null}
              {st?.error && st.conn !== "online" ? <Text style={[styles.small, { color: colors.danger }]}>{st.error}</Text> : null}
              {st?.accounts.map((a) => (
                <View key={a.id} style={styles.acc}>
                  <Dot color={a.color ?? colors.accent} />
                  <Text style={styles.accText}>
                    {a.name} <Text style={styles.small}>· {providerLabel[a.provider] ?? a.provider}</Text>
                    {!a.available ? <Text style={[styles.small, { color: colors.warn }]}> · provider ainda não suportado</Text> : null}
                  </Text>
                </View>
              ))}
              <Text style={styles.small}>Endereços: {h.urls.join("  ·  ")}</Text>
              <Button
                title="Remover"
                kind="ghost"
                small
                style={{ alignSelf: "flex-end" }}
                onPress={() =>
                  Alert.alert("Remover PC?", h.name, [
                    { text: "Cancelar", style: "cancel" },
                    { text: "Remover", style: "destructive", onPress: () => removeHost(h.id) },
                  ])
                }
              />
            </View>
          );
        }}
        ListEmptyComponent={<Empty title="Nenhum PC pareado." />}
        ListFooterComponent={
          <View style={{ gap: 8, marginTop: 8 }}>
            <Button title="＋ Parear outro PC" onPress={() => router.push("/pair")} />
            <Button title="Reconectar todos" kind="secondary" onPress={reconnectAll} />
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 12, gap: 6, borderWidth: 1, borderColor: colors.border },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  name: { color: colors.text, fontSize: 16, fontWeight: "700" },
  small: { color: colors.muted, fontSize: 12 },
  acc: { flexDirection: "row", alignItems: "center", gap: 8 },
  accText: { color: colors.text, fontSize: 14 },
});

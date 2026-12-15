import Ionicons from "@expo/vector-icons/Ionicons";
import { router } from "expo-router";
import { Alert, Pressable, ScrollView, Text, View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { Button, Empty, Group, GroupRow, IconButton, ScreenHeader, SectionTitle } from "@/components/ui";
import { showAdPrivacyOptions, useAds } from "@/lib/ads";
import { DEMO_HOST, isDemoUrl } from "@/lib/demo";
import { reconnectAll, useStore, type ConnState } from "@/lib/store";
import { makeStyles, providerLabel, useColors, useThemePref, type Palette, type ThemePref } from "@/lib/theme";

function connLabel(c: Palette): Record<ConnState, { label: string; color: string }> {
  return {
    connecting: { label: "Conectando…", color: c.warn },
    online: { label: "Online", color: c.ok },
    offline: { label: "Offline", color: c.danger },
    unauthorized: { label: "Token inválido, pareie de novo", color: c.danger },
  };
}

const THEMES: { pref: ThemePref; label: string; icon: "moon" | "sunny" | "phone-portrait-outline" }[] = [
  { pref: "dark", label: "Escuro", icon: "moon" },
  { pref: "light", label: "Claro", icon: "sunny" },
  { pref: "system", label: "Sistema", icon: "phone-portrait-outline" },
];

/** PCs pareados, contas de cada um e aparência do app. */
export default function Hosts() {
  const styles = useStyles();
  const colors = useColors();
  const { hosts, hostState, removeHost, addHost, ready } = useStore(
    useShallow((s) => ({ hosts: s.hosts, hostState: s.hostState, removeHost: s.removeHost, addHost: s.addHost, ready: s.ready })),
  );
  const { pref, setPref } = useThemePref();
  const adPrivacy = useAds((s) => s.privacyOptions);
  const online = hosts.filter((h) => hostState[h.id]?.conn === "online").length;
  const labels = connLabel(colors);

  return (
    <View style={styles.screen}>
      <ScreenHeader
        title="PCs"
        subtitle={hosts.length ? `${online} de ${hosts.length} online` : undefined}
        right={<IconButton name="qr-code-outline" label="Parear PC" onPress={() => router.push("/pair")} />}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {ready && !hosts.length ? (
          <Empty icon="desktop-outline" title="Nenhum PC pareado" hint="Rode 'agentrelay' no PC e leia o QR code.">
            <Button title="Parear um PC" icon="qr-code-outline" onPress={() => router.push("/pair")} />
            <Button
              title="Experimentar sem PC (demonstração)"
              kind="secondary"
              icon="play-circle-outline"
              onPress={() => addHost(DEMO_HOST)}
              style={{ marginTop: 10 }}
            />
          </Empty>
        ) : null}

        {hosts.map((h) => {
          const st = hostState[h.id];
          const c = labels[st?.conn ?? "connecting"];
          return (
            <View key={h.id} style={{ marginBottom: 16 }}>
              <Group>
                <GroupRow
                  first
                  icon="desktop-outline"
                  iconColor={colors.text}
                  title={st?.server?.name ?? h.name}
                  subtitle={
                    isDemoUrl(h.urls[0])
                      ? "Demonstração: dados de exemplo, nada roda no seu PC"
                      : st?.error && st.conn !== "online"
                        ? st.error
                        : (st?.url ?? h.urls[0])
                  }
                  right={
                    <View style={styles.status}>
                      <View style={[styles.dot, { backgroundColor: c.color }]} />
                      <Text style={[styles.statusText, { color: c.color }]}>{c.label}</Text>
                    </View>
                  }
                />
                {st?.accounts.map((a) => (
                  <GroupRow
                    key={a.id}
                    icon="person-circle-outline"
                    iconColor={a.color ?? colors.accent}
                    title={a.name}
                    subtitle={`${providerLabel[a.provider] ?? a.provider}${a.available ? "" : " · ainda não suportado"}`}
                  />
                ))}
                <GroupRow
                  icon="trash-outline"
                  iconColor={colors.danger}
                  title={isDemoUrl(h.urls[0]) ? "Sair da demonstração" : "Remover este PC"}
                  right={<View />}
                  onPress={() =>
                    Alert.alert("Remover PC?", h.name, [
                      { text: "Cancelar", style: "cancel" },
                      { text: "Remover", style: "destructive", onPress: () => removeHost(h.id) },
                    ])
                  }
                />
              </Group>
            </View>
          );
        })}

        {hosts.length ? (
          <Group>
            <GroupRow first icon="qr-code-outline" title="Parear outro PC" onPress={() => router.push("/pair")} />
            <GroupRow icon="refresh" title="Reconectar todos" onPress={reconnectAll} />
          </Group>
        ) : null}

        <SectionTitle>Aparência</SectionTitle>
        <View style={styles.segment}>
          {THEMES.map((t) => {
            const on = pref === t.pref;
            return (
              <Pressable key={t.pref} onPress={() => setPref(t.pref)} style={[styles.segItem, on && styles.segOn]}>
                <Ionicons name={t.icon} size={16} color={on ? colors.text : colors.muted} />
                <Text style={[styles.segText, { color: on ? colors.text : colors.muted }]}>{t.label}</Text>
              </Pressable>
            );
          })}
        </View>

        {adPrivacy ? (
          <>
            <SectionTitle>Privacidade</SectionTitle>
            <Group>
              <GroupRow first icon="shield-checkmark-outline" title="Consentimento de anúncios" onPress={showAdPrivacyOptions} />
            </Group>
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40 },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { fontSize: 13, fontWeight: "500" },
  segment: { flexDirection: "row", backgroundColor: colors.card, borderRadius: 12, padding: 4, gap: 4 },
  segItem: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 9, borderRadius: 9 },
  segOn: { backgroundColor: colors.cardAlt },
  segText: { fontSize: 14, fontWeight: "600" },
}));

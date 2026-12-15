import Ionicons from "@expo/vector-icons/Ionicons";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { Button, Chip, SectionTitle } from "@/components/ui";
import { PERMISSION_MODES, type DirListing, type PermissionMode, type SessionInfo } from "@/lib/protocol";
import { conn, useStore } from "@/lib/store";
import { makeStyles, mono, useColors } from "@/lib/theme";

export default function NewSession() {
  const styles = useStyles();
  const colors = useColors();
  const { hosts, hostState } = useStore(useShallow((s) => ({ hosts: s.hosts, hostState: s.hostState })));
  const onlineHosts = hosts.filter((h) => hostState[h.id]?.conn === "online");
  const [hostId, setHostId] = useState(onlineHosts[0]?.id);
  const hs = hostId ? hostState[hostId] : undefined;
  const accounts = useMemo(() => (hs?.accounts ?? []).filter((a) => a.available), [hs]);
  const [pickedAccount, setAccountId] = useState<string | undefined>(accounts[0]?.id);
  // Se a conta escolhida sumiu (trocou de PC), usa a primeira disponível.
  const accountId = accounts.some((a) => a.id === pickedAccount) ? pickedAccount : accounts[0]?.id;
  const [cwd, setCwd] = useState(hs?.projects[0]?.path ?? "");
  const params = useLocalSearchParams<{ prompt?: string }>();
  const [prompt, setPrompt] = useState(params.prompt ?? "");
  const [mode, setMode] = useState<PermissionMode>("default");
  const [browse, setBrowse] = useState<DirListing | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [creating, setCreating] = useState(false);

  const openDir = async (path?: string, child?: string) => {
    if (!hostId) return;
    setBrowsing(true);
    try {
      setBrowse(await conn(hostId).call<DirListing>("list_dirs", { path, child }));
    } catch (e: any) {
      Alert.alert("Erro", String(e?.message ?? e));
    } finally {
      setBrowsing(false);
    }
  };

  const create = async () => {
    if (!hostId || !accountId || !cwd.trim()) return;
    setCreating(true);
    try {
      const info = await conn(hostId).call<SessionInfo>("create", {
        accountId,
        cwd: cwd.trim(),
        prompt: prompt.trim() || undefined,
        permissionMode: mode,
      });
      router.replace({ pathname: "/session/[hostId]/[sessionId]", params: { hostId, sessionId: info.id } });
    } catch (e: any) {
      Alert.alert("Não foi possível criar", String(e?.message ?? e));
    } finally {
      setCreating(false);
    }
  };

  if (!onlineHosts.length) {
    return (
      <View style={styles.screen}>
        <Text style={styles.muted}>Nenhum PC conectado agora.</Text>
      </View>
    );
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
      {onlineHosts.length > 1 ? (
        <>
          <SectionTitle>PC</SectionTitle>
          <View style={styles.wrap}>
            {onlineHosts.map((h) => (
              <Chip key={h.id} label={h.name} active={h.id === hostId} onPress={() => setHostId(h.id)} />
            ))}
          </View>
        </>
      ) : null}

      <SectionTitle>Conta</SectionTitle>
      <View style={styles.wrap}>
        {accounts.map((a) => (
          <Chip key={a.id} label={a.name} color={a.color} active={a.id === accountId} onPress={() => setAccountId(a.id)} />
        ))}
      </View>

      <SectionTitle>Pasta do projeto</SectionTitle>
      {hs?.projects.length ? (
        <View style={[styles.wrap, { marginBottom: 8 }]}>
          {hs.projects.map((p) => (
            <Chip key={p.path} label={p.name} active={p.path === cwd} onPress={() => setCwd(p.path)} />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <TextInput
          style={[styles.input, { flex: 1 }]}
          value={cwd}
          onChangeText={setCwd}
          placeholder={"Caminho no PC, ex.: E:\\repos\\meu-projeto"}
          placeholderTextColor={colors.faint}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Button title="Navegar" icon="folder-open-outline" kind="secondary" small onPress={() => openDir(cwd || undefined)} />
      </View>

      {browse || browsing ? (
        <View style={styles.browser}>
          {browsing ? <ActivityIndicator color={colors.muted} /> : null}
          {browse ? (
            <>
              <Text style={styles.path}>{browse.path}</Text>
              <View style={{ flexDirection: "row", gap: 8, marginBottom: 6 }}>
                {browse.parent ? <Button title="Voltar" icon="arrow-up" kind="secondary" small onPress={() => openDir(browse.parent!)} /> : null}
                <Button
                  title="Usar esta pasta"
                  small
                  onPress={() => {
                    setCwd(browse.path);
                    setBrowse(null);
                  }}
                />
              </View>
              <ScrollView style={{ maxHeight: 260 }} nestedScrollEnabled>
                {browse.dirs.map((d) => (
                  <Pressable key={d} onPress={() => openDir(browse.path, d)} style={styles.dir}>
                    <Ionicons name="folder-outline" size={17} color={colors.muted} />
                    <Text style={styles.dirText}>{d}</Text>
                  </Pressable>
                ))}
                {!browse.dirs.length ? <Text style={styles.muted}>Sem subpastas</Text> : null}
              </ScrollView>
            </>
          ) : null}
        </View>
      ) : null}

      <SectionTitle>Modo de permissão</SectionTitle>
      <View style={styles.wrap}>
        {PERMISSION_MODES.map((m) => (
          <Chip key={m.mode} label={m.label} active={m.mode === mode} onPress={() => setMode(m.mode)} />
        ))}
      </View>
      <Text style={[styles.muted, { marginTop: 6 }]}>{PERMISSION_MODES.find((m) => m.mode === mode)?.hint}</Text>

      <SectionTitle>Primeira mensagem</SectionTitle>
      <TextInput
        style={[styles.input, { minHeight: 110, textAlignVertical: "top" }]}
        value={prompt}
        onChangeText={setPrompt}
        placeholder="O que o agente deve fazer? (opcional)"
        placeholderTextColor={colors.faint}
        multiline
      />

      <Button title="Iniciar sessão" icon="play" onPress={create} loading={creating} disabled={!accountId || !cwd.trim()} style={{ marginTop: 20 }} />
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  muted: { color: colors.muted, fontSize: 13 },
  input: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 13,
    color: colors.text,
    fontSize: 15,
  },
  browser: { backgroundColor: colors.card, borderRadius: 10, padding: 10, marginTop: 8, borderWidth: 1, borderColor: colors.border },
  path: { color: colors.text, fontFamily: mono, fontSize: 12, marginBottom: 6 },
  dir: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border },
  dirText: { color: colors.text, fontSize: 14 },
}));

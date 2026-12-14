import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EventItem } from "@/components/EventItem";
import { PermissionCard, type Decision } from "@/components/PermissionCard";
import { Dot } from "@/components/ui";
import { PERMISSION_MODES, type ChatEvent, type PermissionMode } from "@/lib/protocol";
import { conn, sessionKey, useStore } from "@/lib/store";
import { colors, providerLabel, shortPath, statusInfo } from "@/lib/theme";

const EMPTY: ChatEvent[] = [];

export default function SessionScreen() {
  const { hostId, sessionId } = useLocalSearchParams<{ hostId: string; sessionId: string }>();
  const key = sessionKey(hostId, sessionId);
  const session = useStore((s) => s.hostState[hostId]?.sessions[sessionId]);
  const account = useStore((s) => s.hostState[hostId]?.accounts.find((a) => a.id === session?.accountId));
  const online = useStore((s) => s.hostState[hostId]?.conn === "online");
  const events = useStore((s) => s.events[key] ?? EMPTY);
  const setFocused = useStore((s) => s.setFocused);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [modeOpen, setModeOpen] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!online) return;
    const c = conn(hostId);
    c.subscribe(sessionId).catch(() => undefined);
    return () => c.unsubscribe(sessionId);
  }, [hostId, sessionId, online]);

  useFocusEffect(
    useCallback(() => {
      setFocused(key);
      return () => setFocused(undefined);
    }, [key, setFocused]),
  );

  // Junta cada tool_use ao seu tool_result e inverte para a FlatList invertida.
  const { items, results } = useMemo(() => {
    const results = new Map<string, ChatEvent>();
    for (const e of events) if (e.kind === "tool_result" && e.toolUseId) results.set(e.toolUseId, e);
    return { items: events.filter((e) => e.kind !== "tool_result").reverse(), results };
  }, [events]);

  if (!session) {
    return (
      <View style={styles.screen}>
        <Text style={styles.gone}>{online ? "Esta sessão foi encerrada." : "PC desconectado. Tentando reconectar…"}</Text>
      </View>
    );
  }

  const st = statusInfo[session.status];
  const busy = session.status === "running" || session.status === "starting" || session.status === "waiting_input";
  const ended = session.status === "closed" || session.status === "error";
  const mode = PERMISSION_MODES.find((m) => m.mode === (session.permissionMode ?? "default"));

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    try {
      await conn(hostId).call("send", { sessionId, text: t });
      setText("");
    } catch (e: any) {
      Alert.alert("Não enviado", String(e?.message ?? e));
    } finally {
      setSending(false);
    }
  };

  const decide = async (requestId: string, d: Decision) => {
    try {
      await conn(hostId).call("permission", { sessionId, requestId, ...d });
    } catch (e: any) {
      Alert.alert("Erro", String(e?.message ?? e));
    }
  };

  const setMode = async (m: PermissionMode) => {
    setModeOpen(false);
    try {
      await conn(hostId).call("set_mode", { sessionId, mode: m });
    } catch (e: any) {
      Alert.alert("Erro", String(e?.message ?? e));
    }
  };

  const close = () =>
    Alert.alert("Encerrar sessão?", "O processo no PC será finalizado. A conversa continua no histórico para retomar depois.", [
      { text: "Cancelar", style: "cancel" },
      {
        text: "Encerrar",
        style: "destructive",
        onPress: async () => {
          await conn(hostId).call("close", { sessionId }).catch(() => undefined);
          router.back();
        },
      },
    ]);

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={90}>
      <Stack.Screen
        options={{
          headerTitle: () => (
            <View style={{ maxWidth: 240 }}>
              <Text style={styles.hTitle} numberOfLines={1}>
                {session.title}
              </Text>
              <Text style={styles.hSub} numberOfLines={1}>
                {account?.name ?? session.accountId} · {shortPath(session.cwd)}
              </Text>
            </View>
          ),
          headerRight: () => (
            <Pressable onPress={close} hitSlop={10}>
              <Text style={{ color: colors.danger, fontWeight: "600" }}>Encerrar</Text>
            </Pressable>
          ),
        }}
      />
      <View style={[styles.strip, { borderLeftColor: account?.color ?? colors.accent }]}>
        <Dot color={st.color} />
        <Text style={[styles.stripText, { color: st.color }]}>{st.label}</Text>
        <Text style={styles.stripText}>· {providerLabel[session.provider] ?? session.provider}</Text>
        {session.model ? <Text style={styles.stripText}>· {session.model}</Text> : null}
        {session.costUsd ? <Text style={styles.stripText}>· US$ {session.costUsd.toFixed(2)}</Text> : null}
      </View>

      <FlatList
        inverted
        data={items}
        keyExtractor={(e) => e.id}
        renderItem={({ item }) => <EventItem ev={item} result={item.toolUseId ? results.get(item.toolUseId) : undefined} />}
        contentContainerStyle={{ padding: 12 }}
        ListHeaderComponent={
          <View>
            {session.pendingPermissions.map((p) => (
              <PermissionCard key={p.requestId} req={p} onDecide={(d) => decide(p.requestId, d)} />
            ))}
          </View>
        }
      />

      <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        <View style={styles.toolbar}>
          <Pressable onPress={() => setModeOpen(true)} style={styles.modeBtn} disabled={ended}>
            <Text style={styles.modeText}>Modo: {mode?.label ?? session.permissionMode}</Text>
          </Pressable>
          {busy ? (
            <Pressable
              onPress={() => conn(hostId).call("interrupt", { sessionId }).catch(() => undefined)}
              style={[styles.modeBtn, { borderColor: colors.danger }]}
            >
              <Text style={[styles.modeText, { color: colors.danger }]}>■ Parar</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder={ended ? "Sessão encerrada" : busy ? "Enviar mensagem (entra na fila)…" : "Responder…"}
            placeholderTextColor={colors.muted}
            multiline
            editable={!ended && online}
          />
          <Pressable onPress={send} disabled={!text.trim() || sending || ended} style={[styles.send, (!text.trim() || ended) && { opacity: 0.4 }]}>
            <Text style={styles.sendText}>↑</Text>
          </Pressable>
        </View>
      </View>

      <Modal visible={modeOpen} transparent animationType="fade" onRequestClose={() => setModeOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setModeOpen(false)}>
          <View style={styles.sheet}>
            <Text style={styles.sheetTitle}>Modo de permissão</Text>
            {PERMISSION_MODES.map((m) => (
              <Pressable key={m.mode} onPress={() => setMode(m.mode)} style={styles.sheetItem}>
                <Text style={[styles.sheetLabel, m.mode === session.permissionMode && { color: colors.accent }]}>{m.label}</Text>
                <Text style={styles.sheetHint}>{m.hint}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  gone: { color: colors.muted, textAlign: "center", marginTop: 48 },
  hTitle: { color: colors.text, fontWeight: "700", fontSize: 16 },
  hSub: { color: colors.muted, fontSize: 12 },
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderLeftWidth: 4,
    backgroundColor: colors.card,
    flexWrap: "wrap",
  },
  stripText: { color: colors.muted, fontSize: 12 },
  inputBar: { borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card, paddingHorizontal: 8, paddingTop: 6 },
  toolbar: { flexDirection: "row", gap: 8, marginBottom: 6 },
  modeBtn: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4 },
  modeText: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  inputRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  input: {
    flex: 1,
    color: colors.text,
    backgroundColor: colors.bg,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxHeight: 140,
    fontSize: 15,
  },
  send: { backgroundColor: colors.accent, width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  sendText: { color: "#fff", fontSize: 20, fontWeight: "700" },
  backdrop: { flex: 1, backgroundColor: "#0008", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.card, padding: 16, borderTopLeftRadius: 16, borderTopRightRadius: 16, gap: 4 },
  sheetTitle: { color: colors.text, fontWeight: "700", fontSize: 16, marginBottom: 8 },
  sheetItem: { paddingVertical: 10 },
  sheetLabel: { color: colors.text, fontSize: 15, fontWeight: "600" },
  sheetHint: { color: colors.muted, fontSize: 12 },
});

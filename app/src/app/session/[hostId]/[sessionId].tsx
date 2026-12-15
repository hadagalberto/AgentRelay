import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Haptics from "expo-haptics";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PermissionCard, type Decision } from "@/components/PermissionCard";
import { Timeline } from "@/components/Timeline";
import { StatusIcon } from "@/components/SessionRow";
import { PERMISSION_MODES, type ChatEvent, type PermissionMode } from "@/lib/protocol";
import { conn, sessionKey, useStore } from "@/lib/store";
import { alpha, makeStyles, providerLabel, shortPath, statusInfo, useColors } from "@/lib/theme";

const EMPTY: ChatEvent[] = [];

/** Respostas rápidas quando o agente terminou o turno. */
const QUICK_REPLIES = ["Pode continuar", "Rode os testes", "Faça o commit", "Resuma o que mudou"];

export default function SessionScreen() {
  const styles = useStyles();
  const colors = useColors();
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

  if (!session) {
    return (
      <View style={styles.screen}>
        <Text style={styles.gone}>{online ? "Esta sessão foi encerrada." : "PC desconectado. Tentando reconectar…"}</Text>
      </View>
    );
  }

  const st = statusInfo(colors)[session.status];
  const busy = session.status === "running" || session.status === "starting" || session.status === "waiting_input";
  const ended = session.status === "closed" || session.status === "error";
  const mode = PERMISSION_MODES.find((m) => m.mode === (session.permissionMode ?? "default"));

  const send = async (override?: string) => {
    const t = (override ?? text).trim();
    if (!t) return;
    setSending(true);
    try {
      Haptics.selectionAsync().catch(() => undefined);
      await conn(hostId).call("send", { sessionId, text: t });
      if (override === undefined) setText("");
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
            <Pressable onPress={close} hitSlop={10} accessibilityLabel="Encerrar sessão" style={styles.headerBtn}>
              <Ionicons name="stop-circle-outline" size={22} color={colors.muted} />
            </Pressable>
          ),
        }}
      />
      <View style={styles.strip}>
        <StatusIcon status={session.pendingPermissions.length ? "waiting_input" : session.status} colors={colors} />
        <Text style={[styles.stripText, { color: st.color, fontWeight: "600" }]}>{st.label}</Text>
        <Text style={styles.stripText}>· {providerLabel[session.provider] ?? session.provider}</Text>
        {session.model ? <Text style={styles.stripText}>· {session.model}</Text> : null}
        {session.costUsd ? <Text style={[styles.stripText, { marginLeft: "auto" }]}>US$ {session.costUsd.toFixed(2)}</Text> : null}
      </View>

      <Timeline
        events={events}
        working={session.status === "running" || session.status === "starting"}
        header={
          session.pendingPermissions.length ? (
            <View>
              {session.pendingPermissions.map((p) => (
                <PermissionCard key={p.requestId} req={p} onDecide={(d) => decide(p.requestId, d)} />
              ))}
            </View>
          ) : null
        }
      />

      <View style={[styles.inputBar, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        {session.status === "idle" && !text && online ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quick} keyboardShouldPersistTaps="handled">
            {QUICK_REPLIES.map((q) => (
              <Pressable key={q} onPress={() => send(q)} disabled={sending} style={styles.quickBtn}>
                <Text style={styles.quickText}>{q}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        <View style={styles.composer}>
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder={ended ? "Sessão encerrada" : !online ? "PC desconectado…" : busy ? "Mandar mensagem (entra na fila)…" : "Continuar a conversa…"}
            placeholderTextColor={colors.faint}
            multiline
            editable={!ended && online}
          />
          <View style={styles.composerBar}>
            <Pressable onPress={() => setModeOpen(true)} style={styles.modeBtn} disabled={ended} hitSlop={4}>
              <Ionicons name="shield-checkmark-outline" size={14} color={colors.muted} />
              <Text style={styles.modeText}>{mode?.label ?? session.permissionMode}</Text>
            </Pressable>
            {busy ? (
              <Pressable
                onPress={() => conn(hostId).call("interrupt", { sessionId }).catch(() => undefined)}
                style={[styles.modeBtn, { backgroundColor: alpha(colors.danger, 0.12) }]}
                hitSlop={4}
              >
                <Ionicons name="stop" size={12} color={colors.danger} />
                <Text style={[styles.modeText, { color: colors.danger }]}>Parar</Text>
              </Pressable>
            ) : null}
            <View style={{ flex: 1 }} />
            <Pressable
              onPress={() => send()}
              disabled={!text.trim() || sending || ended}
              style={[styles.send, (!text.trim() || ended) && { backgroundColor: colors.cardAlt }]}
              accessibilityLabel="Enviar"
            >
              <Ionicons name="arrow-up" size={18} color={!text.trim() || ended ? colors.faint : colors.bg} />
            </Pressable>
          </View>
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

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  gone: { color: colors.muted, textAlign: "center", marginTop: 48 },
  hTitle: { color: colors.text, fontWeight: "700", fontSize: 16 },
  hSub: { color: colors.muted, fontSize: 12 },
  headerBtn: { padding: 4 },
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.bg,
    flexWrap: "wrap",
  },
  stripText: { color: colors.muted, fontSize: 12.5 },
  inputBar: { backgroundColor: colors.bg, paddingHorizontal: 12, paddingTop: 6 },
  quick: { gap: 8, paddingBottom: 8 },
  quickBtn: { backgroundColor: colors.card, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  quickText: { color: colors.text, fontSize: 13.5 },
  composer: { backgroundColor: colors.card, borderRadius: 22, borderWidth: 1, borderColor: colors.border, padding: 8, gap: 6 },
  composerBar: { flexDirection: "row", alignItems: "center", gap: 8 },
  modeBtn: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: colors.cardAlt, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  modeText: { color: colors.muted, fontSize: 12.5, fontWeight: "600" },
  input: { color: colors.text, paddingHorizontal: 6, paddingTop: 4, paddingBottom: 4, maxHeight: 140, fontSize: 15.5, minHeight: 36 },
  send: { backgroundColor: colors.text, width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  backdrop: { flex: 1, backgroundColor: "#00000088", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.card, padding: 16, borderTopLeftRadius: 16, borderTopRightRadius: 16, gap: 4 },
  sheetTitle: { color: colors.text, fontWeight: "700", fontSize: 16, marginBottom: 8 },
  sheetItem: { paddingVertical: 10 },
  sheetLabel: { color: colors.text, fontSize: 15, fontWeight: "600" },
  sheetHint: { color: colors.muted, fontSize: 12 },
}));

import { Ionicons } from "@expo/vector-icons";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PermissionCard } from "@/components/PermissionCard";
import { Timeline } from "@/components/Timeline";
import { Button, PulseDot } from "@/components/ui";
import type { ChatEvent, PcLink, SessionInfo } from "@/lib/protocol";
import { conn, ConnectionError, sessionKey, useStore } from "@/lib/store";
import { makeStyles, mono, useColors } from "@/lib/theme";

const NO_LINK: PcLink = { linked: false, permissions: [] };

/**
 * Mostra uma sessão do histórico do PC. Se ela ainda está aberta no terminal ou no Desktop,
 * acompanha ao vivo. Aberta com `agentrelay claude`, o celular conversa nela e aprova pedidos
 * sem parar o terminal; senão, dá para continuar numa cópia ou assumi-la.
 */
export default function Transcript() {
  const styles = useStyles();
  const colors = useColors();
  const { hostId, accountId, nativeId, cwd, title } = useLocalSearchParams<{
    hostId: string;
    accountId: string;
    nativeId: string;
    cwd: string;
    title: string;
  }>();
  const [events, setEvents] = useState<ChatEvent[] | null>(null);
  const [live, setLive] = useState(false);
  const [resuming, setResuming] = useState<"fork" | "take" | null>(null);
  const [link, setLink] = useState<PcLink>(NO_LINK);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const online = useStore((s) => s.hostState[hostId]?.conn === "online");
  // Bridge antigo ignoraria o "fork" e assumiria a sessão original: só oferece a cópia se ele sabe fazer.
  // Só com a conexão atual confirmada (hello): durante uma reconexão o bridge pode ser outro.
  const canFork = useStore(
    (s) => s.hostState[hostId]?.conn === "online" && !!s.hostState[hostId]?.server?.features?.includes("fork"),
  );
  const setFocused = useStore((s) => s.setFocused);
  const insets = useSafeAreaInsets();
  const focusKey = sessionKey(hostId, `pc:${nativeId}`);

  // Pedidos de permissão desta sessão só deixam de virar notificação quando a tela mostra os cartões
  // do terminal: vínculo confirmado e na mesma cópia. Antes da resposta do follow, ou com o terminal
  // em outra cópia, a notificação continua valendo.
  const showsPcRequests = link.linked && !link.otherCopy;
  useFocusEffect(
    useCallback(() => {
      setFocused(showsPcRequests ? focusKey : undefined);
      return () => setFocused(undefined);
    }, [focusKey, showsPcRequests, setFocused]),
  );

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
          onLink(l) {
            if (alive) setLink(l);
          },
          onError(e) {
            if (!alive) return;
            setLive(false);
            setLink(NO_LINK);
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

  /** `fork`: continua numa cópia e deixa a sessão do PC como está. */
  const resume = async (fork: boolean) => {
    if (!cwd) {
      Alert.alert("Pasta desconhecida", "Não sei em qual pasta esta sessão rodou.");
      return;
    }
    setResuming(fork ? "fork" : "take");
    try {
      const info = await conn(hostId).call<SessionInfo>("resume", {
        accountId,
        nativeId,
        cwd,
        fork,
        title: fork ? `${title || "Sessão do PC"} (cópia)` : title,
      });
      router.replace({ pathname: "/session/[hostId]/[sessionId]", params: { hostId, sessionId: info.id } });
    } catch (e: any) {
      Alert.alert("Não foi possível retomar", String(e?.message ?? e));
    } finally {
      setResuming(null);
    }
  };

  const sendToPc = async () => {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    try {
      await conn(hostId).call("pc_send", { accountId, nativeId, text: t, linkId: link.linkId });
      setText("");
    } catch (e: any) {
      Alert.alert("Não foi possível enviar", String(e?.message ?? e));
    } finally {
      setSending(false);
    }
  };

  const decide = async (requestId: string, allow: boolean) => {
    try {
      await conn(hostId).call("pc_permission", { accountId, nativeId, requestId, allow, linkId: link.linkId });
    } catch (e: any) {
      Alert.alert("Não foi possível responder", String(e?.message ?? e));
    }
  };

  const linked = link.linked && online;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : "height"} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: title || "Sessão do PC" }} />
      {live && (
        <View style={styles.liveBar}>
          <PulseDot color={online ? colors.ok : colors.muted} active={online} size={7} />
          <Text style={styles.liveText}>
            {!online
              ? "PC desconectado, tentando reconectar…"
              : linked
                ? "Ao vivo e ligada ao terminal do PC"
                : link.otherCopy
                  ? "Ao vivo, mas o terminal ligado está em outra cópia desta sessão"
                  : "Ao vivo: mostrando o que acontece nesta sessão no PC"}
          </Text>
        </View>
      )}
      {events === null ? (
        <View style={{ marginTop: 32, alignItems: "center", gap: 8 }}>
          <ActivityIndicator color={colors.muted} />
          {!online ? <Text style={styles.note}>Esperando o PC conectar…</Text> : null}
        </View>
      ) : (
        <Timeline
          events={events}
          header={
            linked && link.permissions.length ? (
              <View>
                {link.permissions.map((p) => (
                  <PermissionCard key={p.requestId} req={p} onDecide={(d) => decide(p.requestId, d.allow)} />
                ))}
              </View>
            ) : null
          }
        />
      )}
      {linked ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 8) }]}>
          <View style={styles.composer}>
            <TextInput
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder="Mandar para a sessão no PC…"
              placeholderTextColor={colors.faint}
              multiline
              editable={!sending}
            />
            <Pressable
              onPress={sendToPc}
              disabled={!text.trim() || sending}
              style={[styles.send, !text.trim() && { backgroundColor: colors.cardAlt }]}
              accessibilityLabel="Enviar"
            >
              {sending ? (
                <ActivityIndicator size="small" color={colors.bg} />
              ) : (
                <Ionicons name="arrow-up" size={18} color={!text.trim() ? colors.faint : colors.bg} />
              )}
            </Pressable>
          </View>
          <Text style={styles.note}>
            A sessão continua no terminal: você e quem estiver no PC escrevem na mesma conversa. Se a mensagem não aparecer
            aqui em alguns segundos, o Claude Code recusou o canal (veja o README).
          </Text>
        </View>
      ) : (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          {link.otherCopy ? (
            <Text style={styles.note}>
              Esta sessão está aberta num terminal do PC, mas numa cópia gravada em outra pasta de perfil. Daqui não dá para
              conversar com ele nem assumi-la: responda os pedidos dele no PC, ou continue numa cópia.
            </Text>
          ) : (
            <Text style={styles.note}>
              Para conversar nesta mesma sessão sem pará-la, abra-a no PC com{" "}
              <Text style={styles.code}>agentrelay claude</Text> (uma que já existe:{" "}
              <Text style={styles.code}>agentrelay claude -- --resume</Text>). Daqui, dá para continuar numa cópia, e a do PC
              segue como está, ou assumi-la depois de fechá-la no PC.
            </Text>
          )}
          <View style={styles.buttons}>
            {!link.otherCopy && (
              <Button
                title="Assumir"
                kind="secondary"
                onPress={() => resume(false)}
                loading={resuming === "take"}
                disabled={!!resuming}
                style={{ flex: 1 }}
              />
            )}
            <Button
              title="Continuar numa cópia"
              onPress={() =>
                canFork
                  ? resume(true)
                  : Alert.alert("Atualize o AgentRelay no PC", "Continuar numa cópia precisa da versão nova do bridge (npm i -g @hadagalberto.junior/agentrelay).")
              }
              kind={canFork ? "primary" : "secondary"}
              loading={resuming === "fork"}
              disabled={!!resuming}
              style={{ flex: 1.6 }}
            />
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  footer: { padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  note: { color: colors.muted, fontSize: 12 },
  code: { color: colors.text, fontFamily: mono, fontSize: 12 },
  buttons: { flexDirection: "row", gap: 8 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    backgroundColor: colors.bg,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 6,
  },
  input: { flex: 1, color: colors.text, paddingHorizontal: 8, paddingVertical: 6, maxHeight: 140, fontSize: 15.5, minHeight: 36 },
  send: { backgroundColor: colors.text, width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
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
  liveText: { color: colors.muted, fontSize: 12 },
}));

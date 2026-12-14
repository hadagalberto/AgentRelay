import { memo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ChatEvent } from "@/lib/protocol";
import { colors } from "@/lib/theme";

/** Um item da conversa. Ferramentas e resultados aparecem compactos e expandem ao toque. */
export const EventItem = memo(function EventItem({ ev, result }: { ev: ChatEvent; result?: ChatEvent }) {
  const [open, setOpen] = useState(false);

  switch (ev.kind) {
    case "user":
      return (
        <View style={[styles.bubble, styles.user]}>
          <Text style={styles.text} selectable>
            {ev.text}
          </Text>
        </View>
      );
    case "assistant":
      return (
        <View style={styles.assistant}>
          <Text style={styles.text} selectable>
            {ev.text}
          </Text>
        </View>
      );
    case "thinking":
      return (
        <Pressable onPress={() => setOpen(!open)} style={styles.thinking}>
          <Text style={styles.small}>💭 {open ? ev.text : "Pensando… (toque para ver)"}</Text>
        </Pressable>
      );
    case "tool_use": {
      const failed = result?.isError;
      const icon = !result ? "⏳" : failed ? "⚠️" : "✓";
      return (
        <Pressable onPress={() => setOpen(!open)} style={styles.tool}>
          <Text style={styles.toolTitle} numberOfLines={open ? undefined : 2}>
            <Text style={{ color: failed ? colors.danger : colors.muted }}>{icon} </Text>
            {ev.text}
          </Text>
          {open ? (
            <View style={{ gap: 6, marginTop: 6 }}>
              {ev.input ? (
                <Text style={styles.code} selectable>
                  {ev.input}
                </Text>
              ) : null}
              {result?.text ? (
                <Text style={[styles.code, failed && { color: colors.danger }]} selectable>
                  {result.text}
                </Text>
              ) : null}
            </View>
          ) : null}
        </Pressable>
      );
    }
    case "tool_result":
      return null; // exibido junto do tool_use correspondente
    case "result":
      return (
        <View style={styles.resultRow}>
          <View style={styles.line} />
          <Text style={[styles.small, ev.isError && { color: colors.danger }]}>
            {ev.text}
            {ev.durationMs ? ` · ${(ev.durationMs / 1000).toFixed(0)}s` : ""}
          </Text>
          <View style={styles.line} />
        </View>
      );
    case "error":
      return (
        <View style={[styles.bubble, styles.error]}>
          <Text style={[styles.text, { color: colors.danger }]} selectable>
            {ev.text}
          </Text>
        </View>
      );
    default:
      return <Text style={[styles.small, { textAlign: "center", marginVertical: 4 }]}>{ev.text}</Text>;
  }
});

const styles = StyleSheet.create({
  bubble: { borderRadius: 14, padding: 12, marginVertical: 4, maxWidth: "88%" },
  user: { backgroundColor: colors.userBubble, alignSelf: "flex-end" },
  assistant: { marginVertical: 6, paddingHorizontal: 2 },
  error: { backgroundColor: colors.danger + "22", alignSelf: "stretch", maxWidth: "100%" },
  text: { color: colors.text, fontSize: 15, lineHeight: 21 },
  small: { color: colors.muted, fontSize: 12 },
  thinking: { paddingVertical: 4 },
  tool: {
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginVertical: 3,
  },
  toolTitle: { color: colors.text, fontSize: 13, fontFamily: "monospace" },
  code: {
    color: colors.muted,
    fontSize: 12,
    fontFamily: "monospace",
    backgroundColor: colors.bg,
    padding: 8,
    borderRadius: 6,
  },
  resultRow: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 8 },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
});

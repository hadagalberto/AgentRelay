import { memo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ChatEvent } from "@/lib/protocol";
import { alpha, makeStyles, useColors } from "@/lib/theme";
import { Markdown } from "./Markdown";
import { ToolCall } from "./ToolCall";

/** Um item da conversa. Ferramentas e raciocínio aparecem compactos e expandem ao toque. */
export const EventItem = memo(function EventItem({ ev, result }: { ev: ChatEvent; result?: ChatEvent }) {
  const styles = useStyles();
  const colors = useColors();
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
          <Markdown text={ev.text ?? ""} />
        </View>
      );
    case "thinking":
      return (
        <Pressable onPress={() => setOpen(!open)} style={styles.thinking}>
          <Text style={styles.thinkingHead}>{open ? "▾" : "▸"} Raciocínio</Text>
          {open ? (
            <Text style={styles.thinkingText} selectable>
              {ev.text}
            </Text>
          ) : null}
        </Pressable>
      );
    case "tool_use":
      return <ToolCall ev={ev} result={result} />;
    case "tool_result":
      return null; // exibido junto do tool_use correspondente
    case "result": {
      const bits = [
        ev.text,
        ev.durationMs ? formatDuration(ev.durationMs) : undefined,
        ev.costUsd ? `US$ ${ev.costUsd.toFixed(2)}` : undefined,
      ].filter(Boolean);
      return (
        <View style={styles.resultRow}>
          <View style={styles.line} />
          <Text style={[styles.small, ev.isError && { color: colors.danger }]}>{bits.join(" · ")}</Text>
          <View style={styles.line} />
        </View>
      );
    }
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

function formatDuration(ms: number) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}min ${s % 60}s`;
}

const useStyles = makeStyles((colors) => ({
  bubble: { borderRadius: 16, paddingVertical: 10, paddingHorizontal: 14, marginVertical: 6, maxWidth: "86%" },
  user: { backgroundColor: colors.userBubble, alignSelf: "flex-end", borderBottomRightRadius: 4 },
  assistant: { marginVertical: 6, paddingHorizontal: 2 },
  error: { backgroundColor: alpha(colors.danger, 0.13), alignSelf: "stretch", maxWidth: "100%" },
  text: { color: colors.text, fontSize: 15, lineHeight: 22 },
  small: { color: colors.muted, fontSize: 12 },
  thinking: { paddingVertical: 4, gap: 4 },
  thinkingHead: { color: colors.muted, fontSize: 12, fontWeight: "600" },
  thinkingText: { color: colors.muted, fontSize: 13, lineHeight: 19, fontStyle: "italic", borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 10 },
  resultRow: { flexDirection: "row", alignItems: "center", gap: 8, marginVertical: 10 },
  line: { flex: 1, height: 1, backgroundColor: colors.border },
}));

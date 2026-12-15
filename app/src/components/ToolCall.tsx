import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { compactDiff, diffStats, lineDiff, type DiffLine } from "@/lib/diff";
import type { ChatEvent } from "@/lib/protocol";
import { alpha, makeStyles, mono, useColors } from "@/lib/theme";

const ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  Bash: "terminal-outline",
  Read: "document-text-outline",
  Write: "document-outline",
  Edit: "create-outline",
  MultiEdit: "create-outline",
  NotebookEdit: "create-outline",
  Glob: "search-outline",
  Grep: "search-outline",
  WebFetch: "globe-outline",
  WebSearch: "globe-outline",
  Task: "git-network-outline",
  Agent: "git-network-outline",
  TodoWrite: "checkbox-outline",
};

function parseInput(ev: ChatEvent): Record<string, any> | undefined {
  if (!ev.input) return undefined;
  try {
    const v = JSON.parse(ev.input);
    return v && typeof v === "object" ? v : undefined;
  } catch {
    return undefined; // entrada truncada pelo bridge
  }
}

/** Diff da ferramenta de edição, se der para montar a partir da entrada. */
function editDiff(name: string | undefined, input?: Record<string, any>): DiffLine[] | undefined {
  if (!input) return undefined;
  if (name === "Edit" && typeof input.old_string === "string" && typeof input.new_string === "string")
    return lineDiff(input.old_string, input.new_string);
  if (name === "MultiEdit" && Array.isArray(input.edits))
    return input.edits.flatMap((e: any, i: number) => [
      ...(i ? [{ t: " " as const, s: "⋯" }] : []),
      ...lineDiff(String(e?.old_string ?? ""), String(e?.new_string ?? "")),
    ]);
  if (name === "Write" && typeof input.content === "string")
    return input.content.split("\n").map((s: string) => ({ t: "+" as const, s }));
  return undefined;
}

/** Uma chamada de ferramenta: linha compacta que abre o detalhe (diff, comando, saída). */
export function ToolCall({ ev, result }: { ev: ChatEvent; result?: ChatEvent }) {
  const styles = useStyles();
  const colors = useColors();
  const [open, setOpen] = useState(false);
  const name = ev.toolName ?? ev.text?.split(" ")[0];
  const input = useMemo(() => parseInput(ev), [ev]);
  const diff = useMemo(() => editDiff(name, input), [name, input]);
  const stats = diff ? diffStats(diff) : undefined;
  const failed = result?.isError;
  const target = describe(name, ev, input);

  return (
    <Pressable onPress={() => setOpen(!open)} style={[styles.box, failed && { borderColor: alpha(colors.danger, 0.5) }]}>
      <View style={styles.head}>
        <View style={[styles.icon, failed && { backgroundColor: alpha(colors.danger, 0.15) }]}>
          <Ionicons name={ICONS[name ?? ""] ?? "construct-outline"} size={14} color={failed ? colors.danger : colors.muted} />
        </View>
        <Text style={styles.name}>{name}</Text>
        <Text style={styles.target} numberOfLines={open ? 3 : 1}>
          {target}
        </Text>
        {stats ? (
          <Text style={styles.stats}>
            <Text style={{ color: colors.added }}>+{stats.add}</Text> <Text style={{ color: colors.removed }}>−{stats.del}</Text>
          </Text>
        ) : null}
        {!result ? (
          <ActivityIndicator size="small" color={colors.muted} />
        ) : (
          <Ionicons name={failed ? "close" : "checkmark"} size={15} color={failed ? colors.danger : colors.ok} />
        )}
      </View>
      {open ? (
        <View style={{ gap: 6, marginTop: 8 }}>
          {diff ? (
            <DiffView lines={diff} />
          ) : name === "Bash" && typeof input?.command === "string" ? (
            <Code text={`$ ${input.command}`} />
          ) : ev.input ? (
            <Code text={ev.input} />
          ) : null}
          {result?.text ? <Code text={result.text} color={failed ? colors.danger : colors.muted} max={60} /> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

function describe(name: string | undefined, ev: ChatEvent, input?: Record<string, any>) {
  const path = input?.file_path ?? input?.notebook_path;
  if (typeof path === "string") return path.split(/[\\/]/).slice(-2).join("/");
  if (name === "Bash" && typeof input?.command === "string") return input.command;
  const rest = ev.text && name && ev.text.startsWith(name) ? ev.text.slice(name.length).replace(/^[:\s]+/, "") : ev.text;
  return rest ?? "";
}

function Code({ text, color, max = 80 }: { text: string; color?: string; max?: number }) {
  const styles = useStyles();
  const colors = useColors();
  const lines = text.split("\n");
  const shown = lines.length > max ? [...lines.slice(0, max), `… mais ${lines.length - max} linha(s)`].join("\n") : text;
  return (
    <ScrollView horizontal style={styles.code} showsHorizontalScrollIndicator={false}>
      <Text style={[styles.codeText, { color: color ?? colors.text }]} selectable>
        {shown}
      </Text>
    </ScrollView>
  );
}

const DIFF_PREVIEW = 150;

function DiffView({ lines }: { lines: DiffLine[] }) {
  const styles = useStyles();
  const colors = useColors();
  const [all, setAll] = useState(false);
  const full = useMemo(() => compactDiff(lines), [lines]);
  const rows = all ? full : full.slice(0, DIFF_PREVIEW);
  const hidden = full.length - rows.length;
  return (
    <ScrollView horizontal style={styles.code} showsHorizontalScrollIndicator={false}>
      <View>
        {rows.map((l, i) => (
          <Text
            key={i}
            selectable
            style={[
              styles.codeText,
              l.t === "+" && { backgroundColor: alpha(colors.added, 0.14), color: colors.added },
              l.t === "-" && { backgroundColor: alpha(colors.removed, 0.14), color: colors.removed },
              l.t === "…" && { color: colors.muted, fontStyle: "italic" },
            ]}
          >
            {l.t === "…" ? `   ⋯ ${l.s}` : `${l.t} ${l.s}`}
          </Text>
        ))}
        {hidden > 0 ? (
          <Pressable onPress={() => setAll(true)} hitSlop={6}>
            <Text style={[styles.codeText, { color: colors.accent, paddingTop: 4 }]}>Mostrar mais {hidden} linha(s)</Text>
          </Pressable>
        ) : null}
      </View>
    </ScrollView>
  );
}

const useStyles = makeStyles((colors) => ({
  box: { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 8, marginVertical: 3 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  icon: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: colors.cardAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  iconText: { color: colors.accentSoft, fontSize: 12, fontWeight: "700", fontFamily: mono },
  name: { color: colors.text, fontSize: 13, fontWeight: "700" },
  target: { color: colors.muted, fontSize: 12.5, fontFamily: mono, flex: 1 },
  stats: { fontSize: 12, fontFamily: mono },
  code: { backgroundColor: colors.codeBg, borderRadius: 8, padding: 8 },
  codeText: { fontSize: 12, lineHeight: 17, fontFamily: mono },
}));

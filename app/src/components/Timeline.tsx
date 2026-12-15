import { memo, useMemo, useState, type ReactElement } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import type { ChatEvent } from "@/lib/protocol";
import { makeStyles } from "@/lib/theme";
import { EventItem } from "./EventItem";

type Row = { id: string; ev: ChatEvent } | { id: string; steps: ChatEvent[] };

const MAX_GROUP = 40;
const isStep = (e: ChatEvent) => e.kind === "tool_use" || e.kind === "thinking";

/**
 * Junta sequências longas de ferramentas e raciocínio num bloco "N passos" que abre ao toque,
 * para a resposta do agente não se perder no meio das chamadas. A última sequência fica aberta
 * enquanto o agente trabalha.
 */
function buildRows(events: ChatEvent[], minGroup: number): Row[] {
  const rows: Row[] = [];
  let run: ChatEvent[] = [];
  const flush = () => {
    if (run.length >= minGroup) rows.push({ id: `g${run[0].id}`, steps: run });
    else for (const e of run) rows.push({ id: e.id, ev: e });
    run = [];
  };
  for (const e of events) {
    if (e.kind === "tool_result") continue; // aparece junto do tool_use
    if (isStep(e)) {
      run.push(e);
      // Grupos de tamanho limitado, para a FlatList continuar virtualizando sequências enormes.
      if (run.length >= MAX_GROUP) flush();
    } else {
      flush();
      rows.push({ id: e.id, ev: e });
    }
  }
  flush();
  return rows;
}

export function Timeline({
  events,
  working,
  header,
}: {
  events: ChatEvent[];
  /** O agente ainda está trabalhando: a última sequência de passos fica aberta. */
  working?: boolean;
  header?: ReactElement | null;
}) {
  const { rows, results } = useMemo(() => {
    const results = new Map<string, ChatEvent>();
    for (const e of events) if (e.kind === "tool_result" && e.toolUseId) results.set(e.toolUseId, e);
    return { rows: buildRows(events, 3).reverse(), results };
  }, [events]);

  return (
    <FlatList
      inverted
      data={rows}
      keyExtractor={(r) => r.id}
      renderItem={({ item, index }) =>
        "ev" in item ? (
          <EventItem ev={item.ev} result={item.ev.toolUseId ? results.get(item.ev.toolUseId) : undefined} />
        ) : (
          <Steps steps={item.steps} results={results} live={!!working && index === 0} />
        )
      }
      contentContainerStyle={{ padding: 12 }}
      ListHeaderComponent={header ?? undefined}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
    />
  );
}

const Steps = memo(function Steps({
  steps,
  results,
  live,
}: {
  steps: ChatEvent[];
  results: Map<string, ChatEvent>;
  live: boolean;
}) {
  const styles = useStyles();
  const [open, setOpen] = useState<boolean | null>(null);
  const expanded = open ?? live;
  const tools = steps.filter((s) => s.kind === "tool_use");
  const failed = tools.filter((t) => t.toolUseId && results.get(t.toolUseId)?.isError).length;
  const names = [...new Set(tools.map((t) => t.toolName ?? "?"))].slice(0, 4).join(", ");
  const last = steps[steps.length - 1];
  return (
    <View style={styles.wrap}>
      <Pressable onPress={() => setOpen(!expanded)} style={styles.head} hitSlop={6}>
        <Text style={styles.chev}>{expanded ? "▾" : "▸"}</Text>
        <Text style={styles.title}>
          {tools.length} passo{tools.length === 1 ? "" : "s"}
        </Text>
        <Text style={styles.names} numberOfLines={1}>
          {names}
        </Text>
        {failed ? <Text style={styles.failed}>{failed} com erro</Text> : null}
      </Pressable>
      {expanded ? (
        <View style={styles.body}>
          {steps.map((e) => (
            <EventItem key={e.id} ev={e} result={e.toolUseId ? results.get(e.toolUseId) : undefined} />
          ))}
        </View>
      ) : last.kind === "tool_use" && live ? (
        <EventItem ev={last} result={last.toolUseId ? results.get(last.toolUseId) : undefined} />
      ) : null}
    </View>
  );
});

const useStyles = makeStyles((colors) => ({
  wrap: { marginVertical: 4 },
  head: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 },
  chev: { color: colors.muted, fontSize: 12, width: 10 },
  title: { color: colors.text, fontSize: 13, fontWeight: "700" },
  names: { color: colors.muted, fontSize: 12.5, flex: 1 },
  failed: { color: colors.danger, fontSize: 12, fontWeight: "600" },
  body: { borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 10, marginLeft: 4 },
}));

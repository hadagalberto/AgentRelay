import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { PermissionRequest } from "@/lib/protocol";
import { alpha, makeStyles, mono, useColors } from "@/lib/theme";
import { Button } from "./ui";

export interface Decision {
  allow: boolean;
  always?: boolean;
  message?: string;
  answers?: Record<string, string>;
}

/** Pedido de permissão de ferramenta, ou pergunta do agente (AskUserQuestion). */
export function PermissionCard({ req, onDecide }: { req: PermissionRequest; onDecide: (d: Decision) => Promise<void> }) {
  const styles = useStyles();
  const colors = useColors();
  const [busy, setBusy] = useState(false);
  const [showInput, setShowInput] = useState(false);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});

  const decide = async (d: Decision) => {
    setBusy(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    try {
      await onDecide(d);
    } finally {
      setBusy(false);
    }
  };

  if (req.questions?.length) {
    const toggle = (q: string, label: string, multi?: boolean) =>
      setPicked((p) => {
        const cur = p[q] ?? [];
        return { ...p, [q]: multi ? (cur.includes(label) ? cur.filter((x) => x !== label) : [...cur, label]) : [label] };
      });
    const answers: Record<string, string> = {};
    for (const q of req.questions) {
      const vals = [...(picked[q.question] ?? []), ...(other[q.question]?.trim() ? [other[q.question].trim()] : [])];
      if (vals.length) answers[q.question] = vals.join(", ");
    }
    const complete = req.questions.every((q) => answers[q.question]);
    return (
      <View style={[styles.card, { borderColor: colors.info }]}>
        {req.questions.map((q) => (
          <View key={q.question} style={{ gap: 8, marginBottom: 12 }}>
            {q.header ? <Text style={styles.header}>{q.header}</Text> : null}
            <Text style={styles.title}>{q.question}</Text>
            {q.options.map((o) => {
              const on = picked[q.question]?.includes(o.label);
              return (
                <Pressable
                  key={o.label}
                  onPress={() => toggle(q.question, o.label, q.multiSelect)}
                  style={[styles.option, on && { borderColor: colors.info, backgroundColor: alpha(colors.info, 0.13) }]}
                >
                  <Text style={styles.optLabel}>
                    {q.multiSelect ? (on ? "☑ " : "☐ ") : on ? "◉ " : "○ "}
                    {o.label}
                  </Text>
                  {o.description ? <Text style={styles.optDesc}>{o.description}</Text> : null}
                </Pressable>
              );
            })}
            <TextInput
              placeholder="Outra resposta…"
              placeholderTextColor={colors.muted}
              style={styles.input}
              value={other[q.question] ?? ""}
              onChangeText={(t) => setOther((o) => ({ ...o, [q.question]: t }))}
            />
          </View>
        ))}
        <View style={styles.row}>
          <Button title="Pular" kind="secondary" small onPress={() => decide({ allow: false, message: "O usuário pulou a pergunta." })} disabled={busy} style={{ flex: 1 }} />
          <Button title="Responder" small onPress={() => decide({ allow: true, answers })} disabled={!complete} loading={busy} style={{ flex: 2 }} />
        </View>
      </View>
    );
  }

  const isPlan = req.toolName === "ExitPlanMode";
  let planText: string | undefined;
  if (isPlan) {
    try {
      planText = JSON.parse(req.input).plan;
    } catch {
      /* ignora */
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.header}>{isPlan ? "Plano para aprovar" : `Permissão: ${req.toolName}`}</Text>
      {planText ? (
        <ScrollView style={{ maxHeight: 260 }}>
          <Text style={styles.body} selectable>
            {planText}
          </Text>
        </ScrollView>
      ) : (
        <Pressable onPress={() => setShowInput(!showInput)}>
          <Text style={styles.summary} numberOfLines={showInput ? undefined : 4}>
            {req.summary}
          </Text>
          {showInput ? (
            <ScrollView style={{ maxHeight: 240 }}>
              <Text style={styles.code} selectable>
                {req.input}
              </Text>
            </ScrollView>
          ) : (
            <Text style={styles.more}>ver detalhes</Text>
          )}
        </Pressable>
      )}
      <View style={styles.row}>
        <Button title="Negar" kind="danger" small onPress={() => decide({ allow: false })} disabled={busy} style={{ flex: 1 }} />
        {req.canAlwaysAllow && !isPlan ? (
          <Button title="Sempre" kind="secondary" small onPress={() => decide({ allow: true, always: true })} disabled={busy} style={{ flex: 1 }} />
        ) : null}
        <Button title={isPlan ? "Aprovar plano" : "Permitir"} small onPress={() => decide({ allow: true })} loading={busy} style={{ flex: 1.3 }} />
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: {
    backgroundColor: colors.card,
    borderColor: colors.warn,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 8,
    marginBottom: 8,
  },
  header: { color: colors.warn, fontSize: 12, fontWeight: "700", textTransform: "uppercase" },
  title: { color: colors.text, fontSize: 15, fontWeight: "600" },
  summary: { color: colors.text, fontFamily: mono, fontSize: 13 },
  body: { color: colors.text, fontSize: 14, lineHeight: 20 },
  more: { color: colors.accent, fontSize: 12, marginTop: 4 },
  code: { color: colors.muted, fontFamily: mono, fontSize: 12, marginTop: 6 },
  row: { flexDirection: "row", gap: 8, marginTop: 4 },
  option: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, gap: 2 },
  optLabel: { color: colors.text, fontSize: 14, fontWeight: "600" },
  optDesc: { color: colors.muted, fontSize: 12 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    padding: 10,
    color: colors.text,
    fontSize: 14,
  },
}));

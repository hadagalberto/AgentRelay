import { memo, type ReactNode } from "react";
import { Linking, ScrollView, Text, View } from "react-native";
import { makeStyles, mono, useColors, type Palette } from "@/lib/theme";

/**
 * Markdown leve para as respostas do agente: títulos, listas, citações, blocos de código,
 * `código`, **negrito**, *itálico* e links. Sem dependências nativas.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const styles = useStyles();
  const colors = useColors();
  // Textos muito grandes saem como texto simples, para o parser não travar a conversa.
  if (text.length > MAX_MARKDOWN) {
    return (
      <Text style={styles.text} selectable>
        {text}
      </Text>
    );
  }
  return <View style={{ gap: 6 }}>{parseBlocks(text).map((b, i) => renderBlock(b, i, styles, colors))}</View>;
});

const MAX_MARKDOWN = 50_000;

type Block =
  | { t: "code"; lang: string; body: string }
  | { t: "h"; level: number; text: string }
  | { t: "li"; marker: string; indent: number; text: string }
  | { t: "quote"; text: string }
  | { t: "hr" }
  | { t: "p"; text: string };

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ t: "p", text: para.join("\n") });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.match(/^\s*(`{3,}|~{3,})\s*([\w+-]*)/);
    if (fence) {
      flush();
      // Fecha só com o mesmo caractere, comprimento igual ou maior e nada além de espaços depois.
      const ch = fence[1][0] === "`" ? "`" : "~";
      const close = new RegExp(`^\\s*\\${ch}{${fence[1].length},}\\s*$`);
      const body: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i])) body.push(lines[i++]);
      out.push({ t: "code", lang: fence[2], body: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      flush();
      out.push({ t: "h", level: h[1].length, text: h[2] });
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push({ t: "hr" });
      continue;
    }
    const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      flush();
      const marker = /\d/.test(li[2]) ? li[2].replace(")", ".") : "•";
      out.push({ t: "li", marker, indent: Math.min(3, Math.floor(li[1].length / 2)), text: li[3] });
      continue;
    }
    const q = line.match(/^>\s?(.*)$/);
    if (q) {
      flush();
      const prev = out[out.length - 1];
      if (prev?.t === "quote") prev.text += "\n" + q[1];
      else out.push({ t: "quote", text: q[1] });
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

type Styles = ReturnType<typeof useStyles>;

function renderBlock(b: Block, i: number, styles: Styles, colors: Palette): ReactNode {
  switch (b.t) {
    case "code":
      return (
        <View key={i} style={styles.codeBox}>
          {b.lang ? <Text style={styles.codeLang}>{b.lang}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Text style={styles.code} selectable>
              {b.body}
            </Text>
          </ScrollView>
        </View>
      );
    case "h":
      return (
        <Text key={i} style={[styles.text, styles.h, b.level <= 2 && styles.h1]} selectable>
          {inline(b.text, styles)}
        </Text>
      );
    case "li":
      return (
        <View key={i} style={[styles.li, { paddingLeft: b.indent * 14 }]}>
          <Text style={[styles.text, styles.marker]}>{b.marker}</Text>
          <Text style={[styles.text, { flex: 1 }]} selectable>
            {inline(b.text, styles)}
          </Text>
        </View>
      );
    case "quote":
      return (
        <View key={i} style={styles.quote}>
          <Text style={[styles.text, { color: colors.muted }]} selectable>
            {inline(b.text, styles)}
          </Text>
        </View>
      );
    case "hr":
      return <View key={i} style={styles.hr} />;
    default:
      return (
        <Text key={i} style={styles.text} selectable>
          {inline(b.text, styles)}
        </Text>
      );
  }
}

// Cada trecho para no próximo delimitador do mesmo tipo, então a busca é linear mesmo com muitos "[" ou "*" sem par.
// O primeiro grupo é um escape de pontuação ("\*", "\[", "\\"): como a busca anda da esquerda para a direita,
// ele é consumido antes que o caractere escapado possa abrir negrito, itálico ou link.
const INLINE =
  /(\\[!-/:-@[-`{-~])|(`[^`\n]+`)|(\*\*(?:[^*\\\n]|\\.)+\*\*)|(__(?:[^_\\\n]|\\.)+__)|(\*(?:[^*\s\\]|\\.)(?:[^*\\\n]|\\.)*\*)|(\[(?:[^[\]\\\n]|\\.)+\]\(https?:\/\/[^)\s]+\))|(https?:\/\/[^\s)]+)/g;

const unescape = (t: string) => t.replace(/\\([!-/:-@[-`{-~])/g, "$1");

function inline(s: string, styles: Styles): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let k = 0;
  let plain = "";
  const flush = () => {
    if (plain) out.push(plain);
    plain = "";
  };
  for (const m of s.matchAll(INLINE)) {
    const idx = m.index ?? 0;
    if (idx > last) plain += s.slice(last, idx);
    const tok = m[0];
    last = idx + tok.length;
    if (m[1]) {
      plain += tok[1];
      continue;
    }
    flush();
    if (m[2]) out.push(<Text key={k++} style={styles.inlineCode}>{tok.slice(1, -1)}</Text>);
    else if (m[3] || m[4]) out.push(<Text key={k++} style={styles.bold}>{unescape(tok.slice(2, -2))}</Text>);
    else if (m[5]) out.push(<Text key={k++} style={styles.italic}>{unescape(tok.slice(1, -1))}</Text>);
    else {
      const link = m[6] ? tok.match(/^\[((?:[^\]\\]|\\.)+)\]\(([^)]+)\)$/) : null;
      const label = link ? unescape(link[1]) : tok;
      const url = link ? link[2] : tok;
      out.push(
        <Text key={k++} style={styles.link} onPress={() => Linking.openURL(url).catch(() => undefined)}>
          {label}
        </Text>,
      );
    }
  }
  if (last < s.length) plain += s.slice(last);
  flush();
  return out;
}

const useStyles = makeStyles((colors) => ({
  text: { color: colors.text, fontSize: 15, lineHeight: 22 },
  h: { fontWeight: "700", fontSize: 16, marginTop: 4 },
  h1: { fontSize: 18 },
  li: { flexDirection: "row", gap: 8 },
  marker: { color: colors.muted, minWidth: 14 },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.border, paddingLeft: 10 },
  hr: { height: 1, backgroundColor: colors.border, marginVertical: 6 },
  codeBox: { backgroundColor: colors.codeBg, borderRadius: 10, borderWidth: 1, borderColor: colors.border, padding: 10, gap: 4 },
  codeLang: { color: colors.muted, fontSize: 11, fontWeight: "600", textTransform: "uppercase" },
  code: { color: colors.text, fontFamily: mono, fontSize: 12.5, lineHeight: 18 },
  inlineCode: { fontFamily: mono, fontSize: 13.5, backgroundColor: colors.cardAlt, color: colors.accentSoft },
  bold: { fontWeight: "700" },
  italic: { fontStyle: "italic" },
  link: { color: colors.info, textDecorationLine: "underline" },
}));

import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, Pressable, Text, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { alpha, makeStyles, useColors } from "@/lib/theme";

export type IconName = keyof typeof Ionicons.glyphMap;

/**
 * Botões neutros, como no app do Cursor: o principal é sólido na cor do texto
 * (branco no escuro, preto no claro); o secundário é uma superfície discreta.
 */
export function Button({
  title,
  onPress,
  kind = "primary",
  disabled,
  loading,
  style,
  small,
  icon,
}: {
  title: string;
  onPress?: () => void;
  kind?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  loading?: boolean;
  style?: ViewStyle;
  small?: boolean;
  icon?: IconName;
}) {
  const styles = useStyles();
  const colors = useColors();
  const bg = kind === "primary" ? colors.text : kind === "secondary" ? colors.card : kind === "danger" ? alpha(colors.danger, 0.12) : "transparent";
  const fg = kind === "primary" ? colors.bg : kind === "danger" ? colors.danger : kind === "ghost" ? colors.accent : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: bg, opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
        kind === "secondary" && { borderWidth: 1, borderColor: colors.border },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.btnInner}>
          {icon ? <Ionicons name={icon} size={small ? 15 : 17} color={fg} /> : null}
          <Text style={[styles.btnText, small && { fontSize: 13.5 }, { color: fg }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function Chip({
  label,
  color,
  active,
  onPress,
}: {
  label: string;
  color?: string;
  active?: boolean;
  onPress?: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        active ? { backgroundColor: colors.text, borderColor: colors.text } : { backgroundColor: colors.card, borderColor: colors.border },
        pressed && { opacity: 0.75 },
      ]}
    >
      {color ? <View style={[styles.dot, { backgroundColor: color }]} /> : null}
      <Text style={[styles.chipText, { color: active ? colors.bg : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

/** Ponto que pulsa enquanto algo está em andamento. */
export function PulseDot({ color, size = 8, active = true }: { color: string; size?: number; active?: boolean }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!active) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, v]);
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      {active ? (
        <Animated.View
          style={{
            position: "absolute",
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
            transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] }) }],
          }}
        />
      ) : null}
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}

/** Círculo com a inicial da conta, na cor dela. */
export function Avatar({ name, color, size = 32 }: { name: string; color?: string; size?: number }) {
  const colors = useColors();
  const c = color ?? colors.accent;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: alpha(c, 0.16),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: c, fontWeight: "700", fontSize: size * 0.42 }}>{(name.trim()[0] ?? "?").toUpperCase()}</Text>
    </View>
  );
}

export function Empty({ icon, title, hint, children }: { icon?: IconName; title: string; hint?: string; children?: ReactNode }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.empty}>
      {icon ? <Ionicons name={icon} size={30} color={colors.faint} /> : null}
      <Text style={styles.emptyTitle}>{title}</Text>
      {hint ? <Text style={styles.emptyHint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <Text style={styles.section}>{children}</Text>;
}

/** Grupo de linhas com cantos arredondados, como nos ajustes do sistema. */
export function Group({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const styles = useStyles();
  return <View style={[styles.group, style]}>{children}</View>;
}

/** Linha de um `Group`: ícone, título, detalhe à direita e toque opcional. */
export function GroupRow({
  icon,
  iconColor,
  title,
  subtitle,
  right,
  onPress,
  first,
}: {
  icon?: IconName;
  iconColor?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  first?: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.groupRow, !first && styles.groupSep, pressed && { backgroundColor: colors.cardAlt }]}
    >
      {icon ? <Ionicons name={icon} size={19} color={iconColor ?? colors.muted} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={styles.groupTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.groupSub} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
      {onPress && !right ? <Ionicons name="chevron-forward" size={16} color={colors.faint} /> : null}
    </Pressable>
  );
}

/** Cabeçalho de aba com título grande, como nos apps nativos. */
export function ScreenHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
      <View style={{ flex: 1 }}>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? <Text style={styles.headerSub}>{subtitle}</Text> : null}
      </View>
      {right ? <View style={styles.headerRight}>{right}</View> : null}
    </View>
  );
}

/** Botão redondo só com ícone (cabeçalhos e barras). */
export function IconButton({ name, onPress, color, label }: { name: IconName; onPress?: () => void; color?: string; label: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Pressable onPress={onPress} accessibilityLabel={label} hitSlop={8} style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.6 }]}>
      <Ionicons name={name} size={20} color={color ?? colors.text} />
    </Pressable>
  );
}

const useStyles = makeStyles((colors) => ({
  btn: { paddingVertical: 13, paddingHorizontal: 18, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  btnSmall: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10 },
  btnInner: { flexDirection: "row", alignItems: "center", gap: 6 },
  btnText: { fontWeight: "600", fontSize: 15 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: 13.5, fontWeight: "500" },
  dot: { width: 7, height: 7, borderRadius: 4 },
  empty: { alignItems: "center", paddingHorizontal: 32, paddingVertical: 56, gap: 10 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: "600", textAlign: "center" },
  emptyHint: { color: colors.muted, fontSize: 14, lineHeight: 20, textAlign: "center", marginBottom: 6 },
  section: { color: colors.muted, fontSize: 13.5, fontWeight: "500", marginTop: 20, marginBottom: 8 },
  group: { backgroundColor: colors.card, borderRadius: 14, overflow: "hidden" },
  groupRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 13 },
  groupSep: { borderTopWidth: 1, borderTopColor: colors.border },
  groupTitle: { color: colors.text, fontSize: 15.5 },
  groupSub: { color: colors.muted, fontSize: 13, marginTop: 2 },
  header: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: 16, paddingBottom: 10, backgroundColor: colors.bg },
  headerTitle: { color: colors.text, fontSize: 30, fontWeight: "700", letterSpacing: -0.6 },
  headerSub: { color: colors.muted, fontSize: 13.5, marginTop: 2 },
  headerRight: { flexDirection: "row", gap: 10, paddingBottom: 4 },
  iconBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.card, alignItems: "center", justifyContent: "center" },
}));

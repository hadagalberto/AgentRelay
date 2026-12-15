import Ionicons from "@expo/vector-icons/Ionicons";
import { Tabs } from "expo-router";
import type { ColorValue } from "react-native";
import { useShallow } from "zustand/react/shallow";
import { pendingCount, useStore } from "@/lib/store";
import { useColors } from "@/lib/theme";

type IconName = keyof typeof Ionicons.glyphMap;

function icon(on: IconName, off: IconName) {
  return function TabIcon({ color, focused, size }: { color: ColorValue; focused: boolean; size: number }) {
    return <Ionicons name={focused ? on : off} color={color as string} size={size - 2} />;
  };
}

/** Navegação principal por abas: Sessões, Histórico e PCs. */
export default function TabsLayout() {
  const pending = useStore(useShallow((s) => pendingCount(s)));
  const colors = useColors();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.tabBar, borderTopColor: colors.border, borderTopWidth: 1, elevation: 0 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Sessões",
          tabBarIcon: icon("chatbubbles", "chatbubbles-outline"),
          tabBarBadge: pending || undefined,
          tabBarBadgeStyle: { backgroundColor: colors.warn, color: "#000", fontWeight: "700", fontSize: 11 },
        }}
      />
      <Tabs.Screen name="history" options={{ title: "Histórico", tabBarIcon: icon("time", "time-outline") }} />
      <Tabs.Screen name="hosts" options={{ title: "PCs", tabBarIcon: icon("desktop", "desktop-outline") }} />
    </Tabs>
  );
}

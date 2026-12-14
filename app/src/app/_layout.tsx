import * as Notifications from "expo-notifications";
import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { AppState } from "react-native";
import { setupNotifications } from "@/lib/notify";
import { reconnectAll, useStore } from "@/lib/store";
import { colors } from "@/lib/theme";

function openFromNotification(resp: Notifications.NotificationResponse | null) {
  const key = resp?.notification.request.content.data?.key;
  if (typeof key === "string" && key.includes("~")) {
    const [hostId, sessionId] = key.split("~");
    router.push({ pathname: "/session/[hostId]/[sessionId]", params: { hostId, sessionId } });
  }
}

export default function RootLayout() {
  const init = useStore((s) => s.init);

  useEffect(() => {
    init();
    setupNotifications().catch(() => undefined);

    const appState = AppState.addEventListener("change", (st) => {
      if (st === "active") reconnectAll();
    });
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      if (r.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) openFromNotification(r);
    });
    const last = Notifications.getLastNotificationResponse();
    if (last) {
      openFromNotification(last);
      Notifications.clearLastNotificationResponse();
    }
    return () => {
      appState.remove();
      sub.remove();
    };
  }, [init]);

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.text,
          headerTitleStyle: { fontWeight: "700" },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: "AgentRelay" }} />
        <Stack.Screen name="new" options={{ title: "Nova sessão", presentation: "modal" }} />
        <Stack.Screen name="history" options={{ title: "Histórico" }} />
        <Stack.Screen name="hosts" options={{ title: "PCs conectados" }} />
        <Stack.Screen name="pair" options={{ title: "Parear PC", presentation: "modal" }} />
        <Stack.Screen name="session/[hostId]/[sessionId]" options={{ title: "" }} />
        <Stack.Screen name="transcript" options={{ title: "Sessão antiga" }} />
      </Stack>
    </>
  );
}

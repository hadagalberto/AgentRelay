// Notificações locais: pedidos de permissão e turnos concluídos.
// Funcionam enquanto o app está aberto ou recém-minimizado (a conexão WebSocket
// vive no app). Push com o app fechado está no roadmap do README.
import * as Notifications from "expo-notifications";
import { AndroidImportance } from "expo-notifications";
import { AppState, Platform } from "react-native";
import type { PermissionRequest, SessionInfo } from "./protocol";

let ready = false;

export async function setupNotifications() {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("permissions", {
      name: "Pedidos de aprovação",
      importance: AndroidImportance.HIGH,
    });
    await Notifications.setNotificationChannelAsync("turns", {
      name: "Turnos concluídos",
      importance: AndroidImportance.DEFAULT,
    });
  }
  const cur = await Notifications.getPermissionsAsync();
  if (!cur.granted) await Notifications.requestPermissionsAsync();
  ready = true;
}

function title(session: SessionInfo, accountName?: string) {
  return accountName ? `${accountName} · ${session.title}` : session.title;
}

export function notifyPermission(
  key: string,
  req: PermissionRequest,
  session: SessionInfo,
  accountName: string | undefined,
  visible: boolean,
) {
  if (!ready || (visible && AppState.currentState === "active")) return;
  Notifications.scheduleNotificationAsync({
    content: {
      title: req.questions ? `❓ ${title(session, accountName)}` : `🔐 ${title(session, accountName)}`,
      body: req.questions ? req.summary : `Quer usar ${req.toolName}: ${req.summary}`,
      data: { key },
      ...(Platform.OS === "android" ? { channelId: "permissions" } : {}),
    },
    trigger: null,
  }).catch(() => undefined);
}

/**
 * Pedido de permissão numa sessão aberta no terminal do PC com `agentrelay claude`.
 * `key` só serve para não avisar quando a tela dessa sessão está aberta: a notificação não
 * leva `data.key`, porque a sessão do PC não tem tela de sessão do app para abrir.
 */
export function notifyPcPermission(key: string, req: PermissionRequest, hostName: string, visible: boolean) {
  if (!ready || (visible && AppState.currentState === "active")) return;
  Notifications.scheduleNotificationAsync({
    content: {
      title: `🔐 ${hostName} · sessão no terminal`,
      body: `Quer usar ${req.toolName}: ${req.summary}`,
      data: { pc: key },
      ...(Platform.OS === "android" ? { channelId: "permissions" } : {}),
    },
    trigger: null,
  }).catch(() => undefined);
}

export function notifyTurnDone(key: string, session: SessionInfo, accountName?: string) {
  if (!ready || AppState.currentState === "active") return;
  Notifications.scheduleNotificationAsync({
    content: {
      title: `✅ ${title(session, accountName)}`,
      body: session.lastText || "Turno concluído",
      data: { key },
      ...(Platform.OS === "android" ? { channelId: "turns" } : {}),
    },
    trigger: null,
  }).catch(() => undefined);
}

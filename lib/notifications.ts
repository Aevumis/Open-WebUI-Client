import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";
import { STORAGE_KEYS } from "./storage-keys";

const CHANNEL = "messages";

/** What a tap opens. */
export type NotificationTarget =
  | { screen: "chat"; serverId: string; chatId: string }
  | { screen: "outbox"; serverId: string };

/**
 * Asks once, when the first message is queued: that is when a notification makes sense to people.
 */
export async function askForNotifications(): Promise<void> {
  try {
    if (await AsyncStorage.getItem(STORAGE_KEYS.NOTIFICATIONS_ASKED)) return;
    await AsyncStorage.setItem(STORAGE_KEYS.NOTIFICATIONS_ASKED, "1");
    await ensureChannel(); // Android only shows its prompt once a channel exists.
    await Notifications.requestPermissionsAsync();
  } catch (e) {
    logWarn("notifications", "permission request failed", { error: getErrorMessage(e) });
  }
}

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Queued messages",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

/** Shows a notification on this device, replacing one with the same id. Never put chat text in it. */
export async function notify(n: {
  id: string;
  title: string;
  body: string;
  target: NotificationTarget;
}): Promise<void> {
  try {
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    await ensureChannel();
    await Notifications.scheduleNotificationAsync({
      identifier: n.id,
      content: { title: n.title, body: n.body, data: n.target },
      trigger: Platform.OS === "android" ? { channelId: CHANNEL } : null,
    });
  } catch (e) {
    logWarn("notifications", "not shown", { error: getErrorMessage(e) });
  }
}

export function parseTarget(data: unknown): NotificationTarget | null {
  const { screen, serverId, chatId } = (data ?? {}) as Record<string, unknown>;
  if (typeof serverId !== "string") return null;
  if (screen === "outbox") return { screen, serverId };
  if (screen === "chat" && typeof chatId === "string" && /^[0-9a-fA-F-]+$/.test(chatId)) {
    return { screen, serverId, chatId };
  }
  return null;
}

const targetOf = (r: Notifications.NotificationResponse | null) =>
  parseTarget(r?.notification.request.content.data);

/** The notification that started the app, if any. Returns it only once. */
export function takeLaunchTarget(): NotificationTarget | null {
  if (Platform.OS === "web") return null;
  const target = targetOf(Notifications.getLastNotificationResponse());
  if (target) Notifications.clearLastNotificationResponse();
  return target;
}

export function onNotificationTap(open: (t: NotificationTarget) => void): () => void {
  if (Platform.OS === "web") return () => {};
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const target = targetOf(r);
    if (!target) return;
    Notifications.clearLastNotificationResponse();
    open(target);
  });
  return () => sub.remove();
}

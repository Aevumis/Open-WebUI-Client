import { router, Stack } from "expo-router";
import React, { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { ShareReceiver } from "../components/ShareReceiver";
import { registerBackgroundTask } from "../lib/background-task";
import { migrateLegacyData, tidyStorage } from "../lib/migrate";
import { onNotificationTap } from "../lib/notifications";

export default function RootLayout() {
  useEffect(() => {
    void migrateLegacyData().then(tidyStorage);
    void registerBackgroundTask();
    return onNotificationTap((t) =>
      t.screen === "chat"
        ? router.dismissTo({ pathname: "/client", params: { id: t.serverId, chat: t.chatId } })
        : router.push({ pathname: "/outbox", params: { id: t.serverId } })
    );
  }, []);
  return (
    <SafeAreaProvider>
      <ErrorBoundary name="Root">
        <ShareReceiver />
        <Stack screenOptions={{ headerShown: false }} />
      </ErrorBoundary>
      <Toast />
    </SafeAreaProvider>
  );
}

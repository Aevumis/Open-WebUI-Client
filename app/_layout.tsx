import { router, Stack } from "expo-router";
import React, { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Toast, { type ToastConfig } from "react-native-toast-message";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { SavedToast } from "../components/SavedToast";
import { ShareReceiver } from "../components/ShareReceiver";
import { registerBackgroundTask } from "../lib/background-task";
import { migrateLegacyData, tidyStorage } from "../lib/migrate";
import { onNotificationTap } from "../lib/notifications";

const TOASTS: ToastConfig = { saved: (params) => <SavedToast {...params} /> };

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
        <Stack screenOptions={{ headerShown: false }}>
          {/* As an overlay, because the server's page has to stay active to search through it:
              Android holds back its messages while another screen replaces it. */}
          <Stack.Screen
            name="share"
            options={{ presentation: "transparentModal", animation: "slide_from_bottom" }}
          />
        </Stack>
      </ErrorBoundary>
      <Toast config={TOASTS} />
    </SafeAreaProvider>
  );
}

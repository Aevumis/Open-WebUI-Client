import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import { Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { ChatList } from "../components/ChatList";
import { LinkButton, ScreenHeader } from "../components/ui";
import { useEngineState } from "../hooks/useServerEngine";
import { getEngine, type ServerEngine } from "../lib/server-engine";
import { getActiveServer } from "../lib/servers";
import { useTheme } from "../lib/theme";

const REASONS = {
  auth: "Open the server and sign in, then try again.",
  offline: "The server can’t be reached right now.",
  server: "The server had a problem. Try again later.",
};

export default function OfflineScreen() {
  const C = useTheme();
  const [engine, setEngine] = useState<ServerEngine | null>(null);
  const state = useEngineState(engine);

  useEffect(() => {
    void getActiveServer().then(async (server) => {
      const active = server && getEngine(server.url);
      await active?.refresh();
      setEngine(active);
    });
  }, []);

  const sync = async (force: boolean) => {
    const result = await engine?.syncNow({ force });
    if (!result) return;
    if (!result.ok) {
      Toast.show({ type: "error", text1: "Couldn’t sync", text2: REASONS[result.reason] });
    } else if (result.failed) {
      Toast.show({
        type: "info",
        text1: `Saved ${result.downloaded} chats`,
        text2: `${result.failed} couldn’t be downloaded. Sync again to retry.`,
      });
    } else {
      Toast.show({
        type: "success",
        text1: result.downloaded ? `Saved ${result.downloaded} chats` : "Already up to date",
      });
    }
  };

  const syncing = state?.sync.status === "syncing";
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={["top", "bottom"]}>
      <ScreenHeader
        title="Saved chats"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      >
        {engine && (
          <>
            <LinkButton
              label={syncing ? "Syncing…" : "Sync"}
              disabled={syncing}
              onPress={() => void sync(false)}
            />
            <LinkButton
              label="Redownload"
              accessibilityLabel="Download all chats again"
              disabled={syncing}
              onPress={() => void sync(true)}
            />
          </>
        )}
      </ScreenHeader>
      {engine && (
        <Text style={{ color: C.muted, fontSize: 12, paddingHorizontal: 12, paddingTop: 8 }}>
          {state?.lastSyncAt
            ? `${engine.host} · synced ${new Date(state.lastSyncAt).toLocaleString()}`
            : `${engine.host} · not synced yet`}
        </Text>
      )}
      <ChatList
        refreshKey={syncing}
        emptyText="Chats are saved here when you open them or when the app syncs."
      />
    </SafeAreaView>
  );
}

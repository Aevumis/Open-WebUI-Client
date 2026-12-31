import * as Haptics from "expo-haptics";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, AppState, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { ChatList } from "../components/ChatList";
import OpenWebUIView from "../components/OpenWebUIView";
import { LinkButton, PrimaryButton } from "../components/ui";
import { useEngineState } from "../hooks/useServerEngine";
import { getEngine, type EngineState, type ServerEngine } from "../lib/server-engine";
import { getServers } from "../lib/servers";
import { usePendingShare } from "../lib/share";
import { useTheme } from "../lib/theme";
import { ServerItem } from "../lib/types";

export default function ClientScreen() {
  const { id, chat } = useLocalSearchParams<{ id: string; chat?: string }>();
  const C = useTheme();
  const [server, setServer] = useState<ServerItem | null>(null);

  useEffect(() => {
    void getServers().then((list) => {
      const found = list.find((s) => s.id === id);
      if (found && getEngine(found.url)) setServer(found);
      else router.replace("/servers");
    });
  }, [id]);

  const engine = server && getEngine(server.url);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={["top", "bottom"]}>
      {server && engine ? (
        <Client key={server.id} server={server} engine={engine} chatId={chat} />
      ) : (
        <ActivityIndicator style={{ flex: 1 }} color={C.accent} />
      )}
    </SafeAreaView>
  );
}

function Client({
  server,
  engine,
  chatId,
}: {
  server: ServerItem;
  engine: ServerEngine;
  chatId?: string;
}) {
  const C = useTheme();
  const state = useEngineState(engine)!;
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Work in the background only while the app is open.
  useEffect(() => {
    let stop: (() => void) | null = null;
    const update = (status: string) => {
      if (status === "active") stop ??= engine.start();
      else if (status === "background") {
        stop?.();
        stop = null;
      }
    };
    update(AppState.currentState === "background" ? "background" : "active");
    const sub = AppState.addEventListener("change", update);
    return () => {
      sub.remove();
      stop?.();
    };
  }, [engine]);

  useFocusEffect(useCallback(() => void engine.refresh(), [engine]));

  useEffect(
    () =>
      engine.onEvent((e) => {
        if (e.type === "sent") {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
          Toast.show({
            type: "success",
            text1: e.count === 1 ? "Queued message sent" : `${e.count} queued messages sent`,
          });
        } else {
          Toast.show({
            type: "error",
            text1: e.count === 1 ? "A message couldn’t be sent" : "Some messages couldn’t be sent",
            text2: "Tap to review it in the outbox.",
            onPress: () => {
              Toast.hide();
              router.push({ pathname: "/outbox", params: { id: server.id } });
            },
          });
        }
      }),
    [engine, server.id]
  );

  const retry = useCallback(() => {
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  }, []);
  const onLoadFailed = useCallback(() => {
    setLoadFailed(true);
    void engine.checkConnection();
  }, [engine]);

  // Come back by ourselves, but only on a change to online: a page that keeps failing on a
  // reachable server would otherwise reload forever.
  const { connection } = state;
  useEffect(() => {
    if (connection === "online") {
      setLoadFailed((failed) => {
        if (failed) setAttempt((n) => n + 1);
        return false;
      });
    }
  }, [connection]);

  const share = usePendingShare();
  const queued = state.pending + state.failed;
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 4,
          borderBottomWidth: 1,
          borderBottomColor: C.separator,
        }}
      >
        <LinkButton label="Servers" onPress={() => router.replace("/servers")} />
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text style={{ color: C.text, fontWeight: "700" }} numberOfLines={1}>
            {server.label || engine.host}
          </Text>
          <StatusLine state={state} />
        </View>
        {queued > 0 && (
          <LinkButton
            label={`Outbox (${queued})`}
            danger={state.failed > 0}
            accessibilityLabel={`Outbox, ${state.pending} waiting, ${state.failed} failed`}
            onPress={() => router.push({ pathname: "/outbox", params: { id: server.id } })}
          />
        )}
        <LinkButton
          label="Saved"
          accessibilityLabel="Saved chats"
          onPress={() => router.push("/offline")}
        />
      </View>
      {loadFailed ? (
        <View style={{ flex: 1 }}>
          <View style={{ padding: 16, gap: 12, backgroundColor: C.card }}>
            <Text style={{ color: C.text, fontWeight: "700" }}>Can’t reach {engine.host}</Text>
            <Text style={{ color: C.muted }}>
              You can read your saved chats. The server will open again when it’s back.
            </Text>
            {share && (
              <Text style={{ color: C.muted }}>
                The text you shared will be added to a new chat then.
              </Text>
            )}
            <PrimaryButton label="Try again" onPress={retry} />
          </View>
          <ChatList host={engine.host} emptyText="No chats from this server are saved yet." />
        </View>
      ) : (
        <OpenWebUIView
          key={attempt}
          engine={engine}
          chatId={chatId}
          online={connection !== "offline"}
          onLoadFailed={onLoadFailed}
        />
      )}
    </>
  );
}

function StatusLine({ state }: { state: EngineState }) {
  const C = useTheme();
  const { sync } = state;
  let text: string | null = null;
  if (state.connection === "offline") text = "Offline";
  else if (sync.status === "syncing") {
    text = sync.progress?.total
      ? `Saving chats ${sync.progress.done + 1} of ${sync.progress.total}`
      : null; // Nothing to download: not worth a flicker every few minutes.
  } else if (state.needsSignIn) text = "Sign in to sync";
  else if (sync.status === "partial") text = `${sync.failed} chats not saved, retrying`;
  else if (sync.status === "error") text = "Sync failed, retrying";
  if (!text) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={{ color: C.muted, fontSize: 11 }}>
      {text}
    </Text>
  );
}

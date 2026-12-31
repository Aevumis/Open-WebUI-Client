import * as Haptics from "expo-haptics";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { ChatList } from "../components/ChatList";
import OpenWebUIView from "../components/OpenWebUIView";
import { LinkButton, PrimaryButton } from "../components/ui";
import { useEngineState } from "../hooks/useServerEngine";
import { getErrorMessage } from "../lib/error-utils";
import type { SessionRequest } from "../lib/session";
import { getEngine, type EngineState, type ServerEngine } from "../lib/server-engine";
import { getServers, onServersChange } from "../lib/servers";
import { usePendingShare } from "../lib/share";
import { useTheme } from "../lib/theme";
import { ServerItem } from "../lib/types";

export default function ClientScreen() {
  const { id, chat, background } = useLocalSearchParams<{
    id: string;
    chat?: string;
    /** Set to start allowing background access right away. */
    background?: string;
  }>();
  const C = useTheme();
  const [server, setServer] = useState<ServerItem | null>(null);
  const [missing, setMissing] = useState(false);

  // This screen stays open underneath the server list, where a server can be renamed or removed.
  useEffect(() => {
    let current = true;
    const update = async () => {
      const found = (await getServers()).find((s) => s.id === id);
      if (!current) return;
      const usable = found && getEngine(found.url) ? found : null;
      setServer(usable);
      setMissing(!usable);
    };
    void update();
    const unsubscribe = onServersChange(() => void update());
    return () => {
      current = false;
      unsubscribe();
    };
  }, [id]);
  useFocusEffect(
    useCallback(() => {
      if (missing) router.replace("/servers");
    }, [missing])
  );

  const engine = server && getEngine(server.url);
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={["top", "bottom"]}>
      {server && engine ? (
        <Client
          key={server.id}
          server={server}
          engine={engine}
          chatId={chat}
          startApproval={!!background}
        />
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
  startApproval,
}: {
  server: ServerItem;
  engine: ServerEngine;
  chatId?: string;
  startApproval: boolean;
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

  const [approval, setApproval] = useState<SessionRequest | null>(null);
  const requestApproval = useCallback(async () => {
    try {
      setApproval(await engine.requestBackground());
    } catch (e) {
      Toast.show({ type: "error", text1: "Couldn’t start", text2: getErrorMessage(e) });
    }
  }, [engine]);
  useEffect(() => {
    if (!startApproval) return;
    router.setParams({ background: undefined });
    void requestApproval();
  }, [startApproval, requestApproval]);

  const finishing = useRef(false);
  const onApproved = async (callbackUrl: string) => {
    if (!approval || finishing.current) return;
    finishing.current = true;
    try {
      await approval.finish(callbackUrl);
      Toast.show({
        type: "success",
        text1: "Background sync is on",
        text2: "You can turn it off in the server’s settings.",
      });
    } catch (e) {
      Toast.show({ type: "error", text1: "Couldn’t turn it on", text2: getErrorMessage(e) });
    } finally {
      finishing.current = false;
      setApproval(null);
    }
  };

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
        <LinkButton label="Servers" onPress={() => router.push("/servers")} />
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
      {!loadFailed && approval && (
        <Notice text="Confirm below to let this app sync and send while it’s closed.">
          <LinkButton label="Cancel" onPress={() => setApproval(null)} />
        </Notice>
      )}
      {!loadFailed && !approval && state.offerBackground && (
        <Notice text="Send queued messages and save chats while the app is closed?">
          <LinkButton label="Not now" onPress={() => void engine.declineBackground()} />
          <LinkButton label="Turn on" onPress={() => void requestApproval()} />
        </Notice>
      )}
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
          approval={approval}
          onApproved={(url) => void onApproved(url)}
          online={connection !== "offline"}
          onLoadFailed={onLoadFailed}
        />
      )}
    </>
  );
}

function Notice({ text, children }: { text: string; children: React.ReactNode }) {
  const C = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: 12,
        backgroundColor: C.card,
      }}
    >
      <Text style={{ flex: 1, color: C.text, fontSize: 13 }}>{text}</Text>
      {children}
    </View>
  );
}

function StatusLine({ state }: { state: EngineState }) {
  const C = useTheme();
  const { sync } = state;
  let text: string | null = null;
  if (state.connection === "offline") text = "Offline";
  else if (sync.status === "syncing") {
    text = sync.progress?.total
      ? `Saving chats ${Math.min(sync.progress.done + 1, sync.progress.total)} of ${sync.progress.total}`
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

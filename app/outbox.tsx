import { router, useLocalSearchParams } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, FlatList, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Toast from "react-native-toast-message";
import { LinkButton, PrimaryButton, ScreenHeader } from "../components/ui";
import { useEngineState } from "../hooks/useServerEngine";
import { getCacheIndex } from "../lib/cache";
import {
  editOutboxItem,
  isSending,
  listOutbox,
  outboxText,
  removeOutboxItem,
  retryOutboxItem,
  type OutboxItem,
} from "../lib/outbox";
import { getEngine, type ServerEngine } from "../lib/server-engine";
import { getServers } from "../lib/servers";
import { useTheme } from "../lib/theme";

export default function OutboxScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const C = useTheme();
  const [engine, setEngine] = useState<ServerEngine | null>(null);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [titles, setTitles] = useState<Map<string, string | null>>(new Map());
  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const state = useEngineState(engine);

  useEffect(() => {
    void getServers().then((list) => {
      const server = list.find((s) => s.id === id);
      setEngine(server ? getEngine(server.url) : null);
    });
    void getCacheIndex().then((index) => setTitles(new Map(index.map((c) => [c.key, c.title]))));
  }, [id]);

  const reload = useCallback(async () => {
    if (engine) setItems(await listOutbox(engine.host));
  }, [engine]);
  // The engine updates its state after every send, so this follows along.
  useEffect(() => void reload(), [reload, state]);

  /** Applies a change unless the message is being sent at this moment. */
  const change = async (item: OutboxItem, fn: () => Promise<void>) => {
    if (isSending(item.id)) {
      Toast.show({ type: "info", text1: "This message is being sent right now" });
      return;
    }
    await fn();
    await engine?.refresh();
    await reload();
    void engine?.drainNow();
  };

  const remove = (item: OutboxItem) =>
    Alert.alert("Delete this message?", "It hasn’t been sent.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => void change(item, () => removeOutboxItem(item.id)),
      },
    ]);

  const status = (item: OutboxItem) => {
    if (item.status === "failed") return `Not sent: ${item.lastError}`;
    if (state?.connection === "offline") return "Waiting for the server";
    if (state?.needsSignIn) return "Waiting for you to sign in";
    return item.lastError ? `Trying again soon: ${item.lastError}` : "Waiting to send";
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={["top", "bottom"]}>
      <ScreenHeader
        title="Outbox"
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      />
      <FlatList
        data={items}
        keyExtractor={(i) => i.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <View style={{ padding: 14, borderBottomWidth: 1, borderBottomColor: C.separator }}>
            <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>
              {titles.get(`${item.host}/${item.chatId}`) || "Chat"} ·{" "}
              {new Date(item.createdAt).toLocaleString()}
            </Text>
            {draft?.id === item.id ? (
              <View style={{ gap: 8, marginVertical: 8 }}>
                <TextInput
                  accessibilityLabel="Message"
                  multiline
                  autoFocus
                  value={draft.text}
                  onChangeText={(text) => setDraft({ id: item.id, text })}
                  style={{
                    minHeight: 80,
                    maxHeight: 240,
                    padding: 12,
                    borderWidth: 1,
                    borderRadius: 10,
                    borderColor: C.border,
                    color: C.text,
                    textAlignVertical: "top",
                  }}
                />
                <PrimaryButton
                  label="Save and send"
                  onPress={() => {
                    const text = draft.text.trim();
                    if (!text) return;
                    void change(item, () => editOutboxItem(item.id, text)).then(() =>
                      setDraft(null)
                    );
                  }}
                />
              </View>
            ) : (
              <Text style={{ color: C.text, marginVertical: 6 }} numberOfLines={6}>
                {outboxText(item.body)}
              </Text>
            )}
            <Text style={{ color: item.status === "failed" ? C.danger : C.muted, fontSize: 12 }}>
              {status(item)}
            </Text>
            <View style={{ flexDirection: "row", gap: 8, marginLeft: -8 }}>
              {(item.status === "failed" || item.lastError) && (
                <LinkButton
                  label="Try again"
                  onPress={() => void change(item, () => retryOutboxItem(item.id))}
                />
              )}
              {draft?.id === item.id ? (
                <LinkButton label="Cancel" onPress={() => setDraft(null)} />
              ) : (
                <LinkButton
                  label="Edit"
                  onPress={() => setDraft({ id: item.id, text: outboxText(item.body) })}
                />
              )}
              <LinkButton danger label="Delete" onPress={() => remove(item)} />
            </View>
          </View>
        )}
        ListEmptyComponent={
          <Text style={{ color: C.muted, textAlign: "center", padding: 32 }}>
            Nothing waiting to be sent.
          </Text>
        }
      />
    </SafeAreaView>
  );
}

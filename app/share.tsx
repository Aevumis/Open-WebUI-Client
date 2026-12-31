import { router, useNavigation } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { Image, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ChatList } from "../components/ChatList";
import { LinkButton } from "../components/ui";
import type { CacheIndexItem } from "../lib/cache";
import { finishShare } from "../lib/finish-share";
import { getActiveServer, getServers, setActiveServer } from "../lib/servers";
import { getPendingShare, setPendingShare, usePendingShare, type Share } from "../lib/share";
import { useTheme } from "../lib/theme";
import type { ServerItem } from "../lib/types";
import { safeGetHost } from "../lib/url-utils";

/** Asks which chat something shared from another app is for. */
export default function ShareScreen() {
  const C = useTheme();
  const share = usePendingShare();
  const [servers, setServers] = useState<ServerItem[]>([]);
  const [server, setServer] = useState<ServerItem | null>(null);
  useEffect(() => {
    void Promise.all([getServers(), getActiveServer()]).then(([all, active]) => {
      setServers(all);
      setServer(active ?? all[0] ?? null);
    });
  }, []);

  const leave = () => (router.canGoBack() ? router.back() : router.replace("/"));

  // Leaving in any way without choosing cancels. Before the screen is gone, or it would open again.
  const navigation = useNavigation();
  useEffect(
    () =>
      navigation.addListener("beforeRemove", () => {
        if (!getPendingShare()?.to) finishShare();
      }),
    [navigation]
  );

  const send = useCallback(
    async (chatId: string | null) => {
      const pending = getPendingShare();
      const host = server && safeGetHost(server.url);
      if (!pending || pending.to || !host) return;
      setPendingShare({ ...pending, to: { host, chatId } });
      await setActiveServer(server.id);
      router.dismissTo({ pathname: "/client", params: { id: server.id } });
    },
    [server]
  );
  const pick = useCallback((chat: CacheIndexItem) => void send(chat.id), [send]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={["top", "bottom"]}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 8,
          borderBottomWidth: 1,
          borderBottomColor: C.separator,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{ flex: 1, fontSize: 17, fontWeight: "700", color: C.text, marginLeft: 8 }}
        >
          Send to…
        </Text>
        <LinkButton label="Cancel" onPress={leave} />
      </View>
      {share && <Preview share={share} />}
      {servers.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingTop: 12, gap: 8 }}
        >
          {servers.map((s) => {
            const selected = s.id === server?.id;
            return (
              <TouchableOpacity
                key={s.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setServer(s)}
                style={{
                  minHeight: 36,
                  justifyContent: "center",
                  paddingHorizontal: 14,
                  borderRadius: 18,
                  backgroundColor: selected ? C.button : C.card,
                }}
              >
                <Text style={{ color: selected ? C.onButton : C.text, fontWeight: "600" }}>
                  {s.label || safeGetHost(s.url)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
      {server && (
        <ChatList
          key={server.id}
          host={safeGetHost(server.url) ?? undefined}
          server={server.url}
          onPick={pick}
          emptyText="No chats yet."
          header={
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => void send(null)}
              style={{ padding: 14, borderBottomWidth: 1, borderBottomColor: C.separator }}
            >
              <Text style={{ color: C.accent, fontWeight: "700" }}>＋ New chat</Text>
            </TouchableOpacity>
          }
        />
      )}
    </SafeAreaView>
  );
}

const THUMBNAIL = 72;

function Preview({ share }: { share: Share }) {
  const C = useTheme();
  if ("text" in share) {
    return (
      <View style={{ padding: 14, backgroundColor: C.card }}>
        <Text style={{ color: C.text }} numberOfLines={3}>
          {share.text}
        </Text>
      </View>
    );
  }
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, backgroundColor: C.card }}
      contentContainerStyle={{ padding: 12, gap: 8 }}
    >
      {share.files.map((f) =>
        f.type.startsWith("image/") ? (
          <Image
            key={f.uri}
            accessibilityLabel={f.name}
            source={{ uri: f.uri }}
            // Decodes photos at this size instead of in full.
            resizeMethod="resize"
            style={{
              width: THUMBNAIL,
              height: THUMBNAIL,
              borderRadius: 8,
              backgroundColor: C.border,
            }}
          />
        ) : (
          <View
            key={f.uri}
            style={{
              height: THUMBNAIL,
              maxWidth: 220,
              justifyContent: "center",
              paddingHorizontal: 12,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: C.border,
            }}
          >
            <Text style={{ color: C.text, fontWeight: "600" }} numberOfLines={2}>
              {f.name}
            </Text>
          </View>
        )
      )}
    </ScrollView>
  );
}

import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Share, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, router } from "expo-router";
import { LinkButton, ScreenHeader } from "../../components/ui";
import { readCachedEntry } from "../../lib/cache";
import { contentText, messagePath } from "../../lib/chat-content";
import { debug, warn } from "../../lib/log";
import { useTheme } from "../../lib/theme";
import Markdown, { type MarkdownProps } from "react-native-markdown-display";

// Render markdown with a library instead of custom parsing

const MessageBubble = React.memo(function MessageBubble({
  role,
  content,
}: {
  role: "user" | "assistant" | string;
  content: string;
}) {
  const C = useTheme();
  const [expanded, setExpanded] = useState(false);
  const markdownStyle = useMemo<MarkdownProps["style"]>(
    () => ({
      body: { color: C.text, fontSize: 14 },
      code_inline: {
        fontFamily: "SpaceMono-Regular",
        backgroundColor: C.code,
        paddingHorizontal: 4,
        color: C.text,
      },
      code_block: {
        fontFamily: "SpaceMono-Regular",
        backgroundColor: C.code,
        borderRadius: 6,
        padding: 10,
        color: C.text,
      },
      heading1: { fontSize: 22, fontWeight: "700", color: C.text },
      heading2: { fontSize: 20, fontWeight: "700", color: C.text },
      heading3: { fontSize: 18, fontWeight: "700", color: C.text },
      link: { color: C.accent },
    }),
    [C]
  );
  const lines = content.split("\n").length;
  const isLong = lines > 10 || content.length > 1200;
  return (
    <View style={{ marginVertical: 8, alignItems: role === "user" ? "flex-end" : "flex-start" }}>
      <View
        style={{
          maxWidth: "90%",
          backgroundColor: role === "user" ? C.userBubble : C.card,
          borderRadius: 12,
          padding: 12,
        }}
      >
        <Markdown style={markdownStyle}>
          {expanded || !isLong ? content : content.split("\n").slice(0, 10).join("\n") + "\n…"}
        </Markdown>
        {isLong && (
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => setExpanded((v) => !v)}
            hitSlop={12}
            style={{ marginTop: 8, alignSelf: "flex-start" }}
          >
            <Text style={{ color: C.accent, fontWeight: "600" }}>
              {expanded ? "Show less" : "Show more"}
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
});

export default function OfflineConversationView() {
  const C = useTheme();
  const params = useLocalSearchParams<{ host?: string; id?: string }>();
  const host = params.host || "";
  const id = params.id || "";

  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState<string>("");
  const [messages, setMessages] = useState<
    { id: string; role: "user" | "assistant" | "system"; content: string }[]
  >([]);

  useEffect(() => {
    (async () => {
      try {
        setLoading(true);
        const entry = await readCachedEntry(host, id);
        if (!entry) {
          warn("offline", "missing cache entry", { host, id });
          setLoading(false);
          return;
        }
        const data = entry.data;
        setTitle(data?.title || data?.chat?.title || id);
        const history = data?.chat?.history;
        const ordered = messagePath(history?.messages ?? {}, history?.currentId).map((m) => ({
          id: m.id,
          role: m.role,
          content: contentText(m.content),
        }));
        setMessages(ordered);
        debug("offline", "loaded offline conversation", { host, id, count: ordered.length });
      } catch (e) {
        warn("offline", "failed to load offline conversation", String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, [host, id]);

  const shareTranscript = async () => {
    try {
      const text = messages.map((m) => `${m.role.toUpperCase()}\n${m.content}`).join("\n\n");
      await Share.share({ message: `${title}\n\n${text}` });
    } catch (e) {
      warn("offline", "share failed", String(e));
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={["top", "bottom"]}>
      <ScreenHeader title={title} onBack={() => router.back()} />

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={C.accent} />
        </View>
      ) : (
        <FlatList
          contentContainerStyle={{ padding: 12 }}
          data={messages}
          keyExtractor={(m) => m.id}
          // Formatting messages is slow, so start with about a screenful.
          initialNumToRender={4}
          maxToRenderPerBatch={4}
          windowSize={7}
          renderItem={({ item }) => <MessageBubble role={item.role} content={item.content} />}
          ListEmptyComponent={
            <Text style={{ padding: 16, color: C.muted }}>No messages in this conversation.</Text>
          }
        />
      )}

      <View
        style={{
          padding: 10,
          borderTopWidth: 1,
          borderTopColor: C.separator,
          backgroundColor: C.card,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <Text style={{ color: C.muted, fontSize: 12, flex: 1 }}>Saved copy</Text>
        <LinkButton label="Share" accessibilityLabel="Share this chat" onPress={shareTranscript} />
      </View>
    </SafeAreaView>
  );
}

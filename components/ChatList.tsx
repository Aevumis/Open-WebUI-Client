import { router } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import {
  FlatList,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  ActivityIndicator,
} from "react-native";
import { searchCache, type CacheIndexItem } from "../lib/cache";
import { SEARCH_DEBOUNCE } from "../lib/constants";
import { getErrorMessage } from "../lib/error-utils";
import { warn as logWarn } from "../lib/log";
import { useTheme } from "../lib/theme";

/** Searchable list of the chats saved on this device. */
export function ChatList({
  host,
  refreshKey,
  emptyText,
}: {
  /** Limit to one server. Without it, all are shown with a filter. */
  host?: string;
  /** Change this to reload, e.g. after a sync. */
  refreshKey?: unknown;
  emptyText: string;
}) {
  const C = useTheme();
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<CacheIndexItem[] | null>(null);
  const [hostFilter, setHostFilter] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        searchCache(query)
          .catch((e) => {
            logWarn("cache", "search failed", { error: getErrorMessage(e) });
            return [];
          })
          .then((found) => {
            if (!cancelled) setItems(found);
          });
      },
      query ? SEARCH_DEBOUNCE : 0
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, refreshKey]);

  const open = useCallback((item: CacheIndexItem) => {
    router.push({ pathname: "/offline/view", params: { host: item.host, id: item.id } });
  }, []);

  if (!items) return <ActivityIndicator style={{ padding: 40 }} color={C.accent} />;

  const hosts = host ? [] : [...new Set(items.map((i) => i.host))];
  const only = host ?? hostFilter;
  const visible = only ? items.filter((i) => i.host === only) : items;

  return (
    <View style={{ flex: 1 }}>
      <TextInput
        accessibilityLabel="Search saved chats"
        placeholder="Search titles and messages"
        placeholderTextColor={C.muted}
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        clearButtonMode="while-editing"
        style={{
          margin: 12,
          paddingHorizontal: 12,
          minHeight: 44,
          borderWidth: 1,
          borderRadius: 10,
          borderColor: C.border,
          color: C.text,
        }}
      />
      {(hosts.length > 1 || hostFilter) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}
        >
          {[null, ...hosts].map((h) => {
            const selected = hostFilter === h;
            return (
              <TouchableOpacity
                key={h ?? "all"}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setHostFilter(h)}
                style={{
                  minHeight: 36,
                  justifyContent: "center",
                  paddingHorizontal: 14,
                  borderRadius: 18,
                  backgroundColor: selected ? C.button : C.card,
                }}
              >
                <Text style={{ color: selected ? C.onButton : C.text, fontWeight: "600" }}>
                  {h ?? "All"}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}
      <FlatList
        data={visible}
        keyExtractor={(it) => it.key}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const title = item.title || "Untitled chat";
          const when = new Date(item.updatedAt).toLocaleString();
          return (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`${title}, updated ${when}`}
              onPress={() => open(item)}
              style={{ padding: 14, borderBottomWidth: 1, borderBottomColor: C.separator }}
            >
              <Text style={{ fontWeight: "600", color: C.text }} numberOfLines={1}>
                {title}
              </Text>
              <Text style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>{when}</Text>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <Text style={{ color: C.muted, textAlign: "center", padding: 32 }}>
            {query ? "No chats match your search." : emptyText}
          </Text>
        }
      />
    </View>
  );
}

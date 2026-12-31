import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LinkButton, PrimaryButton } from "../components/ui";
import { MAX_PARALLEL } from "../lib/constants";
import { countOutbox } from "../lib/outbox";
import { probeServer } from "../lib/reachability";
import {
  getServers,
  parseAddress,
  removeServer,
  saveServers,
  setActiveServer,
} from "../lib/servers";
import { endNativeAccess, hasSession, supportsAppSessions } from "../lib/session";
import { getSettings, setSettings } from "../lib/settings";
import { useTheme } from "../lib/theme";
import { ServerItem } from "../lib/types";
import { safeGetHost } from "../lib/url-utils";

function confirm(title: string, message: string, action: string, destructive = false) {
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      title,
      message,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        {
          text: action,
          style: destructive ? "destructive" : "default",
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) }
    )
  );
}

function Field({ label, ...props }: TextInputProps & { label: string }) {
  const C = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: C.muted, fontSize: 13 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={C.muted}
        style={{
          minHeight: 44,
          paddingHorizontal: 12,
          borderWidth: 1,
          borderRadius: 10,
          borderColor: C.border,
          color: C.text,
        }}
        {...props}
      />
    </View>
  );
}

export default function ServersScreen() {
  const C = useTheme();
  const [servers, setServers] = useState<ServerItem[]>([]);
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const reload = () => getServers().then(setServers);
  useEffect(() => void reload(), []);

  const open = async (id: string) => {
    await setActiveServer(id);
    // Returns to the open server if there is one, with its page as it was.
    router.dismissTo({ pathname: "/client", params: { id } });
  };

  const add = async (url: string) => {
    const list = await getServers();
    const existing = list.find((s) => s.url === url);
    const id = existing?.id ?? String(Date.now());
    if (!existing) await saveServers([...list, { id, url }]);
    await open(id);
  };

  const connect = async () => {
    const parsed = parseAddress(address);
    if (!parsed.ok) return setError(parsed.error);
    setError(null);
    setConnecting(true);
    try {
      for (const url of parsed.candidates) {
        const { reachable, version } = await probeServer(url);
        if (!reachable) continue;
        if (!version) {
          const ok = await confirm(
            "Is this the right address?",
            `${url} answered, but not like Open WebUI. That's normal if you sign in to a proxy first.`,
            "Open anyway"
          );
          if (!ok) return;
        }
        if (url.startsWith("http:")) {
          const ok = await confirm(
            "Connection isn’t encrypted",
            `Others on this network could read what you send to ${safeGetHost(url)}. Only continue on a network you trust.`,
            "Continue"
          );
          if (!ok) return;
        }
        return await add(url);
      }
      const url = parsed.candidates.at(-1)!;
      const ok = await confirm(
        "Can’t reach the server",
        `Nothing answered at ${safeGetHost(url)}. Check the address, and your VPN if you use one.`,
        "Add anyway"
      );
      if (ok) await add(url);
    } finally {
      setConnecting(false);
    }
  };

  const remove = async (item: ServerItem) => {
    const host = safeGetHost(item.url) ?? item.url;
    const { pending, failed } = await countOutbox(host);
    const unsent = pending + failed;
    const ok = await confirm(
      `Remove ${item.label || host}?`,
      "This deletes its saved chats and sign-in from this device." +
        (unsent ? ` ${unsent} unsent message${unsent === 1 ? "" : "s"} will be lost.` : "") +
        " Nothing on the server changes.",
      "Remove",
      true
    );
    if (!ok) return;
    await removeServer(item.id);
    await reload();
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <FlatList
          data={servers}
          keyExtractor={(s) => s.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16 }}
          ListHeaderComponent={
            <View style={{ gap: 12, marginBottom: 20 }}>
              <Text
                accessibilityRole="header"
                style={{ fontSize: 24, fontWeight: "700", color: C.text }}
              >
                {servers.length ? "Servers" : "Connect to Open WebUI"}
              </Text>
              <Field
                label="Server address"
                placeholder="chat.example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="go"
                value={address}
                onChangeText={(v) => {
                  setAddress(v);
                  setError(null);
                }}
                onSubmitEditing={() => void connect()}
              />
              {error && (
                <Text accessibilityRole="alert" style={{ color: C.danger }}>
                  {error}
                </Text>
              )}
              <PrimaryButton label="Connect" busy={connecting} onPress={() => void connect()} />
            </View>
          }
          renderItem={({ item }) => (
            <View style={{ borderTopWidth: 1, borderTopColor: C.separator }}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${item.label || item.url}`}
                  onPress={() => void open(item.id)}
                  style={{ flex: 1, paddingVertical: 14 }}
                >
                  <Text style={{ fontWeight: "600", color: C.text }} numberOfLines={1}>
                    {item.label || safeGetHost(item.url)}
                  </Text>
                  <Text style={{ color: C.muted, fontSize: 12 }} numberOfLines={1}>
                    {item.url}
                  </Text>
                </TouchableOpacity>
                <LinkButton
                  label={editing === item.id ? "Close" : "Settings"}
                  accessibilityLabel={`Settings for ${item.label || item.url}`}
                  onPress={() => setEditing((v) => (v === item.id ? null : item.id))}
                />
              </View>
              {editing === item.id && (
                <ServerSettingsForm
                  item={item}
                  onRemove={() => void remove(item)}
                  onSaved={() => {
                    setEditing(null);
                    void reload();
                  }}
                />
              )}
            </View>
          )}
          ListFooterComponent={
            <View style={{ alignItems: "center", marginTop: 12 }}>
              <LinkButton label="Saved chats" onPress={() => router.push("/offline")} />
            </View>
          }
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function ServerSettingsForm({
  item,
  onSaved,
  onRemove,
}: {
  item: ServerItem;
  onSaved: () => void;
  onRemove: () => void;
}) {
  const C = useTheme();
  const host = safeGetHost(item.url) ?? "";
  const [label, setLabel] = useState(item.label ?? "");
  const [limit, setLimit] = useState("");
  const [parallel, setParallel] = useState("");
  const [autoSync, setAutoSync] = useState(true);

  useEffect(() => {
    void getSettings(host).then((s) => {
      setLimit(String(s.limitConversations));
      setParallel(String(s.parallel));
      setAutoSync(s.fullSyncOnLoad);
    });
  }, [host]);

  const save = async () => {
    const clamp = (v: string, max: number) => {
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) ? Math.max(1, Math.min(max, n)) : undefined;
    };
    const limitConversations = clamp(limit, 500);
    const atOnce = clamp(parallel, MAX_PARALLEL);
    await setSettings(host, {
      ...(limitConversations && { limitConversations }),
      ...(atOnce && { parallel: atOnce }),
      fullSyncOnLoad: autoSync,
    });
    const list = await getServers();
    await saveServers(
      list.map((s) => (s.id === item.id ? { ...s, label: label.trim() || undefined } : s))
    );
    onSaved();
  };

  return (
    <View
      style={{ gap: 12, padding: 12, marginBottom: 12, borderRadius: 10, backgroundColor: C.card }}
    >
      <Field label="Name (optional)" value={label} onChangeText={setLabel} />
      <Field
        label="Recent chats to save (1–500)"
        keyboardType="number-pad"
        value={limit}
        onChangeText={setLimit}
      />
      <Field
        label={`Chats to download at once (1–${MAX_PARALLEL})`}
        keyboardType="number-pad"
        value={parallel}
        onChangeText={setParallel}
      />
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44 }}>
        <Text style={{ color: C.text, flex: 1 }}>Save chats automatically</Text>
        <Switch
          accessibilityLabel="Save chats automatically"
          value={autoSync}
          onValueChange={setAutoSync}
          trackColor={{ true: C.button }}
        />
      </View>
      <BackgroundAccess item={item} />
      <PrimaryButton label="Save" onPress={() => void save()} />
      <View style={{ alignItems: "center" }}>
        <LinkButton danger label="Remove server" onPress={onRemove} />
      </View>
    </View>
  );
}

/** Turns this app's own session on or off. Shown only where that applies. */
function BackgroundAccess({ item }: { item: ServerItem }) {
  const C = useTheme();
  const host = safeGetHost(item.url) ?? "";
  const [state, setState] = useState<"on" | "off" | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const on = await hasSession(host);
      const next = on ? "on" : (await supportsAppSessions(item.url)) ? "off" : null;
      if (!cancelled) setState(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [host, item.url]);

  if (!state) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44 }}>
      <Text style={{ color: C.text, flex: 1 }}>Sync and send while the app is closed</Text>
      <LinkButton
        label={state === "on" ? "Turn off" : "Turn on"}
        accessibilityLabel={`${state === "on" ? "Turn off" : "Turn on"} background sync`}
        onPress={async () => {
          if (state === "on") {
            setState("off");
            await endNativeAccess(item.url);
          } else {
            await setActiveServer(item.id);
            router.dismissTo({
              pathname: "/client",
              params: { id: item.id, background: "1" },
            });
          }
        }}
      />
    </View>
  );
}

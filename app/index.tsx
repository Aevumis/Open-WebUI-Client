import { Redirect } from "expo-router";
import React, { useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";
import { migrateLegacyData } from "../lib/migrate";
import { takeLaunchTarget } from "../lib/notifications";
import { getActiveServer } from "../lib/servers";
import { ServerItem } from "../lib/types";

/** Opens what a tapped notification points to, else the last server, or starts at the server list when there is none. */
export default function Index() {
  const [active, setActive] = useState<ServerItem | null | undefined>(undefined);
  const [target] = useState(takeLaunchTarget);
  useEffect(() => {
    // First, so that messages queued in an older version are counted and sent.
    void migrateLegacyData()
      .then(getActiveServer)
      .then(setActive, () => setActive(null));
  }, []);

  // Only visible for long on the first launch after an update, while saved chats are moved.
  if (active === undefined) return <ActivityIndicator style={{ flex: 1 }} />;
  if (target?.screen === "outbox") {
    return <Redirect href={{ pathname: "/outbox", params: { id: target.serverId } }} />;
  }
  if (target) {
    return (
      <Redirect
        href={{ pathname: "/client", params: { id: target.serverId, chat: target.chatId } }}
      />
    );
  }
  return active ? (
    <Redirect href={{ pathname: "/client", params: { id: active.id } }} />
  ) : (
    <Redirect href="/servers" />
  );
}

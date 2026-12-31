import { router } from "expo-router";
import { useShareIntent } from "expo-share-intent";
import { useEffect } from "react";
import Toast from "react-native-toast-message";
import { migrateLegacyData } from "../lib/migrate";
import { getActiveServer } from "../lib/servers";
import { setPendingShare, shareText } from "../lib/share";

/** Takes text shared from other apps to a new chat on the last used server. */
export function ShareReceiver() {
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent();

  useEffect(() => {
    if (!hasShareIntent) return;
    const text = shareText(shareIntent);
    resetShareIntent();
    if (!text) return;
    setPendingShare(text);
    void (async () => {
      await migrateLegacyData();
      const server = await getActiveServer();
      if (server) router.dismissTo({ pathname: "/client", params: { id: server.id } });
      else {
        Toast.show({
          type: "info",
          text1: "Connect to a server first",
          text2: "The shared text will be added to a new chat.",
        });
      }
    })();
  }, [hasShareIntent, shareIntent, resetShareIntent]);

  return null;
}

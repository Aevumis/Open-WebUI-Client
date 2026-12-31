import { router } from "expo-router";
import { useShareIntent } from "expo-share-intent";
import { useEffect } from "react";
import Toast from "react-native-toast-message";
import { migrateLegacyData } from "../lib/migrate";
import { getActiveServer } from "../lib/servers";
import { setPendingShare, shareFiles, shareText } from "../lib/share";

/** Takes text and files shared from other apps to a new chat on the last used server. */
export function ShareReceiver() {
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent();

  useEffect(() => {
    if (!hasShareIntent) return;
    const text = shareText(shareIntent);
    const files = shareFiles(shareIntent.files ?? []);
    const unreadable = !!shareIntent.files && !files.length;
    resetShareIntent();
    if (unreadable) {
      Toast.show({ type: "error", text1: "Couldn’t read the shared file" });
      return;
    }
    if (!files.length && !text) return;
    setPendingShare(files.length ? { files } : { text });
    void (async () => {
      await migrateLegacyData();
      const server = await getActiveServer();
      if (server) router.dismissTo({ pathname: "/client", params: { id: server.id } });
      else {
        Toast.show({
          type: "info",
          text1: "Connect to a server first",
          text2: "What you shared will be added to a new chat.",
        });
      }
    })();
  }, [hasShareIntent, shareIntent, resetShareIntent]);

  return null;
}

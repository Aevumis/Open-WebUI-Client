import { router, usePathname } from "expo-router";
import { useShareIntent } from "expo-share-intent";
import { useEffect } from "react";
import Toast from "react-native-toast-message";
import { finishShare } from "../lib/finish-share";
import { getServers } from "../lib/servers";
import { setPendingShare, shareFiles, shareText, usePendingShare } from "../lib/share";

/** Takes text and files shared from other apps, and asks which chat they are for. */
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
    finishShare(); // Replaces an earlier one that is still waiting.
    setPendingShare(files.length ? { files } : { text });
  }, [hasShareIntent, shareIntent, resetShareIntent]);

  const share = usePendingShare();
  const unaddressed = !!share && !share.to;
  const pathname = usePathname();
  useEffect(() => {
    // The first screen is about to move on by itself.
    if (!unaddressed || pathname === "/" || pathname === "/share") return;
    let current = true;
    void getServers().then((servers) => {
      if (!current) return;
      if (servers.length) router.navigate("/share");
      else {
        Toast.show({
          type: "info",
          text1: "Connect to a server first",
          text2: "Then choose a chat for what you shared.",
        });
      }
    });
    return () => {
      current = false;
    };
  }, [unaddressed, pathname]);

  return null;
}

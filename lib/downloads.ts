import { AccessibilityInfo } from "react-native";
import Toast from "react-native-toast-message";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";
import { notifyDownload, openDownload, saveToDownloads, shareDownload } from "./native-storage";
import { askForNotifications } from "./notifications";

const PROGRESS_DELAY_MS = 1000;
const SAVED_MS = 6000;
const FAILED_MS = 8000;

let timer: ReturnType<typeof setTimeout> | null = null;
let showing = false;

/** Says that a download is running, but only once it takes long enough to wonder. */
export function setDownloading(active: boolean) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (active && !showing) {
    timer = setTimeout(() => {
      showing = true;
      Toast.show({
        type: "info",
        text1: "Downloading…",
        autoHide: false,
        onHide: () => (showing = false),
      });
    }, PROGRESS_DELAY_MS);
  } else if (!active && showing) {
    // The page fetches a file and then hands it over; don't flicker in between.
    timer = setTimeout(() => {
      if (showing) Toast.hide();
      showing = false;
    }, PROGRESS_DELAY_MS);
  }
}

/** Another message is about to take the place of "Downloading…". */
function endProgress() {
  if (timer) clearTimeout(timer);
  timer = null;
  showing = false;
}

/** Returns false where the system doesn't let apps save to Downloads. */
export async function saveDownload(name: string, type: string, base64: string): Promise<boolean> {
  const uri = await saveToDownloads(name, type, base64);
  if (!uri) return false;
  if (showing) Toast.hide(); // Would be wrong next to the question below.
  endProgress();
  await askForNotifications();
  notifyDownload(uri, name).catch((e) =>
    logWarn("downloads", "no notification", { error: getErrorMessage(e) })
  );
  // Some people have set their phone to keep messages like this for longer.
  const visibilityTime = await AccessibilityInfo.getRecommendedTimeoutMillis(SAVED_MS);
  const act = (action: (uri: string) => Promise<void>) => () => {
    Toast.hide();
    action(uri).catch(() => Toast.show({ type: "info", text1: "No app can open this file" }));
  };
  Toast.show({
    type: "saved",
    text1: "Saved to Downloads",
    text2: name,
    visibilityTime,
    props: { onOpen: act(openDownload), onShare: act(shareDownload) },
  });
  return true;
}

export function downloadFailed() {
  endProgress();
  Toast.show({ type: "error", text1: "Couldn’t save the file", visibilityTime: FAILED_MS });
}

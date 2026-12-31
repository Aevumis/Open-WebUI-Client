import * as FileSystem from "expo-file-system/legacy";
import { getPendingShare, setPendingShare } from "./share";

/** What was shared is in the page now, or won't be; either way our copies are no longer needed. */
export function finishShare() {
  const share = getPendingShare();
  setPendingShare(null);
  if (!share || !("files" in share)) return;
  for (const { uri } of share.files) {
    FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}

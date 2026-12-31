import { useSyncExternalStore } from "react";
import { sanitizeFilename } from "./file-utils";

export type SharedFile = { uri: string; name: string; type: string };

/** Shared from another app, and kept until it is in the composer. Files are copies of our own. */
export type Share = { text: string } | { files: SharedFile[] };

let pending: Share | null = null;
const listeners = new Set<() => void>();

export function setPendingShare(share: Share | null) {
  pending = share;
  listeners.forEach((fn) => fn());
}

export const getPendingShare = () => pending;

export function usePendingShare(): Share | null {
  return useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, getPendingShare);
}

/** Pages shared from a browser come as a link plus a title. */
export function shareText(s: {
  text?: string | null;
  webUrl?: string | null;
  meta?: { title?: string } | null;
}): string {
  const text = (s.text || s.webUrl || "").trim();
  const title = s.meta?.title?.trim();
  return title && text && text === s.webUrl ? `${title}\n${text}` : text;
}

/** The files we could get a copy of. */
export function shareFiles(
  files: { path: string; fileName?: string | null; mimeType?: string | null }[]
): SharedFile[] {
  return files
    .filter((f) => f.path?.startsWith("file://"))
    .map((f) => ({
      // The path isn't encoded, but is used as a URL from here on.
      uri: f.path.replace(/[%?#]/g, encodeURIComponent),
      name: sanitizeFilename(f.fileName ?? f.path, "file"),
      type: f.mimeType || "application/octet-stream",
    }));
}

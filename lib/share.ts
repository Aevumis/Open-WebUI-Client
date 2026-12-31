import { useSyncExternalStore } from "react";

/** Text shared from another app, kept until it is in the composer. */
let pending: string | null = null;
const listeners = new Set<() => void>();

export function setPendingShare(text: string | null) {
  pending = text;
  listeners.forEach((fn) => fn());
}

export const getPendingShare = () => pending;

export function usePendingShare(): string | null {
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

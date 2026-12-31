import { useEffect, useState } from "react";
import type { CacheIndexItem } from "../lib/cache";
import { SEARCH_DEBOUNCE } from "../lib/constants";
import { getErrorMessage } from "../lib/error-utils";
import { warn as logWarn } from "../lib/log";
import { findServerChats } from "../lib/server-chats";
import { getTransport } from "../lib/transport";
import { safeGetHost } from "../lib/url-utils";

type Found = { chats: CacheIndexItem[]; status: "idle" | "loading" | "failed" };
const IDLE: Found = { chats: [], status: "idle" };

/** Requests may have to go through the page, which could still be loading. */
const WAIT_FOR_PAGE_MS = 15_000;

/** Chats on the server that match the query. Does nothing without a server. */
export function useServerChats(baseUrl: string | undefined, query: string): Found {
  const [found, setFound] = useState<Found>(IDLE);
  useEffect(() => {
    const host = baseUrl && safeGetHost(baseUrl);
    if (!baseUrl || !host) {
      setFound(IDLE);
      return;
    }
    let current = true;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const search = async () => {
      try {
        const api = await getTransport(baseUrl);
        if (!current) return;
        if (!api && Date.now() - startedAt < WAIT_FOR_PAGE_MS) {
          timer = setTimeout(() => void search(), 500);
          return;
        }
        if (!api) throw new Error("Not signed in");
        const chats = await findServerChats(api, host, query);
        if (current) setFound({ chats, status: "idle" });
      } catch (e) {
        logWarn("search", "server search failed", { error: getErrorMessage(e) });
        if (current) setFound({ chats: [], status: "failed" });
      }
    };
    // Results for another query would be wrong, not just old.
    setFound({ chats: [], status: "loading" });
    timer = setTimeout(() => void search(), query ? SEARCH_DEBOUNCE : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [baseUrl, query]);
  return found;
}

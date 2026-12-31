import { cacheApiResponse, getCachedVersions } from "./cache";
import { toEpochMs } from "./chat-content";
import { info as logInfo } from "./log";
import { getSettings } from "./settings";
import { STORAGE_KEYS } from "./storage-keys";
import { getStorageJSON, setStorageJSON } from "./storage-utils";
import { joinUrl, NetworkError, type ApiResponse, type Transport } from "./transport";
import { ConversationData } from "./types";

export type SyncResult =
  | {
      ok: true;
      downloaded: number;
      /** Chats that should have been downloaded but weren't; the next sync picks them up. */
      failed: number;
    }
  | { ok: false; reason: "auth" | "offline" | "server"; error: string };

export type SyncProgress = { done: number; total: number };

type ListedChat = { id: string; title?: string; updatedAt: number };

class SyncStopped extends Error {
  constructor(
    readonly reason: "auth" | "offline" | "server",
    message: string
  ) {
    super(message);
  }
}

function check(r: ApiResponse): ApiResponse {
  if (r.status === 401) throw new SyncStopped("auth", "Sign in again to sync");
  if (r.status < 200 || r.status >= 300) throw new SyncStopped("server", `HTTP ${r.status}`);
  return r;
}

function parseList(json: unknown): ListedChat[] {
  if (!Array.isArray(json)) throw new SyncStopped("server", "Unexpected response from the server");
  return json
    .filter((it) => it && typeof it.id === "string")
    .map((it) => ({
      id: it.id,
      title: typeof it.title === "string" ? it.title : undefined,
      updatedAt: toEpochMs(it.updated_at),
    }));
}

/**
 * Brings the offline copy up to date. The list is newest-first, so we stop at the first page with
 * nothing new. Comparing against each cached chat's own timestamp (rather than the time of the last
 * sync) avoids depending on the device clock and retries anything that failed last time.
 *
 * @param opts.force - Download every chat within the limit again
 */
export async function syncServer(
  baseUrl: string,
  host: string,
  api: Transport,
  opts: { force?: boolean; onProgress?: (p: SyncProgress) => void } = {}
): Promise<SyncResult> {
  try {
    const { limitConversations, rps } = await getSettings(host);
    const interval = 1000 / Math.max(1, rps);
    const pause = () => new Promise((r) => setTimeout(r, interval));
    const cached = await getCachedVersions(host);
    const isStale = (c: ListedChat) => {
      const have = cached.get(c.id);
      return opts.force || have === undefined || have < c.updatedAt;
    };

    // Pinned chats are left out of the main list, and are the ones people most want offline.
    const listed = new Map<string, ListedChat>();
    const pinned = await api.request("/api/v1/chats/pinned");
    if (pinned.status === 401) check(pinned);
    if (pinned.status === 200) parseList(pinned.json).forEach((c) => listed.set(c.id, c));

    const recent = new Map<string, ListedChat>();
    for (let page = 1; recent.size < limitConversations; page++) {
      await pause();
      const items = parseList(
        check(await api.request(`/api/v1/chats/?page=${page}&include_folders=true`)).json
      );
      const before = recent.size;
      for (const c of items) if (recent.size < limitConversations) recent.set(c.id, c);
      // Also stops on servers that ignore `page` and repeat the same list.
      if (recent.size === before || !items.some(isStale)) break;
    }
    recent.forEach((c) => listed.set(c.id, c));

    const todo = [...listed.values()].filter(isStale);
    let failed = 0;
    for (const [i, c] of todo.entries()) {
      opts.onProgress?.({ done: i, total: todo.length });
      await pause();
      const path = `/api/v1/chats/${c.id}`;
      const r = await api.request(path);
      if (r.status === 401) check(r);
      const data = r.json as ConversationData | null | undefined;
      if (r.status !== 200 || !data?.id) {
        failed++;
        continue;
      }
      await cacheApiResponse(
        host,
        { url: joinUrl(baseUrl, path), capturedAt: Date.now(), data, title: c.title },
        c.updatedAt
      );
    }

    const result: SyncResult = { ok: true, downloaded: todo.length - failed, failed };
    if (failed === 0) await setStorageJSON(STORAGE_KEYS.syncLastTime(host), Date.now());
    logInfo("sync", "done", { transport: api.kind, listed: listed.size, ...result });
    return result;
  } catch (e) {
    if (e instanceof SyncStopped) return { ok: false, reason: e.reason, error: e.message };
    if (e instanceof NetworkError) return { ok: false, reason: "offline", error: e.message };
    throw e;
  }
}

/** When everything was last known to be up to date, or null if never. */
export async function getLastSyncTime(host: string): Promise<number | null> {
  return getStorageJSON<number | null>(STORAGE_KEYS.syncLastTime(host), null);
}

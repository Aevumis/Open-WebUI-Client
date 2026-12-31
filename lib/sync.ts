import { cacheApiResponse, getCachedVersions } from "./cache";
import { toEpochMs } from "./chat-content";
import { SYNC_BUSY_WAIT_MS } from "./constants";
import { compactDb } from "./db";
import { getErrorMessage } from "./error-utils";
import { info as logInfo, warn as logWarn } from "./log";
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
 * @param opts.isCancelled - Checked before anything is saved
 */
export async function syncServer(
  baseUrl: string,
  host: string,
  api: Transport,
  opts: {
    force?: boolean;
    onProgress?: (p: SyncProgress) => void;
    isCancelled?: () => boolean;
  } = {}
): Promise<SyncResult> {
  try {
    const { limitConversations, parallel } = await getSettings(host);
    const cached = await getCachedVersions(host);
    const isStale = (c: ListedChat) => {
      const have = cached.get(c.id);
      return opts.force || have === undefined || have < c.updatedAt;
    };

    // Pinned chats are left out of the main list, and are the ones people most want offline.
    const listed = new Map<string, ListedChat>();
    const getPage = (page: number) =>
      api.request(`/api/v1/chats/?page=${page}&include_folders=true`);
    const [pinned, firstPage] = await Promise.all([
      api.request("/api/v1/chats/pinned"),
      getPage(1),
    ]);
    if (pinned.status === 401) check(pinned);
    if (pinned.status === 200) parseList(pinned.json).forEach((c) => listed.set(c.id, c));

    const recent = new Map<string, ListedChat>();
    for (let page = 1; recent.size < limitConversations; page++) {
      const items = parseList(check(page === 1 ? firstPage : await getPage(page)).json);
      const before = recent.size;
      for (const c of items) if (recent.size < limitConversations) recent.set(c.id, c);
      // Also stops on servers that ignore `page` and repeat the same list.
      if (recent.size === before || !items.some(isStale)) break;
    }
    recent.forEach((c) => listed.set(c.id, c));

    const todo = [...listed.values()].filter(isStale);
    let failed = 0;
    let done = 0;
    let next = 0;
    let stopped = false;
    const download = async (c: ListedChat) => {
      const path = `/api/v1/chats/${c.id}`;
      let r = await api.request(path);
      if (r.status === 429 || r.status === 503) {
        await new Promise((resolve) => setTimeout(resolve, SYNC_BUSY_WAIT_MS));
        r = await api.request(path);
      }
      if (r.status === 401) check(r);
      const data = r.json as ConversationData | null | undefined;
      if (r.status !== 200 || !data?.id) {
        failed++;
        return;
      }
      if (stopped || opts.isCancelled?.()) return;
      await cacheApiResponse(
        host,
        { url: joinUrl(baseUrl, path), capturedAt: Date.now(), data, title: c.title },
        c.updatedAt
      );
    };
    const worker = async () => {
      while (next < todo.length && !stopped && !opts.isCancelled?.()) {
        const c = todo[next++]!;
        try {
          await download(c);
        } catch (e) {
          stopped = true;
          throw e;
        }
        opts.onProgress?.({ done: ++done, total: todo.length });
      }
    };
    if (todo.length) opts.onProgress?.({ done: 0, total: todo.length });
    // Wait for all of them even if one throws, so that no later sync overlaps with this one.
    const runs = await Promise.allSettled(Array.from({ length: Math.max(1, parallel) }, worker));
    for (const r of runs) if (r.status === "rejected") throw r.reason;

    if (todo.length) {
      await compactDb().catch((e) =>
        logWarn("sync", "compacting failed", { error: getErrorMessage(e) })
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

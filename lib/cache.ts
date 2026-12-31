import { chatUpdatedAt, searchableText } from "./chat-content";
import { CACHE_EVICTION_TARGET, CACHE_MAX_SIZE_BYTES } from "./constants";
import { getDb, writeTx } from "./db";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";
import { ConversationData } from "./types";
import { safeParseUrl } from "./url-utils";

export type CachedEntry = {
  url: string;
  capturedAt: number;
  data: ConversationData; // JSON from API
  title?: string;
};

export type CacheIndexItem = {
  key: string; // host/id
  id: string;
  host: string;
  title: string | null;
  updatedAt: number;
};

const INDEX_COLUMNS = "host || '/' || id AS key, host, id, title, updated_at AS updatedAt";

export function chatIdFromUrl(url: string): string | null {
  const match = safeParseUrl(url)?.pathname.match(/\/api\/v1\/chats\/([0-9a-fA-F-]+)$/);
  return match?.[1] ?? null;
}

/**
 * Stores a conversation, replacing any older copy, and keeps the cache within its size limit.
 * @param minUpdatedAt - Timestamp from the chat list, if newer than the one in the payload
 */
export async function cacheApiResponse(host: string, entry: CachedEntry, minUpdatedAt = 0) {
  const id = chatIdFromUrl(entry.url);
  if (!id || !entry.data || typeof entry.data !== "object") return;
  const title = entry.title || entry.data.title || entry.data.chat?.title || null;
  const json = JSON.stringify(entry);
  const updatedAt = Math.max(chatUpdatedAt(entry.data, entry.capturedAt), minUpdatedAt);

  await writeTx(
    async (db) => {
      await db.runAsync(
        `INSERT INTO chats (host, id, title, updated_at, last_access, size, entry)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (host, id) DO UPDATE SET
         title = COALESCE(excluded.title, title), updated_at = excluded.updated_at,
         last_access = excluded.last_access, size = excluded.size, entry = excluded.entry`,
        [host, id, title, updatedAt, Date.now(), json.length, json]
      );
      const row = await db.getFirstAsync<{ rid: number; title: string | null }>(
        "SELECT rid, title FROM chats WHERE host = ? AND id = ?",
        [host, id]
      );
      if (row) {
        await db.runAsync("DELETE FROM chats_fts WHERE rowid = ?", [row.rid]);
        await db.runAsync("INSERT INTO chats_fts (rowid, title, body) VALUES (?, ?, ?)", [
          row.rid,
          row.title ?? "",
          searchableText(entry.data),
        ]);
      }

      const total = await db.getFirstAsync<{ size: number | null }>(
        "SELECT SUM(size) AS size FROM chats"
      );
      let size = total?.size ?? 0;
      if (size <= CACHE_MAX_SIZE_BYTES) return;
      const oldest = await db.getAllAsync<{ rid: number; size: number }>(
        "SELECT rid, size FROM chats ORDER BY last_access"
      );
      for (const it of oldest) {
        if (size <= CACHE_MAX_SIZE_BYTES * CACHE_EVICTION_TARGET) break;
        await db.runAsync("DELETE FROM chats_fts WHERE rowid = ?", [it.rid]);
        await db.runAsync("DELETE FROM chats WHERE rid = ?", [it.rid]);
        size -= it.size;
      }
    },
    { disposable: true }
  );
}

export async function readCachedEntry(host: string, id: string): Promise<CachedEntry | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ entry: string }>(
    "SELECT entry FROM chats WHERE host = ? AND id = ?",
    [host, id]
  );
  if (!row) return null;
  // Not awaited: during a sync it would wait for other writes.
  writeTx(
    (tx) =>
      tx.runAsync("UPDATE chats SET last_access = ? WHERE host = ? AND id = ?", [
        Date.now(),
        host,
        id,
      ]),
    { disposable: true }
  ).catch((e) => logWarn("cache", "access time not saved", { error: getErrorMessage(e) }));
  return JSON.parse(row.entry) as CachedEntry;
}

/** Cached chats, most recently updated first. */
export async function getCacheIndex(): Promise<CacheIndexItem[]> {
  const db = await getDb();
  return db.getAllAsync<CacheIndexItem>(
    `SELECT ${INDEX_COLUMNS} FROM chats ORDER BY updated_at DESC`
  );
}

/** Finds chats whose title or messages contain the query. */
export async function searchCache(query: string): Promise<CacheIndexItem[]> {
  const q = query.trim();
  if (!q) return getCacheIndex();
  const db = await getDb();
  // The trigram index can't match fewer than three characters.
  if ([...q].length < 3) {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return db.getAllAsync<CacheIndexItem>(
      `SELECT ${INDEX_COLUMNS} FROM chats WHERE title LIKE ? ESCAPE '\\' ORDER BY updated_at DESC`,
      [like]
    );
  }
  return db.getAllAsync<CacheIndexItem>(
    `SELECT ${INDEX_COLUMNS} FROM chats
     WHERE rid IN (SELECT rowid FROM chats_fts WHERE chats_fts MATCH ?)
     ORDER BY updated_at DESC`,
    [`"${q.replace(/"/g, '""')}"`]
  );
}

/** Updated-at timestamps of everything cached for a host, keyed by chat id. */
export async function getCachedVersions(host: string): Promise<Map<string, number>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ id: string; updated_at: number }>(
    "SELECT id, updated_at FROM chats WHERE host = ?",
    [host]
  );
  return new Map(rows.map((r) => [r.id, r.updated_at]));
}

export async function clearHostCache(host: string): Promise<void> {
  await writeTx(async (db) => {
    await db.runAsync(
      "DELETE FROM chats_fts WHERE rowid IN (SELECT rid FROM chats WHERE host = ?)",
      [host]
    );
    await db.runAsync("DELETE FROM chats WHERE host = ?", [host]);
  });
}

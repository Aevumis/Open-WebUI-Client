import type { SQLiteDatabase } from "expo-sqlite";
import { chatUpdatedAt, searchableText } from "./chat-content";
import { CACHE_EVICTION_TARGET, CACHE_MAX_SIZE_BYTES, SEARCH_BATCH } from "./constants";
import { compactDb, getDb, writeTx } from "./db";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";
import { contain, pack, unpack, type Packed } from "./native-storage";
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

/** The server sends the messages of the current branch twice; the history has all of them. */
function withoutDuplicates(entry: CachedEntry): CachedEntry {
  const { chat } = entry.data;
  if (!chat?.messages || !Object.keys(chat.history?.messages ?? {}).length) return entry;
  const { messages: _, ...rest } = chat;
  return { ...entry, data: { ...entry.data, chat: rest } };
}

async function index(
  db: SQLiteDatabase,
  rid: number,
  title: string | null,
  data: ConversationData
) {
  await db.runAsync("DELETE FROM chats_fts WHERE rowid = ?", [rid]);
  await db.runAsync("INSERT INTO chats_fts (rowid, title, body) VALUES (?, ?, ?)", [
    rid,
    title ?? "",
    searchableText(data),
  ]);
}

/**
 * Stores a conversation, replacing any older copy, and keeps the cache within its size limit.
 * @param minUpdatedAt - Timestamp from the chat list, if newer than the one in the payload
 */
export async function cacheApiResponse(host: string, entry: CachedEntry, minUpdatedAt = 0) {
  const id = chatIdFromUrl(entry.url);
  if (!id || !entry.data || typeof entry.data !== "object") return;
  const title = entry.title || entry.data.title || entry.data.chat?.title || null;
  const updatedAt = Math.max(chatUpdatedAt(entry.data, entry.capturedAt), minUpdatedAt);
  const json = JSON.stringify(withoutDuplicates(entry));
  const packed = await pack(json);

  await writeTx(
    async (db) => {
      await db.runAsync(
        `INSERT INTO chats (host, id, title, updated_at, last_access, size, entry, packed)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)
       ON CONFLICT (host, id) DO UPDATE SET
         title = COALESCE(excluded.title, title), updated_at = excluded.updated_at,
         last_access = excluded.last_access, size = excluded.size, entry = excluded.entry,
         packed = 1`,
        [host, id, title, updatedAt, Date.now(), json.length, packed]
      );
      const row = await db.getFirstAsync<{ rid: number; title: string | null }>(
        "SELECT rid, title FROM chats WHERE host = ? AND id = ?",
        [host, id]
      );
      if (row) await index(db, row.rid, row.title, entry.data);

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
  const row = await db.getFirstAsync<{ entry: Packed }>(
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
  return JSON.parse(await unpack(row.entry)) as CachedEntry;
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
  const match = trigrams(q)
    .map((t) => `"${t.replace(/"/g, '""')}"`)
    .join(" AND ");
  const found = await db.getAllAsync<CacheIndexItem & { rid: number; packed: number }>(
    `SELECT ${INDEX_COLUMNS}, rid, packed FROM chats
     WHERE rid IN (SELECT rowid FROM chats_fts WHERE chats_fts MATCH ?) OR packed = 0
     ORDER BY updated_at DESC`,
    [match]
  );

  // The index says which chats have all the pieces, not whether they are next to each other.
  const needle = JSON.stringify(q).slice(1, -1);
  const exact = [...q].length === 3;
  const unsure = found.filter(
    (c) => !(exact && c.packed) && !c.title?.toLowerCase().includes(q.toLowerCase())
  );
  const wrong = new Set(unsure.map((c) => c.rid));
  for (let i = 0; i < unsure.length; i += SEARCH_BATCH) {
    const rows = await db.getAllAsync<{ rid: number; entry: Packed }>(
      `SELECT rid, entry FROM chats WHERE rid IN (${unsure
        .slice(i, i + SEARCH_BATCH)
        .map((c) => c.rid)
        .join()})`
    );
    const keep = await contain(
      rows.map((r) => r.entry),
      needle
    );
    rows.forEach((r, n) => keep[n] && wrong.delete(r.rid));
  }
  return found
    .filter((c) => !wrong.has(c.rid))
    .map(({ key, host, id, title, updatedAt }) => ({ key, host, id, title, updatedAt }));
}

function trigrams(text: string): string[] {
  const chars = [...text];
  return [...new Set(chars.slice(2).map((_, i) => chars.slice(i, i + 3).join("")))];
}

/**
 * Converts chats saved by versions that didn't compress them, one at a time so that other work can
 * go on. They stay readable and searchable meanwhile.
 */
export async function packOldChats(): Promise<void> {
  const db = await getDb();
  let last = 0;
  for (;;) {
    const next = await db.getFirstAsync<{ rid: number }>(
      "SELECT rid FROM chats WHERE packed = 0 AND rid > ? ORDER BY rid LIMIT 1",
      [last]
    );
    if (!next) break;
    last = next.rid;
    await writeTx(
      async (tx) => {
        // Read again: a sync may have replaced it.
        const row = await tx.getFirstAsync<{ title: string | null; entry: string }>(
          "SELECT title, entry FROM chats WHERE rid = ? AND packed = 0",
          [last]
        );
        if (!row) return;
        const entry = JSON.parse(row.entry) as CachedEntry;
        const json = JSON.stringify(withoutDuplicates(entry));
        await tx.runAsync("UPDATE chats SET entry = ?, size = ?, packed = 1 WHERE rid = ?", [
          await pack(json),
          json.length,
          last,
        ]);
        await index(tx, last, row.title, entry.data);
      },
      { disposable: true }
    );
  }
  await compactDb();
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

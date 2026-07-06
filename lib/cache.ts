import * as FileSystem from "expo-file-system/legacy";
import { CACHE_EVICTION_TARGET, CACHE_INDEX_LOCK_TIMEOUT, CACHE_MAX_SIZE_BYTES } from "./constants";
import { withLock } from "./mutex";
import { ConversationData } from "./types";
import { safeParseUrl } from "./url-utils";

// All read-modify-write access to index.json is serialized under this key so
// concurrent writers (native sync loop + WebView cacheResponse messages) can't
// clobber each other's index entries and orphan files on disk.
const INDEX_LOCK_KEY = "cache-index";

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
  lastAccess: number;
  size: number;
  title?: string;
};

const ROOT = FileSystem.documentDirectory + "openwebui-cache/";
const INDEX_PATH = ROOT + "index.json";

async function ensureDir(path: string) {
  await FileSystem.makeDirectoryAsync(path, { intermediates: true }).catch(() => {});
}

async function readJSON<T>(path: string): Promise<T | null> {
  try {
    const s = await FileSystem.readAsStringAsync(path);
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

async function writeJSON(path: string, value: unknown) {
  await FileSystem.writeAsStringAsync(path, JSON.stringify(value));
}

function entryPath(host: string, id: string) {
  return `${ROOT}${host}/conversations/${id}.json`;
}

// Deterministic 32-bit string hash (djb2) rendered in base36. Used as a stable
// fallback id so re-caching the same URL overwrites its entry instead of
// creating a fresh random one on every write (which silently duplicated data).
function hashUrl(url: string): string {
  let h = 5381;
  for (let i = 0; i < url.length; i++) {
    h = (h * 33) ^ url.charCodeAt(i);
  }
  return "u_" + (h >>> 0).toString(36);
}

function parseIdFromUrl(url: string) {
  const u = safeParseUrl(url);
  if (u) {
    const parts = u.pathname.split("/").filter(Boolean);
    const idx = parts.findIndex((p) =>
      /(conversation|conversations|chat|thread|messages)/i.test(p)
    );
    const id = parts[idx + 1];
    if (idx >= 0 && id) return id;
  }
  return hashUrl(url);
}

/**
 * Caches an API response to the local file system and updates the LRU index.
 * @param host - The server host the data belongs to
 * @param entry - The data to cache
 */
export async function cacheApiResponse(host: string, entry: CachedEntry) {
  const id = parseIdFromUrl(entry.url);
  const path = entryPath(host, id);
  const dir = path.slice(0, path.lastIndexOf("/"));
  await ensureDir(dir);
  await writeJSON(path, entry);
  await touchIndex(host, id, entry.title);
  await enforceLimit();
}

/**
 * Reads a cached API response from the file system.
 * @param host - The server host
 * @param id - The unique conversation/chat ID
 * @returns The cached entry or null if not found
 */
export async function readCachedEntry(host: string, id: string): Promise<CachedEntry | null> {
  const path = entryPath(host, id);
  const data = await readJSON<CachedEntry>(path);
  return data;
}

/**
 * Returns the full list of items in the cache index, sorted by most recent access.
 * @returns Array of cache index items
 */
export async function getCacheIndex(): Promise<CacheIndexItem[]> {
  const idx = (await readJSON<Record<string, CacheIndexItem>>(INDEX_PATH)) || {};
  return Object.values(idx).sort((a, b) => b.lastAccess - a.lastAccess);
}

/**
 * Recalculates the total cache size by checking the actual file system.
 * Removes index entries for files that no longer exist.
 * @returns Promise resolving to the actual total size in bytes
 */
export async function recalculateSize(): Promise<number> {
  return withLock(INDEX_LOCK_KEY, CACHE_INDEX_LOCK_TIMEOUT, async () => {
    const idx = (await readJSON<Record<string, CacheIndexItem>>(INDEX_PATH)) || {};
    let actualSize = 0;
    let changed = false;

    for (const [key, meta] of Object.entries(idx)) {
      try {
        const info = await FileSystem.getInfoAsync(entryPath(meta.host, meta.id));
        if (info.exists) {
          if (info.size !== meta.size) {
            meta.size = info.size || 0;
            changed = true;
          }
          actualSize += meta.size;
        } else {
          // File missing, remove from index
          delete idx[key];
          changed = true;
        }
      } catch {
        // Skip error checking for individual files
      }
    }

    if (changed) {
      await writeJSON(INDEX_PATH, idx);
    }
    return actualSize;
  });
}

async function touchIndex(host: string, id: string, title?: string) {
  return withLock(INDEX_LOCK_KEY, CACHE_INDEX_LOCK_TIMEOUT, async () => {
    const key = `${host}/${id}`;
    const idx = (await readJSON<Record<string, CacheIndexItem>>(INDEX_PATH)) || {};
    const stat = await FileSystem.getInfoAsync(entryPath(host, id));
    const size = stat.exists ? (stat.size ?? 0) : 0;
    idx[key] = {
      key,
      id,
      host,
      lastAccess: Date.now(),
      size,
      title: title || idx[key]?.title,
    };
    await ensureDir(ROOT);
    await writeJSON(INDEX_PATH, idx);
  });
}

function totalSize(idx: Record<string, CacheIndexItem>) {
  return Object.values(idx).reduce((sum, it) => sum + (it.size || 0), 0);
}

async function enforceLimit() {
  return withLock(INDEX_LOCK_KEY, CACHE_INDEX_LOCK_TIMEOUT, async () => {
    const idx = (await readJSON<Record<string, CacheIndexItem>>(INDEX_PATH)) || {};
    let size = totalSize(idx);
    if (size <= CACHE_MAX_SIZE_BYTES) return;

    // LRU eviction
    const items = Object.values(idx).sort((a, b) => a.lastAccess - b.lastAccess);
    const targetSize = CACHE_MAX_SIZE_BYTES * CACHE_EVICTION_TARGET;

    for (const it of items) {
      if (size <= targetSize) break;
      try {
        await FileSystem.deleteAsync(entryPath(it.host, it.id), { idempotent: true });
        size -= it.size || 0;
        delete idx[it.key];
      } catch {
        // Continue with next file if deletion fails
      }
    }
    await writeJSON(INDEX_PATH, idx);
  });
}

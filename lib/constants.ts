/**
 * Timing constants for the application
 * All values in milliseconds unless otherwise specified
 */

// Network
export const NETWORK_TIMEOUT = 30000; // Any API request
export const PROBE_TIMEOUT = 5000; // "Is the server there?" check
export const PROBE_INTERVAL_ONLINE = 30000;
export const PROBE_INTERVAL_OFFLINE = 5000;

export const SESSION_REFRESH_MIN_AGE_MS = 60 * 1000; // Renewals are rate-limited

// Sync
export const PAGE_LOAD_GRACE_MS = 10 * 1000; // Sync waits this long for the page to load first
export const SYNC_BUSY_WAIT_MS = 1000; // Before trying again when the server is overloaded
export const SYNC_INTERVAL = 5 * 60 * 1000; // Re-sync while a server is open
export const SYNC_RETRY_INTERVAL = 30 * 1000; // After a failed or partial sync

// Offline chat cache
export const CACHE_MAX_SIZE_BYTES = 100 * 1024 * 1024; // 100MB, before compression
export const CACHE_EVICTION_TARGET = 0.9; // Evict down to 90% of the limit
export const SEARCH_BATCH = 64; // Chats read at once to check a match
export const TEMP_FILE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Outbox
export const OUTBOX_PARALLEL_CHATS = 4;
export const OUTBOX_POLL_INTERVAL = 2000; // Re-check while messages are waiting
export const OUTBOX_MAX_RETRIES = 10; // Then the message is marked failed (never deleted)
export const OUTBOX_RETRY_BASE_MS = 5000; // Doubles per attempt
export const OUTBOX_RETRY_MAX_MS = 10 * 60 * 1000;
export const MAX_OUTBOX_ITEMS = 1000;
export const STALE_REPLY_MS = 10 * 60 * 1000; // An unfinished reply older than this has died

// Background task
export const BACKGROUND_INTERVAL_MINUTES = 15; // The shortest the systems allow
export const BACKGROUND_TASK_LIMIT_MS = 10 * 60 * 1000; // Android stops the job by then
export const BACKGROUND_SEND_BUDGET_MS = 2 * 60 * 1000;
export const BACKGROUND_REPLY_POLL_MS = 2000;

// Files shared from other apps
export const SHARE_CHUNK_BYTES = 3 * 512 * 1024; // A multiple of 3, so that base64 parts line up
export const SHARE_MAX_BYTES = 100 * 1024 * 1024;

// UI
export const SEARCH_DEBOUNCE = 300;

// Defaults
export const DEFAULT_LIMIT_CONVERSATIONS = 30;
/**
 * Chats downloaded at once. Android sends at most five requests to one server at a time, and this
 * leaves one for sending messages and checking the connection.
 */
export const DEFAULT_PARALLEL = 4;
export const MAX_PARALLEL = 10;

export type SyncMode = "main" | "crawler" | "main+fallback";

export function getSyncMode(): SyncMode {
  const raw = String(process.env.EXPO_PUBLIC_SYNC_MODE || "main+fallback").trim();
  if (raw === "main" || raw === "crawler" || raw === "main+fallback") return raw;
  return "main+fallback";
}

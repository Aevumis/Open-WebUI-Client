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
export const SYNC_INTERVAL = 5 * 60 * 1000; // Re-sync while a server is open
export const SYNC_RETRY_INTERVAL = 30 * 1000; // After a failed or partial sync

// Offline chat cache
export const CACHE_MAX_SIZE_BYTES = 100 * 1024 * 1024; // 100MB
export const CACHE_EVICTION_TARGET = 0.9; // Evict down to 90% of the limit

// Outbox
export const OUTBOX_POLL_INTERVAL = 5000; // Re-check while messages are waiting
export const OUTBOX_MAX_RETRIES = 10; // Then the message is marked failed (never deleted)
export const OUTBOX_RETRY_BASE_MS = 5000; // Doubles per attempt
export const OUTBOX_RETRY_MAX_MS = 10 * 60 * 1000;
export const MAX_OUTBOX_ITEMS = 1000;
export const STALE_REPLY_MS = 10 * 60 * 1000; // An unfinished reply older than this has died

// Background task
export const BACKGROUND_INTERVAL_MINUTES = 15; // The shortest the systems allow
export const BACKGROUND_SEND_BUDGET_MS = 2 * 60 * 1000;
export const BACKGROUND_REPLY_POLL_MS = 5000;

// UI
export const SEARCH_DEBOUNCE = 300;

// Defaults
export const DEFAULT_LIMIT_CONVERSATIONS = 30;
export const DEFAULT_RPS = 5;

export type SyncMode = "main" | "crawler" | "main+fallback";

export function getSyncMode(): SyncMode {
  const raw = String(process.env.EXPO_PUBLIC_SYNC_MODE || "main+fallback").trim();
  if (raw === "main" || raw === "crawler" || raw === "main+fallback") return raw;
  return "main+fallback";
}

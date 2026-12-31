/**
 * Centralized storage keys for AsyncStorage
 * All keys should be defined here to prevent typos and ensure consistency
 */

export const STORAGE_KEYS = {
  SERVERS_LIST: "servers:list",
  SERVERS_ACTIVE: "servers:active",

  // Per-host keys (use functions)
  authToken: (host: string) => `authToken:${host}`,
  outbox: (host: string) => `outbox:${host}`,
  serverSettings: (host: string) => `server:settings:${host}`,

  // Sync state
  syncDone: (host: string) => `sync:done:${host}`,
  syncLastTime: (host: string) => `sync:lastTime:${host}`,
  syncVersion: (host: string) => `sync:version:${host}`,

  // Set once data from the pre-SQLite cache has been imported
  NOTIFICATIONS_ASKED: "notifications:asked",
  LEGACY_CACHE_IMPORTED: "migration:chats-imported",

  // Set when the offer to work while the app is closed was declined
  backgroundDeclined: (host: string) => `background:declined:${host}`,

  // The build of the server's site that the WebView's cache was filled from
  webVersion: (host: string) => `web:version:${host}`,

  // No longer written; removed along with the server
  swHint: (host: string) => `swhint:${host}`,
} as const;

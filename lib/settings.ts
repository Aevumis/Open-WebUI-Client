import { DEFAULT_LIMIT_CONVERSATIONS, DEFAULT_PARALLEL } from "./constants";
import { STORAGE_KEYS } from "./storage-keys";
import { getStorageJSON, setStorageJSON } from "./storage-utils";
import { ServerSettings } from "./types";

const DEFAULTS: ServerSettings = {
  limitConversations: DEFAULT_LIMIT_CONVERSATIONS,
  parallel: DEFAULT_PARALLEL,
  fullSyncOnLoad: true,
};

/** Stored settings merged over the defaults, so records from older versions still resolve. */
export async function getSettings(host: string): Promise<ServerSettings> {
  const stored = await getStorageJSON<(Partial<ServerSettings> & { rps?: number }) | null>(
    STORAGE_KEYS.serverSettings(host),
    null
  );
  const { rps, ...settings } = stored ?? {};
  // Someone who lowered the old limit of 5 requests per second wants to go easy on their server.
  const gentle = rps !== undefined && rps < 5 ? { parallel: Math.max(1, rps) } : {};
  return { ...DEFAULTS, ...gentle, ...settings };
}

export async function setSettings(host: string, settings: Partial<ServerSettings>) {
  const current = await getSettings(host);
  await setStorageJSON(STORAGE_KEYS.serverSettings(host), { ...current, ...settings });
}

import { DEFAULT_LIMIT_CONVERSATIONS, DEFAULT_RPS } from "./constants";
import { STORAGE_KEYS } from "./storage-keys";
import { getStorageJSON, setStorageJSON } from "./storage-utils";
import { ServerSettings } from "./types";

const DEFAULTS: ServerSettings = {
  limitConversations: DEFAULT_LIMIT_CONVERSATIONS,
  rps: DEFAULT_RPS,
  fullSyncOnLoad: true,
};

/** Stored settings merged over the defaults, so records from older versions still resolve. */
export async function getSettings(host: string): Promise<ServerSettings> {
  const stored = await getStorageJSON<Partial<ServerSettings> | null>(
    STORAGE_KEYS.serverSettings(host),
    null
  );
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(host: string, settings: Partial<ServerSettings>) {
  const current = await getSettings(host);
  await setStorageJSON(STORAGE_KEYS.serverSettings(host), { ...current, ...settings });
}

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import { cacheApiResponse, getCachedVersions, packOldChats, type CachedEntry } from "./cache";
import { getErrorMessage } from "./error-utils";
import { TEMP_FILE_MAX_AGE_MS } from "./constants";
import { info as logInfo, warn as logWarn } from "./log";
import { deleteOldTempFiles } from "./native-storage";
import { enqueue } from "./outbox";
import { STORAGE_KEYS } from "./storage-keys";
import { getStorageJSON } from "./storage-utils";
import { OutboxBody } from "./types";

const OUTBOX_PREFIX = "outbox:";
const LEGACY_CACHE_DIR = FileSystem.documentDirectory + "openwebui-cache/";

type LegacyOutboxItem = { id: string; chatId: string; body: OutboxBody; createdAt: number };

/** Moves queued messages from AsyncStorage. Each list is removed only once it is safely in SQLite. */
export async function migrateOutbox(): Promise<void> {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(OUTBOX_PREFIX));
  for (const key of keys) {
    const host = key.slice(OUTBOX_PREFIX.length);
    const items = await getStorageJSON<LegacyOutboxItem[]>(key, []);
    // enqueue ignores ids it already has, so an interrupted run can simply start over.
    for (const it of items) {
      if (it?.id && it.chatId && it.body) await enqueue(host, it);
    }
    await AsyncStorage.removeItem(key);
    logInfo("outbox", "migrated", { count: items.length });
  }
}

/** Imports the JSON-file chat cache into SQLite, then deletes the files. */
export async function migrateChatCache(): Promise<void> {
  if (await AsyncStorage.getItem(STORAGE_KEYS.LEGACY_CACHE_IMPORTED)) return;
  const index = await FileSystem.readAsStringAsync(LEGACY_CACHE_DIR + "index.json").then(
    (s) => JSON.parse(s) as Record<string, { host: string; id: string }>,
    () => ({})
  );
  for (const { host, id } of Object.values(index)) {
    try {
      // Anything synced since is newer than the file.
      if ((await getCachedVersions(host)).has(id)) continue;
      const path = `${LEGACY_CACHE_DIR}${host}/conversations/${id}.json`;
      await cacheApiResponse(
        host,
        JSON.parse(await FileSystem.readAsStringAsync(path)) as CachedEntry
      );
    } catch (e) {
      // This is a cache: an unreadable file will be downloaded again.
      logWarn("cache", "skipped legacy file", { error: getErrorMessage(e) });
    }
  }
  await AsyncStorage.setItem(STORAGE_KEYS.LEGACY_CACHE_IMPORTED, "1");
  await FileSystem.deleteAsync(LEGACY_CACHE_DIR, { idempotent: true });
}

let running: Promise<void> | null = null;

/** Runs both migrations once per launch. Never rejects. */
export function migrateLegacyData(): Promise<void> {
  running ??= (async () => {
    for (const step of [migrateOutbox, migrateChatCache]) {
      try {
        await step();
      } catch (e) {
        logWarn("cache", "migration failed, will retry next launch", { error: getErrorMessage(e) });
      }
    }
  })();
  return running;
}

/** Frees space that older versions and finished work left behind. Never rejects. */
export async function tidyStorage(): Promise<void> {
  for (const step of [packOldChats, () => deleteOldTempFiles(TEMP_FILE_MAX_AGE_MS)]) {
    try {
      await step();
    } catch (e) {
      logWarn("cache", "tidying failed, will retry next launch", { error: getErrorMessage(e) });
    }
  }
}

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { getErrorMessage } from "./error-utils";
import { warn as logWarn } from "./log";
import { STORAGE_KEYS } from "./storage-keys";

// Device-only: tokens must not travel to another device in a backup.
export const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** SecureStore keys may only contain [A-Za-z0-9._-]; hosts can contain ":" and "[". */
export const hostKey = (host: string) =>
  host.replace(/[^A-Za-z0-9.-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);

export const secureTokenKey = (host: string) => `authToken.${hostKey(host)}`;

export async function setToken(host: string, token: string): Promise<void> {
  await SecureStore.setItemAsync(secureTokenKey(host), token, SECURE_OPTIONS);
  await AsyncStorage.removeItem(STORAGE_KEYS.authToken(host));
}

export async function getToken(host: string): Promise<string | null> {
  try {
    const stored = await SecureStore.getItemAsync(secureTokenKey(host), SECURE_OPTIONS);
    if (stored) return stored;
  } catch (e) {
    // The keystore can become unreadable (e.g. after a restore). Signing in again fixes it.
    logWarn("auth", "secure token read failed", { error: getErrorMessage(e) });
    return null;
  }
  // Move a token written in plaintext by versions before 1.0.1.
  const legacy = await AsyncStorage.getItem(STORAGE_KEYS.authToken(host));
  if (legacy) await setToken(host, legacy);
  return legacy;
}

export async function clearToken(host: string): Promise<void> {
  await SecureStore.deleteItemAsync(secureTokenKey(host), SECURE_OPTIONS);
  await AsyncStorage.removeItem(STORAGE_KEYS.authToken(host));
}

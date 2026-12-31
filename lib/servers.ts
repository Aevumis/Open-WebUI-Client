import AsyncStorage from "@react-native-async-storage/async-storage";
import { clearHostCache } from "./cache";
import { clearHostOutbox } from "./outbox";
import { forgetEngine } from "./server-engine";
import { STORAGE_KEYS } from "./storage-keys";
import { getStorageJSON, setStorageJSON } from "./storage-utils";
import { endNativeAccess } from "./session";
import { ServerItem } from "./types";
import { safeGetHost, safeParseUrl } from "./url-utils";

export async function getServers(): Promise<ServerItem[]> {
  return getStorageJSON<ServerItem[]>(STORAGE_KEYS.SERVERS_LIST, []);
}

export async function saveServers(list: ServerItem[]): Promise<void> {
  await setStorageJSON(STORAGE_KEYS.SERVERS_LIST, list);
  listeners.forEach((fn) => fn());
}

const listeners = new Set<() => void>();

export function onServersChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function getActiveServer(): Promise<ServerItem | null> {
  const id = await AsyncStorage.getItem(STORAGE_KEYS.SERVERS_ACTIVE);
  return (await getServers()).find((s) => s.id === id) ?? null;
}

export async function setActiveServer(id: string): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS.SERVERS_ACTIVE, id);
}

/** Removes a server and everything stored for it: token, chats, queued messages and settings. */
export async function removeServer(id: string): Promise<void> {
  const servers = await getServers();
  const target = servers.find((s) => s.id === id);
  if (!target) return;
  const rest = servers.filter((s) => s.id !== id);
  const host = safeGetHost(target.url);
  // Data is stored per host, so keep it while another entry still points there.
  if (host && !rest.some((s) => safeGetHost(s.url) === host)) {
    // First, so that nothing is saved again while we delete.
    forgetEngine(host);
    await endNativeAccess(target.url);
    await clearHostCache(host);
    await clearHostOutbox(host);
    await AsyncStorage.multiRemove([
      STORAGE_KEYS.serverSettings(host),
      STORAGE_KEYS.syncDone(host),
      STORAGE_KEYS.syncLastTime(host),
      STORAGE_KEYS.syncVersion(host),
      STORAGE_KEYS.swHint(host),
      STORAGE_KEYS.webVersion(host),
    ]);
  }
  await saveServers(rest);
  if ((await AsyncStorage.getItem(STORAGE_KEYS.SERVERS_ACTIVE)) === id) {
    await AsyncStorage.removeItem(STORAGE_KEYS.SERVERS_ACTIVE);
  }
}

export function isPrivateHost(hostname: string): boolean {
  if (
    hostname === "localhost" ||
    hostname === "0.0.0.0" ||
    /\.(localhost|localdomain|internal|corp|home|lan|local)$/.test(hostname) ||
    // A bare name like "homeserver" can only resolve on the local network.
    /^[a-z0-9-]+$/i.test(hostname)
  ) {
    return true;
  }
  const m = hostname.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) // Tailscale and other carrier-grade NAT ranges
  );
}

export type ParsedAddress =
  | { ok: true; candidates: string[]; insecure: boolean }
  | { ok: false; error: string };

/**
 * Turns what someone typed into addresses to try, best first. Without a scheme we try https, then
 * http for local addresses only.
 */
export function parseAddress(input: string): ParsedAddress {
  const typed = input.trim();
  const invalid = { ok: false, error: "Enter an address like chat.example.com" } as const;
  if (!typed || /\s/.test(typed)) return invalid;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed);
  const url = safeParseUrl(hasScheme ? typed : `https://${typed}`);
  if (!url?.hostname || !/^https?:$/.test(url.protocol)) return invalid;

  const path = url.pathname.replace(/\/+$/, "");
  const address = (scheme: string) => `${scheme}//${url.host}${path}`;
  const local = isPrivateHost(url.hostname);
  if (url.protocol === "http:") {
    return local
      ? { ok: true, candidates: [address("http:")], insecure: true }
      : {
          ok: false,
          error: "http:// isn't safe over the internet. Use https://, or a local address.",
        };
  }
  const candidates = [address("https:")];
  if (!hasScheme && local) candidates.push(address("http:"));
  return { ok: true, candidates, insecure: false };
}

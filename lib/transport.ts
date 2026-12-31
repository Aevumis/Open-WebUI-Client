import { getSyncMode, NETWORK_TIMEOUT } from "./constants";
import { getToken } from "./tokens";
import { safeGetHost } from "./url-utils";

/**
 * How we talk to a server's API. Two implementations exist:
 *  - native: fetch with a Bearer token, which the site exposes on versions before 0.14
 *  - page:   fetch inside the signed-in WebView, where the session is an httpOnly cookie that the
 *            site itself renews
 * Sync and sending are written once against this interface.
 */
export interface Transport {
  kind: "native" | "page";
  /** Resolves for any HTTP response; throws NetworkError when none arrived. */
  request(path: string, init?: ApiRequest): Promise<ApiResponse>;
}
export type ApiRequest = { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number };
export type ApiResponse = { status: number; json: unknown };

export class NetworkError extends Error {
  override name = "NetworkError";
}

export function joinUrl(baseUrl: string, path: string): string {
  return baseUrl.replace(/\/+$/, "") + path;
}

export function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Fetch with a deadline that also covers reading the body. */
export async function fetchText(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    throw new NetworkError(
      controller.signal.aborted ? "Timed out" : e instanceof Error ? e.message : String(e)
    );
  } finally {
    clearTimeout(timer);
  }
}

export function nativeTransport(baseUrl: string, token: string): Transport {
  return {
    kind: "native",
    async request(path, { method = "GET", body, timeoutMs = NETWORK_TIMEOUT } = {}) {
      const { status, text } = await fetchText(
        joinUrl(baseUrl, path),
        {
          method,
          // The token is enough. Sending the WebView's cookies too makes servers treat this as a
          // cross-site browser request and refuse it.
          credentials: "omit",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        timeoutMs
      );
      return { status, json: parseJSON(text) };
    },
  };
}

const pageTransports = new Map<string, Transport>();

/** Called by the WebView while its page is loaded. Returns an unregister function. */
export function registerPageTransport(host: string, transport: Transport): () => void {
  pageTransports.set(host, transport);
  return () => {
    if (pageTransports.get(host) === transport) pageTransports.delete(host);
  };
}

/** Picks a transport for the server, or null when we have no way to authenticate yet. */
export async function getTransport(baseUrl: string): Promise<Transport | null> {
  const host = safeGetHost(baseUrl);
  if (!host) return null;
  const page = pageTransports.get(host) ?? null;
  const mode = getSyncMode();
  if (mode === "crawler") return page;
  const token = await getToken(host);
  if (token) return nativeTransport(baseUrl, token);
  return mode === "main" ? null : page;
}

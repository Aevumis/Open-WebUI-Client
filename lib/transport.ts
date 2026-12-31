import { getSyncMode, NETWORK_TIMEOUT } from "./constants";
import { fetchText, joinUrl, parseJSON } from "./http";
import { getAccessToken, hasSession } from "./session";
import { getToken } from "./tokens";
import { safeGetHost } from "./url-utils";

export { fetchText, joinUrl, NetworkError, parseJSON } from "./http";

/**
 * How we talk to a server's API. Two implementations exist:
 *  - native: fetch with a Bearer token: from our own session (0.14 and later, see session.ts), or
 *            the page's token, which earlier versions expose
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

/** Uses this app's own session, renewing it when needed. */
export function sessionTransport(baseUrl: string): Transport {
  return {
    kind: "native",
    async request(path, init) {
      const token = await getAccessToken(baseUrl);
      if (!token) return { status: 401, json: undefined };
      const res = await nativeTransport(baseUrl, token).request(path, init);
      if (res.status !== 401) return res;
      const renewed = await getAccessToken(baseUrl, token);
      return renewed && renewed !== token
        ? nativeTransport(baseUrl, renewed).request(path, init)
        : res;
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
  if (await hasSession(host)) return sessionTransport(baseUrl);
  const token = await getToken(host);
  if (token) return nativeTransport(baseUrl, token);
  return mode === "main" ? null : page;
}

import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { NETWORK_TIMEOUT, PROBE_TIMEOUT, SESSION_REFRESH_MIN_AGE_MS } from "./constants";
import { getErrorMessage } from "./error-utils";
import { fetchText, joinUrl, NetworkError, parseJSON } from "./http";
import { info as logInfo, warn as logWarn } from "./log";
import { clearToken, getToken, hostKey, SECURE_OPTIONS } from "./tokens";
import { safeGetHost, safeParseUrl } from "./url-utils";

/**
 * This app's own session with a server, separate from the one in the web page. Open WebUI 0.14 and
 * later offer it to native apps: the user approves it once on the server's own page (OAuth-style,
 * with PKCE), and we can then renew it without that page.
 */
type Session = {
  id: string;
  access: string;
  /** Server time, in seconds. */
  accessExpiresAt: number;
  refresh: string;
  /** Device time, in milliseconds. */
  renewedAt: number;
  /**
   * Set before a renewal is sent. Each refresh token works once, and using it again ends the
   * session, except with the same request id. So after a crash or a lost response we must repeat
   * exactly this request.
   */
  renewalId?: string;
};

const AUTH = "/api/v1/auths/sessions";
// Open WebUI requires a loopback address. Nothing listens there: the WebView hands us the redirect.
const REDIRECT_URI = "http://127.0.0.1:47213/callback";

const key = (host: string) => `session.${hostKey(host)}`;
const cache = new Map<string, Session | null>();

async function load(host: string): Promise<Session | null> {
  const known = cache.get(host);
  if (known !== undefined) return known;
  try {
    const raw = await SecureStore.getItemAsync(key(host), SECURE_OPTIONS);
    const session = raw ? (JSON.parse(raw) as Session) : null;
    cache.set(host, session);
    return session;
  } catch (e) {
    logWarn("auth", "session read failed", { error: getErrorMessage(e) });
    return null;
  }
}

async function save(host: string, session: Session): Promise<void> {
  await SecureStore.setItemAsync(key(host), JSON.stringify(session), SECURE_OPTIONS);
  cache.set(host, session);
}

async function forget(host: string): Promise<void> {
  cache.set(host, null);
  await SecureStore.deleteItemAsync(key(host), SECURE_OPTIONS);
}

export const hasSession = async (host: string) => (await load(host)) !== null;

/** Whether we can make requests without the web page, and so while the app is closed. */
export const hasNativeAccess = async (host: string) =>
  (await hasSession(host)) || (await getToken(host)) !== null;

/** Requests without cookies, which would make the server treat us as a browser. */
async function call(
  baseUrl: string,
  method: "GET" | "POST" | "DELETE",
  path: string,
  {
    body,
    access,
    timeoutMs = NETWORK_TIMEOUT,
  }: { body?: object; access?: string; timeoutMs?: number }
): Promise<{ status: number; json: any }> {
  const { status, text } = await fetchText(
    joinUrl(baseUrl, path),
    {
      method,
      credentials: "omit",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        ...(access ? { authorization: `Bearer ${access}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    timeoutMs
  );
  return { status, json: parseJSON(text) };
}

/** Whether the server offers sessions to apps. Admins can turn them off. */
export async function supportsAppSessions(baseUrl: string): Promise<boolean> {
  try {
    const { json } = await call(baseUrl, "GET", "/api/config", { timeoutMs: PROBE_TIMEOUT });
    return json?.features?.auth_sessions === true;
  } catch {
    return false;
  }
}

export type SessionRequest = {
  /** The server's page where the user approves this app. */
  approvalUrl: string;
  /** True for the redirect that ends the approval. It must not be loaded. */
  isCallback(url: string): boolean;
  /** Completes the sign-in with that redirect. */
  finish(callbackUrl: string): Promise<void>;
};

const base64Url = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** 256 random bits, as 64 characters that are valid in a PKCE verifier. */
const secret = () =>
  Array.from(Crypto.getRandomBytes(32), (b) => b.toString(16).padStart(2, "0")).join("");

export async function requestSession(baseUrl: string): Promise<SessionRequest> {
  const host = safeGetHost(baseUrl)!;
  const state = secret();
  const verifier = secret();
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  const { status, json } = await call(baseUrl, "POST", `${AUTH}/requests`, {
    body: {
      name: `Open WebUI Client (${Platform.OS === "ios" ? "iOS" : "Android"})`,
      redirect_uri: REDIRECT_URI,
      state,
      code_challenge: base64Url(digest),
    },
  });
  const id = json?.session_id;
  if (status !== 200 || typeof id !== "string") {
    throw new Error("The server didn’t accept the request.");
  }

  return {
    approvalUrl: joinUrl(baseUrl, `/auth/sessions/${encodeURIComponent(id)}`),
    isCallback: (url) => url.startsWith(`${REDIRECT_URI}?`),
    finish: async (callbackUrl) => {
      const params = safeParseUrl(callbackUrl)?.searchParams;
      if (params?.get("state") !== state) throw new Error("The answer didn’t match the request.");
      const res = await call(baseUrl, "POST", `${AUTH}/exchange`, {
        body: {
          session_id: id,
          code: params.get("code"),
          code_verifier: verifier,
          redirect_uri: REDIRECT_URI,
        },
      });
      const session = res.status === 200 ? parseSession(res.json) : null;
      if (!session) throw new Error("The server didn’t complete the sign-in.");
      await save(host, session);
      logInfo("auth", "app session started");
    },
  };
}

function parseSession(json: any): Session | null {
  const { session_id, token, expires_at, refresh_token } = json ?? {};
  if (![session_id, token, refresh_token].every((v) => typeof v === "string" && v)) return null;
  return {
    id: session_id,
    access: token,
    accessExpiresAt: Number(expires_at) || 0,
    refresh: refresh_token,
    renewedAt: Date.now(),
  };
}

const renewing = new Map<string, Promise<string | null>>();

/**
 * A valid access token, or null when there is no session (any more). Pass the token that the
 * server just refused to get a new one.
 */
export async function getAccessToken(baseUrl: string, refused?: string): Promise<string | null> {
  const host = safeGetHost(baseUrl)!;
  // One at a time: two renewals with the same refresh token would end the session.
  const running = renewing.get(host);
  if (running) return running;
  const run = (async () => {
    const session = await load(host);
    if (!session) return null;
    // The device's clock may be wrong, so a token we got just now is used whatever its expiry.
    const fresh = Math.abs(Date.now() - session.renewedAt) < SESSION_REFRESH_MIN_AGE_MS;
    const valid = session.accessExpiresAt * 1000 > Date.now() + 60_000;
    const usable = !session.renewalId && (fresh || (valid && session.access !== refused));
    return usable ? session.access : renew(baseUrl, host, session);
  })().finally(() => renewing.delete(host));
  renewing.set(host, run);
  return run;
}

async function renew(baseUrl: string, host: string, session: Session): Promise<string | null> {
  const attempt = { ...session, renewalId: session.renewalId ?? Crypto.randomUUID() };
  await save(host, attempt);
  const { status, json } = await call(baseUrl, "POST", `${AUTH}/refresh`, {
    body: { refresh_token: attempt.refresh, request_id: attempt.renewalId },
  });
  const renewed = status === 200 ? parseSession(json) : null;
  // The user may have signed out in the meantime.
  if ((await load(host))?.id !== session.id) return null;
  if (renewed) {
    await save(host, renewed);
    return renewed.access;
  }
  if (status === 401) {
    logInfo("auth", "app session ended");
    await forget(host);
    return null;
  }
  // Rate limits, maintenance, a proxy in the way: the session may still be fine.
  throw new NetworkError(`Could not renew the session (HTTP ${status})`);
}

/** Drops our access at once, and ends the session on the server when that can be reached. */
export async function endNativeAccess(baseUrl: string): Promise<void> {
  const host = safeGetHost(baseUrl);
  if (!host) return;
  const session = await load(host);
  await forget(host);
  await clearToken(host);
  // Not awaited: it may take a while, and nothing depends on it. If it fails, the session expires
  // by itself and can be ended in Open WebUI's settings.
  if (session) revoke(baseUrl, session).catch(() => {});
}

async function revoke(baseUrl: string, session: Session): Promise<void> {
  const end = (access: string) =>
    call(baseUrl, "DELETE", `${AUTH}/${session.id}`, { access, timeoutMs: PROBE_TIMEOUT });
  if ((await end(session.access)).status !== 401) return;
  const { json } = await call(baseUrl, "POST", `${AUTH}/refresh`, {
    body: {
      refresh_token: session.refresh,
      request_id: session.renewalId ?? Crypto.randomUUID(),
    },
    timeoutMs: PROBE_TIMEOUT,
  });
  if (json?.token) await end(json.token);
}

export function resetSessionsForTests() {
  cache.clear();
}

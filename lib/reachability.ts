import { PROBE_TIMEOUT } from "./constants";
import { fetchText, joinUrl, parseJSON } from "./transport";

export type ProbeResult = {
  reachable: boolean;
  /** Set when the response is recognisably Open WebUI. */
  version?: string;
};

/**
 * Asks the server itself whether it is up. General internet access is the wrong question: a LAN
 * server works without it, and a stopped server or VPN fails with it.
 */
export async function probeServer(baseUrl: string): Promise<ProbeResult> {
  try {
    const { status, text } = await fetchText(
      joinUrl(baseUrl, "/api/version"),
      { headers: { accept: "application/json" } },
      PROBE_TIMEOUT
    );
    // Gateway errors mean a proxy answered for a server that is down. Any other answer, including
    // a sign-in page in front of the server, means the WebView can load something useful.
    if (status >= 502) return { reachable: false };
    const version = (parseJSON(text) as { version?: unknown } | undefined)?.version;
    return { reachable: true, ...(typeof version === "string" ? { version } : {}) };
  } catch {
    return { reachable: false };
  }
}

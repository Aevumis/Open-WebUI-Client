/** No HTTP response arrived. */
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

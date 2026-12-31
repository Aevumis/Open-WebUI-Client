import type { CacheIndexItem } from "./cache";
import { toEpochMs } from "./chat-content";
import type { Transport } from "./transport";

/** Chats on the server whose title or messages match, or the latest ones without a query. */
export async function findServerChats(
  api: Transport,
  host: string,
  query: string
): Promise<CacheIndexItem[]> {
  const q = query.trim();
  const { status, json } = await api.request(
    q
      ? `/api/v1/chats/search?text=${encodeURIComponent(q)}&page=1`
      : "/api/v1/chats/?page=1&include_folders=true"
  );
  if (status !== 200 || !Array.isArray(json)) throw new Error(`HTTP ${status}`);
  return json
    .filter((c) => typeof c?.id === "string")
    .map((c) => ({
      key: `${host}/${c.id}`,
      host,
      id: c.id,
      title: typeof c.title === "string" ? c.title : null,
      updatedAt: toEpochMs(c.updated_at),
    }));
}

/** Both lists as one, newest first. What the server says about a chat is more recent. */
export function mergeChats(saved: CacheIndexItem[], server: CacheIndexItem[]): CacheIndexItem[] {
  const all = new Map([...saved, ...server].map((c) => [c.key, c]));
  return [...all.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

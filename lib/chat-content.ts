import { ConversationData, MessageNode } from "./types";

/** Open WebUI sends epoch seconds; tolerate milliseconds and ISO strings too. 0 = unknown. */
export function toEpochMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : value;
  }
  if (typeof value === "string" && value) {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

export function chatUpdatedAt(data: ConversationData | undefined, fallback: number): number {
  return (
    toEpochMs(data?.updated_at) ||
    toEpochMs(data?.updatedAt) ||
    toEpochMs(data?.chat?.timestamp) ||
    toEpochMs(data?.created_at) ||
    toEpochMs(data?.timestamp) ||
    fallback
  );
}

/** Message content is a string, or a list of parts when it includes images. */
export function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p.text === "string" ? p.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

/** Root-to-leaf messages of the branch ending at `leafId`. */
export function messagePath(
  messages: Record<string, MessageNode>,
  leafId: string | null | undefined
): MessageNode[] {
  const path: MessageNode[] = [];
  const seen = new Set<string>();
  let id = leafId;
  while (id && !seen.has(id)) {
    const node = messages[id];
    if (!node) break;
    seen.add(id);
    path.push(node);
    id = node.parentId;
  }
  return path.reverse();
}

/** All message text of a chat (every branch), for search. */
export function searchableText(data: ConversationData | undefined): string {
  const nodes = Object.values(data?.chat?.history?.messages ?? {});
  return nodes
    .map((n) => contentText(n?.content))
    .filter(Boolean)
    .join("\n");
}

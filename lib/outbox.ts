import {
  MAX_OUTBOX_ITEMS,
  OUTBOX_MAX_RETRIES,
  OUTBOX_PARALLEL_CHATS,
  OUTBOX_RETRY_BASE_MS,
  OUTBOX_RETRY_MAX_MS,
} from "./constants";
import { getDb, writeTx } from "./db";
import { uuid } from "./ids";
import { info as logInfo } from "./log";
import { sendQueued, type SendOutcome } from "./send";
import type { Transport } from "./transport";
import { contentText } from "./chat-content";
import { OutboxBody } from "./types";

export type OutboxItem = {
  id: string;
  host: string;
  chatId: string;
  body: OutboxBody;
  /** "failed" items stay until the user retries, edits or deletes them. */
  status: "pending" | "failed";
  tries: number;
  lastError: string | null;
  createdAt: number;
  nextAttemptAt: number;
  userMessageId: string;
  responseMessageId: string;
};

type Row = Omit<OutboxItem, "body"> & { body: string };

const SELECT = `SELECT id, host, chat_id AS chatId, body, status, tries, last_error AS lastError,
  created_at AS createdAt, next_attempt_at AS nextAttemptAt,
  user_message_id AS userMessageId, response_message_id AS responseMessageId FROM outbox`;

export function outboxText(body: OutboxBody): string {
  if ("uiText" in body) return String(body.uiText);
  const own = (body.user_message as { content?: unknown } | undefined)?.content;
  return contentText(own ?? body.messages?.filter((m) => m.role === "user").at(-1)?.content);
}

export async function listOutbox(host?: string): Promise<OutboxItem[]> {
  const db = await getDb();
  const rows = host
    ? await db.getAllAsync<Row>(`${SELECT} WHERE host = ? ORDER BY created_at, rowid`, [host])
    : await db.getAllAsync<Row>(`${SELECT} ORDER BY created_at, rowid`);
  return rows.map((r) => ({ ...r, body: JSON.parse(r.body) as OutboxBody }));
}

export async function countOutbox(host: string): Promise<{ pending: number; failed: number }> {
  const db = await getDb();
  const rows = await db.getAllAsync<{ status: string; n: number }>(
    "SELECT status, COUNT(*) AS n FROM outbox WHERE host = ? GROUP BY status",
    [host]
  );
  const of = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
  return { pending: of("pending"), failed: of("failed") };
}

export async function enqueue(
  host: string,
  item: { chatId: string; body: OutboxBody; id?: string; createdAt?: number }
): Promise<void> {
  await writeTx(async (db) => {
    const total = await db.getFirstAsync<{ n: number }>("SELECT COUNT(*) AS n FROM outbox");
    // Refuse rather than silently dropping something the user already queued.
    if ((total?.n ?? 0) >= MAX_OUTBOX_ITEMS) throw new Error("The outbox is full");
    await db.runAsync(
      `INSERT OR IGNORE INTO outbox (id, host, chat_id, body, status, tries, last_error, created_at,
        next_attempt_at, user_message_id, response_message_id)
       VALUES (?, ?, ?, ?, 'pending', 0, NULL, ?, 0, ?, ?)`,
      [
        item.id ?? uuid(),
        host,
        item.chatId,
        JSON.stringify(item.body),
        item.createdAt ?? Date.now(),
        uuid(),
        uuid(),
      ]
    );
  });
}

export async function removeOutboxItem(id: string): Promise<void> {
  await writeTx((db) => db.runAsync("DELETE FROM outbox WHERE id = ?", [id]));
}

export async function clearHostOutbox(host: string): Promise<void> {
  await writeTx((db) => db.runAsync("DELETE FROM outbox WHERE host = ?", [host]));
}

export async function retryOutboxItem(id: string): Promise<void> {
  await writeTx((db) =>
    db.runAsync(
      "UPDATE outbox SET status = 'pending', tries = 0, last_error = NULL, next_attempt_at = 0 WHERE id = ?",
      [id]
    )
  );
}

/** Replaces the text. New message ids, because this is now a different message. */
export async function editOutboxItem(id: string, text: string): Promise<void> {
  await writeTx((db) =>
    db.runAsync(
      `UPDATE outbox SET body = ?, status = 'pending', tries = 0, last_error = NULL,
        next_attempt_at = 0, user_message_id = ?, response_message_id = ? WHERE id = ?`,
      [JSON.stringify({ uiText: text }), uuid(), uuid(), id]
    )
  );
}

async function recordFailure(item: OutboxItem, error: string, permanent: boolean) {
  const tries = item.tries + 1;
  const failed = permanent || tries >= OUTBOX_MAX_RETRIES;
  const delay = Math.min(OUTBOX_RETRY_BASE_MS * 2 ** item.tries, OUTBOX_RETRY_MAX_MS);
  await writeTx((db) =>
    db.runAsync(
      "UPDATE outbox SET status = ?, tries = ?, last_error = ?, next_attempt_at = ? WHERE id = ?",
      [failed ? "failed" : "pending", tries, error, Date.now() + delay, item.id]
    )
  );
}

export type DrainResult = {
  sent: number;
  failed: number;
  /** Set when the whole drain had to stop, not just one message. */
  stopped?: "auth" | "offline";
};

const draining = new Map<string, Promise<DrainResult>>();
const sending = new Set<string>();

/** True while this message is on the wire, when it must not be edited or deleted. */
export function isSending(id: string): boolean {
  return sending.has(id);
}

/** Sends everything that is due for a host. Concurrent calls share one run. */
export function drain(host: string, api: Transport): Promise<DrainResult> {
  const running = draining.get(host);
  if (running) return running;
  const run = drainOnce(host, api).finally(() => draining.delete(host));
  draining.set(host, run);
  return run;
}

async function getOutboxItem(id: string): Promise<OutboxItem | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<Row>(`${SELECT} WHERE id = ?`, [id]);
  return row && { ...row, body: JSON.parse(row.body) as OutboxBody };
}

async function drainOnce(host: string, api: Transport): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, failed: 0 };
  // Messages in one chat go in order, each after the reply to the one before it. So we send the
  // first of each chat, and different chats at the same time.
  const firsts = new Map<string, string>();
  for (const i of await listOutbox(host)) {
    if (i.status === "pending" && !firsts.has(i.chatId)) firsts.set(i.chatId, i.id);
  }
  const queue = [...firsts.values()];

  const sendOne = async (id: string) => {
    // Re-read: the user may have edited or deleted it while earlier ones were sending.
    const item = await getOutboxItem(id);
    if (!item || item.status !== "pending" || item.nextAttemptAt > Date.now()) return;

    let outcome: SendOutcome;
    sending.add(id);
    try {
      outcome = await sendQueued(api, item);
      if (outcome.kind === "sent") await removeOutboxItem(id);
    } finally {
      sending.delete(id);
    }
    logInfo("outbox", "send", { outcome: outcome.kind });

    if (outcome.kind === "sent") {
      result.sent++;
    } else if (outcome.kind === "auth" || outcome.kind === "offline") {
      // Not this message's fault: leave its retry budget alone.
      result.stopped ??= outcome.kind;
    } else if (outcome.kind === "retry" || outcome.kind === "failed") {
      const permanent = outcome.kind === "failed";
      await recordFailure(item, outcome.error, permanent);
      if (permanent || item.tries + 1 >= OUTBOX_MAX_RETRIES) result.failed++;
    }
  };
  const worker = async () => {
    while (queue.length && !result.stopped) await sendOne(queue.shift()!);
  };
  // Wait for all of them even if one throws, so that no later drain overlaps with this one.
  const runs = await Promise.allSettled(Array.from({ length: OUTBOX_PARALLEL_CHATS }, worker));
  for (const r of runs) if (r.status === "rejected") throw r.reason;
  return result;
}

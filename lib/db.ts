import * as SQLite from "expo-sqlite";
import { withLock } from "./mutex";

const SCHEMA_VERSION = 1;

// chats.rid ties each row to its full-text entry. The trigram tokenizer gives substring
// matches in every script, including those written without spaces.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS chats (
  rid INTEGER PRIMARY KEY,
  host TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT,
  updated_at INTEGER NOT NULL,
  last_access INTEGER NOT NULL,
  size INTEGER NOT NULL,
  entry TEXT NOT NULL,
  UNIQUE (host, id)
);
CREATE INDEX IF NOT EXISTS chats_updated ON chats (updated_at DESC);
CREATE VIRTUAL TABLE IF NOT EXISTS chats_fts USING fts5(title, body, tokenize='trigram');
CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY,
  host TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL,
  tries INTEGER NOT NULL,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL,
  user_message_id TEXT NOT NULL,
  response_message_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS outbox_host ON outbox (host, created_at);
`;

let opening: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!opening) {
    opening = (async () => {
      const db = await SQLite.openDatabaseAsync("openwebui.db");
      await db.execAsync("PRAGMA journal_mode = WAL;");
      const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
      if ((row?.user_version ?? 0) < SCHEMA_VERSION) {
        await db.execAsync(`BEGIN;${SCHEMA}PRAGMA user_version = ${SCHEMA_VERSION};COMMIT;`);
      }
      return db;
    })();
    // Let the next caller retry instead of caching a failed open forever.
    opening.catch(() => {
      opening = null;
    });
  }
  return opening;
}

/**
 * Runs writes as one transaction. All writers go through here: the connection is shared, so an
 * unrelated write could otherwise land in (and roll back with) someone else's transaction.
 * Not re-entrant, like the mutex it uses.
 *
 * @param opts.disposable - For data we can download again. Doesn't wait for the disk, which is much
 *   faster; a power cut can undo the last few writes, but not damage the database.
 */
export async function writeTx<T>(
  fn: (db: SQLite.SQLiteDatabase) => Promise<T>,
  opts: { disposable?: boolean } = {}
): Promise<T> {
  const db = await getDb();
  return withLock("db-write", 0, async () => {
    let result!: T;
    await db.execAsync(`PRAGMA synchronous = ${opts.disposable ? "NORMAL" : "FULL"};`);
    await db.withTransactionAsync(async () => {
      result = await fn(db);
    });
    return result;
  });
}

/** Test hook: forget the open database. */
export function resetDbForTests() {
  opening = null;
}

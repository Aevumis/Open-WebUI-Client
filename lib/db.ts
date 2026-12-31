import * as SQLite from "expo-sqlite";
import { withLock } from "./mutex";

// chats.rid ties each row to its full-text entry. The trigram tokenizer gives substring
// matches in every script, including those written without spaces.
const V1 = `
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

// Stores no text and no positions in the index, which made it several times the size of the chats.
// Matches are therefore only candidates; searchCache checks them against the chat itself.
// Rows with packed = 0 are from before this and not in the index yet; see packOldChats.
const V2 = `
ALTER TABLE chats ADD COLUMN packed INTEGER NOT NULL DEFAULT 0;
DROP TABLE chats_fts;
CREATE VIRTUAL TABLE chats_fts USING fts5(
  title, body, tokenize='trigram', content='', contentless_delete=1, detail=none
);
`;

const MIGRATIONS = [V1, V2];

let opening: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!opening) {
    opening = (async () => {
      const db = await SQLite.openDatabaseAsync("openwebui.db");
      // auto_vacuum only takes effect here on a new database; compactDb converts older ones.
      // The log is otherwise kept at its largest size ever.
      await db.execAsync(
        "PRAGMA auto_vacuum = INCREMENTAL; PRAGMA journal_mode = WAL; PRAGMA journal_size_limit = 0;"
      );
      const row = await db.getFirstAsync<{ user_version: number }>("PRAGMA user_version");
      const steps = MIGRATIONS.slice(row?.user_version ?? 0);
      if (steps.length) {
        await db.execAsync(
          `BEGIN;${steps.join("")}PRAGMA user_version = ${MIGRATIONS.length};COMMIT;`
        );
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

/** Gives space that is no longer used back to the system. Quick when there is little to do. */
export async function compactDb(): Promise<void> {
  const db = await getDb();
  await withLock("db-write", 0, async () => {
    const row = await db.getFirstAsync<{ auto_vacuum: number }>("PRAGMA auto_vacuum");
    // 2 = incremental. Databases from older versions have to be rewritten once.
    const shrink = row?.auto_vacuum === 2 ? "PRAGMA incremental_vacuum;" : "VACUUM;";
    await db.execAsync(`${shrink}PRAGMA wal_checkpoint(TRUNCATE);`);
  });
}

/** Test hook: forget the open database. */
export function resetDbForTests() {
  opening = null;
}

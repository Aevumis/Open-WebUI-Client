// Runs the app's real SQL against Node's built-in SQLite (Node 22.13+).
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

function open() {
  const db = new DatabaseSync(":memory:");
  const args = (params) => (params ?? []).map((p) => (p === undefined ? null : p));
  return {
    execAsync: async (sql) => db.exec(sql),
    runAsync: async (sql, params) => db.prepare(sql).run(...args(params)),
    getFirstAsync: async (sql, params) => db.prepare(sql).get(...args(params)) ?? null,
    getAllAsync: async (sql, params) => db.prepare(sql).all(...args(params)),
    withTransactionAsync: async (fn) => {
      db.exec("BEGIN");
      try {
        await fn();
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

module.exports = { openDatabaseAsync: async () => open() };

const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS schedules (
      id              TEXT PRIMARY KEY,
      type            TEXT NOT NULL,
      payload         TEXT NOT NULL,
      status          TEXT NOT NULL,
      source          TEXT NOT NULL DEFAULT 'api',
      schedule_at     TEXT,
      cron_expr       TEXT,
      next_run_at     TEXT,
      attempts        INTEGER NOT NULL DEFAULT 0,
      max_attempts    INTEGER NOT NULL,
      timeout_ms      INTEGER NOT NULL,
      idempotency_key TEXT UNIQUE,
      locked_by       TEXT,
      locked_until    TEXT,
      last_error      TEXT,
      result          TEXT,
      correlation_id  TEXT,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules (status, next_run_at);

    CREATE TABLE IF NOT EXISTS schedule_runs (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id    TEXT NOT NULL REFERENCES schedules (id) ON DELETE CASCADE,
      attempt        INTEGER NOT NULL,
      status         TEXT NOT NULL,
      started_at     TEXT NOT NULL,
      finished_at    TEXT,
      duration_ms    INTEGER,
      error          TEXT,
      correlation_id TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_runs_schedule ON schedule_runs (schedule_id);
  `);
  return db;
}

module.exports = { openDb };

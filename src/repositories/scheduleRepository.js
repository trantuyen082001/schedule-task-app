// Data-access layer. Only this file knows SQL and column names.
const FIELD_COLUMNS = {
  status: 'status',
  nextRunAt: 'next_run_at',
  attempts: 'attempts',
  lastError: 'last_error',
  result: 'result',
  lockedBy: 'locked_by',
  lockedUntil: 'locked_until',
  updatedAt: 'updated_at',
};

function buildSet(patch) {
  const cols = [];
  const vals = [];
  for (const [key, value] of Object.entries(patch)) {
    const col = FIELD_COLUMNS[key];
    if (!col) throw new Error(`Unknown field: ${key}`);
    cols.push(`${col} = ?`);
    vals.push(key === 'result' && value != null ? JSON.stringify(value) : value ?? null);
  }
  return { sql: cols.join(', '), vals };
}

function toTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    payload: JSON.parse(row.payload),
    status: row.status,
    source: row.source,
    scheduleAt: row.schedule_at,
    cronExpr: row.cron_expr,
    nextRunAt: row.next_run_at,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    timeoutMs: row.timeout_ms,
    idempotencyKey: row.idempotency_key,
    lastError: row.last_error,
    result: row.result ? JSON.parse(row.result) : null,
    correlationId: row.correlation_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

class ScheduleRepository {
  constructor(db) {
    this.db = db;
  }

  insert(t) {
    this.db
      .prepare(`
        INSERT INTO schedules (id, type, payload, status, source, schedule_at, cron_expr, next_run_at,
                               attempts, max_attempts, timeout_ms, idempotency_key, correlation_id,
                               created_at, updated_at)
        VALUES (@id, @type, @payload, @status, @source, @scheduleAt, @cronExpr, @nextRunAt,
                0, @maxAttempts, @timeoutMs, @idempotencyKey, @correlationId, @createdAt, @updatedAt)`)
      .run({
        id: t.id,
        type: t.type,
        payload: JSON.stringify(t.payload),
        status: t.status,
        source: t.source,
        scheduleAt: t.scheduleAt ?? null,
        cronExpr: t.cronExpr ?? null,
        nextRunAt: t.nextRunAt,
        maxAttempts: t.maxAttempts,
        timeoutMs: t.timeoutMs,
        idempotencyKey: t.idempotencyKey ?? null,
        correlationId: t.correlationId ?? null,
        createdAt: t.createdAt,
        updatedAt: t.updatedAt,
      });
  }

  findById(id) {
    return toTask(this.db.prepare('SELECT * FROM schedules WHERE id = ?').get(id));
  }

  findByIdempotencyKey(key) {
    return toTask(this.db.prepare('SELECT * FROM schedules WHERE idempotency_key = ?').get(key));
  }

  list({ status, type, limit, offset }) {
    const where = [];
    const params = [];
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    if (type) {
      where.push('type = ?');
      params.push(type);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = this.db.prepare(`SELECT COUNT(*) AS n FROM schedules ${clause}`).get(...params).n;
    const rows = this.db
      .prepare(`SELECT * FROM schedules ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);
    return { items: rows.map(toTask), total };
  }

  update(id, patch) {
    const { sql, vals } = buildSet(patch);
    return this.db.prepare(`UPDATE schedules SET ${sql} WHERE id = ?`).run(...vals, id).changes;
  }

  // Compare-and-set: only updates when the current status is one of `from`.
  updateWhereStatus(id, from, patch) {
    const { sql, vals } = buildSet(patch);
    const placeholders = from.map(() => '?').join(', ');
    return this.db
      .prepare(`UPDATE schedules SET ${sql} WHERE id = ? AND status IN (${placeholders})`)
      .run(...vals, id, ...from).changes;
  }

  // Atomically claims due tasks. Each row is claimed with a conditional UPDATE, so two
  // workers can never run the same task (no duplicate runs).
  claimDue(nowIso, owner, lockedUntilIso, limit) {
    const tx = this.db.transaction(() => {
      const due = this.db
        .prepare(`SELECT id FROM schedules
                  WHERE status IN ('PENDING', 'RETRYING') AND next_run_at <= ?
                  ORDER BY next_run_at ASC LIMIT ?`)
        .all(nowIso, limit);
      const claim = this.db.prepare(`
        UPDATE schedules
        SET status = 'RUNNING', attempts = attempts + 1, locked_by = ?, locked_until = ?, updated_at = ?
        WHERE id = ? AND status IN ('PENDING', 'RETRYING') AND next_run_at <= ?`);
      return due
        .map((row) => row.id)
        .filter((id) => claim.run(owner, lockedUntilIso, nowIso, id, nowIso).changes === 1);
    });
    return tx.immediate();
  }

  // Tasks left RUNNING with an expired lock (process crashed mid-run) go back to PENDING.
  recoverStale(nowIso) {
    return this.db
      .prepare(`UPDATE schedules SET status = 'PENDING', locked_by = NULL, locked_until = NULL, updated_at = ?
                WHERE status = 'RUNNING' AND locked_until < ?`)
      .run(nowIso, nowIso).changes;
  }

  insertRun(r) {
    return this.db
      .prepare(`INSERT INTO schedule_runs (schedule_id, attempt, status, started_at, correlation_id)
                VALUES (?, ?, ?, ?, ?)`)
      .run(r.scheduleId, r.attempt, r.status, r.startedAt, r.correlationId ?? null).lastInsertRowid;
  }

  finishRun(runId, { status, finishedAt, durationMs, error }) {
    this.db
      .prepare('UPDATE schedule_runs SET status = ?, finished_at = ?, duration_ms = ?, error = ? WHERE id = ?')
      .run(status, finishedAt, durationMs, error ?? null, runId);
  }

  listRuns(scheduleId) {
    return this.db
      .prepare(`SELECT id, attempt, status, started_at AS startedAt, finished_at AS finishedAt,
                       duration_ms AS durationMs, error, correlation_id AS correlationId
                FROM schedule_runs WHERE schedule_id = ? ORDER BY id ASC`)
      .all(scheduleId);
  }

  ping() {
    this.db.prepare('SELECT 1').get();
    return true;
  }
}

module.exports = { ScheduleRepository };

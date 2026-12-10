// Business logic: create, push (external queue), query, cancel/pause/resume.
// Knows nothing about HTTP (routes) or SQL (repository).
const { randomUUID } = require('crypto');
const { AppError, validationError, notFoundError, conflictError } = require('../errors');
const { validateCreate, STATUSES, TYPES } = require('../validation');
const { nextCronRun } = require('../utils/cron');
const log = require('../logger');

const MAX_PUSH_ITEMS = 100;
const toInt = (v, def) => {
  const n = Number.parseInt(v, 10);
  return Number.isNaN(n) ? def : n;
};

class ScheduleService {
  constructor({ repo, clock = () => new Date() }) {
    this.repo = repo;
    this.clock = clock;
  }

  // Returns { task, created }. Same idempotencyKey -> the existing task, created=false (FR09).
  create(body, { source = 'api', headerKey } = {}) {
    const input = validateCreate(body, headerKey);

    if (input.idempotencyKey) {
      const existing = this.repo.findByIdempotencyKey(input.idempotencyKey);
      if (existing) return { task: existing, created: false };
    }

    const now = this.clock();
    const nowIso = now.toISOString();
    const task = {
      id: randomUUID(),
      ...input,
      source,
      status: 'PENDING',
      nextRunAt: input.scheduleAt ?? (input.cronExpr ? nextCronRun(input.cronExpr, now) : nowIso),
      correlationId: log.getCorrelationId(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    try {
      this.repo.insert(task);
    } catch (err) {
      // Two concurrent pushes with the same key: the UNIQUE index lets only one win.
      if (input.idempotencyKey && /UNIQUE constraint/.test(err.message)) {
        return { task: this.repo.findByIdempotencyKey(input.idempotencyKey), created: false };
      }
      throw err;
    }
    log.info('schedule created', { scheduleId: task.id, type: task.type, source });
    return { task: this.repo.findById(task.id), created: true };
  }

  // Accepts one task, an array, or { tasks: [...] }. Each item is processed independently.
  push(body, { headerKey } = {}) {
    const items = Array.isArray(body) ? body : Array.isArray(body?.tasks) ? body.tasks : [body];
    if (items.length === 0 || items.length > MAX_PUSH_ITEMS) {
      throw validationError(`push accepts 1..${MAX_PUSH_ITEMS} tasks per request`);
    }
    const results = items.map((item, index) => {
      try {
        const { task, created } = this.create(item, {
          source: 'external',
          headerKey: items.length === 1 ? headerKey : undefined,
        });
        return { index, status: created ? 'QUEUED' : 'DUPLICATE', task };
      } catch (err) {
        return {
          index,
          status: 'REJECTED',
          error: {
            code: err instanceof AppError ? err.code : 'INTERNAL_ERROR',
            message: err.message,
            details: err.details,
          },
        };
      }
    });
    const count = (s) => results.filter((r) => r.status === s).length;
    const summary = { total: results.length, queued: count('QUEUED'), duplicates: count('DUPLICATE'), rejected: count('REJECTED') };
    log.info('push processed', summary);
    return { summary, results };
  }

  get(id) {
    const task = this.repo.findById(id);
    if (!task) throw notFoundError('Schedule');
    return task;
  }

  list(query = {}) {
    const limit = Math.min(Math.max(toInt(query.limit, 20), 1), 100);
    const offset = Math.max(toInt(query.offset, 0), 0);
    if (query.status && !STATUSES.includes(query.status)) {
      throw validationError('invalid status filter', [{ field: 'status', message: `must be one of ${STATUSES.join(', ')}` }]);
    }
    if (query.type && !TYPES.includes(query.type)) {
      throw validationError('invalid type filter', [{ field: 'type', message: `must be one of ${TYPES.join(', ')}` }]);
    }
    const { items, total } = this.repo.list({ status: query.status, type: query.type, limit, offset });
    return { items, total, limit, offset };
  }

  runs(id) {
    this.get(id);
    return this.repo.listRuns(id);
  }

  cancel(id) {
    return this.transition(id, ['PENDING', 'RETRYING', 'PAUSED'], 'CANCELLED');
  }

  pause(id) {
    return this.transition(id, ['PENDING', 'RETRYING'], 'PAUSED');
  }

  resume(id) {
    return this.transition(id, ['PAUSED'], 'PENDING');
  }

  // Only tasks that have not started can change state; RUNNING tasks return 409.
  transition(id, from, to) {
    const task = this.get(id);
    const changed = this.repo.updateWhereStatus(id, from, {
      status: to,
      lockedBy: null,
      lockedUntil: null,
      updatedAt: this.clock().toISOString(),
    });
    if (changed === 0) throw conflictError(`Cannot change status from ${task.status} to ${to}`);
    log.info('schedule status changed', { scheduleId: id, from: task.status, to });
    return this.get(id);
  }
}

module.exports = { ScheduleService };

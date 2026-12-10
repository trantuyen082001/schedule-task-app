// Scheduler engine: polls for due tasks, runs them with a concurrency limit,
// enforces timeouts, and retries transient failures with exponential backoff.
const os = require('os');
const { randomUUID } = require('crypto');
const log = require('../logger');
const { TaskError } = require('../errors');
const { nextCronRun } = require('../utils/cron');

const MAX_BACKOFF_MS = 5 * 60 * 1000;
const MAX_TIMEOUT_MS = 600 * 1000;
const LOCK_GRACE_MS = 60 * 1000;

const backoffMs = (baseMs, attempt) => Math.min(baseMs * 2 ** (attempt - 1), MAX_BACKOFF_MS);

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new TaskError(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

class Scheduler {
  constructor({ repo, handlers, config, clock = () => new Date() }) {
    this.repo = repo;
    this.handlers = handlers;
    this.config = config;
    this.clock = clock;
    this.owner = `${os.hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
    this.timer = null;
    this.inFlight = new Set();
  }

  start() {
    const recovered = this.repo.recoverStale(this.clock().toISOString());
    if (recovered) log.warn('recovered stale running tasks', { count: recovered });
    this.timer = setInterval(() => {
      this.tick().catch((err) => log.error('scheduler tick failed', { error: err.message }));
    }, this.config.pollIntervalMs);
    this.timer.unref();
    log.info('scheduler started', { owner: this.owner, pollIntervalMs: this.config.pollIntervalMs });
  }

  isRunning() {
    return this.timer !== null;
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.drain();
    log.info('scheduler stopped');
  }

  async drain() {
    await Promise.allSettled([...this.inFlight]);
  }

  // One polling cycle: claim due tasks up to the free concurrency slots and start them.
  async tick() {
    const slots = this.config.maxConcurrency - this.inFlight.size;
    if (slots <= 0) return 0;
    const now = this.clock();
    const lockedUntil = new Date(now.getTime() + MAX_TIMEOUT_MS + LOCK_GRACE_MS);
    const ids = this.repo.claimDue(now.toISOString(), this.owner, lockedUntil.toISOString(), slots);
    for (const id of ids) {
      const run = this.execute(id)
        .catch((err) => log.error('task execution crashed', { scheduleId: id, error: err.message }))
        .finally(() => this.inFlight.delete(run));
      this.inFlight.add(run);
    }
    return ids.length;
  }

  async execute(id) {
    const correlationId = `run-${randomUUID()}`;
    return log.withContext(correlationId, async () => {
      const task = this.repo.findById(id);
      const startedAt = this.clock();
      const runId = this.repo.insertRun({
        scheduleId: id,
        attempt: task.attempts,
        status: 'RUNNING',
        startedAt: startedAt.toISOString(),
        correlationId,
      });
      log.info('task started', { scheduleId: id, type: task.type, attempt: task.attempts, maxAttempts: task.maxAttempts });

      try {
        const handler = this.handlers[task.type];
        const result = await withTimeout(handler(task.payload, this.config), task.timeoutMs, task.type);
        const finishedAt = this.clock();
        const durationMs = finishedAt - startedAt;
        this.repo.finishRun(runId, { status: 'SUCCESS', finishedAt: finishedAt.toISOString(), durationMs });

        // Recurring tasks go back to PENDING for the next cron occurrence; one-time tasks end as SUCCESS.
        const next = task.cronExpr
          ? { status: 'PENDING', nextRunAt: nextCronRun(task.cronExpr, finishedAt), attempts: 0 }
          : { status: 'SUCCESS', nextRunAt: null };
        this.repo.update(id, {
          ...next,
          result,
          lastError: null,
          lockedBy: null,
          lockedUntil: null,
          updatedAt: finishedAt.toISOString(),
        });
        log.info('task succeeded', { scheduleId: id, durationMs });
      } catch (err) {
        const finishedAt = this.clock();
        const durationMs = finishedAt - startedAt;
        this.repo.finishRun(runId, {
          status: 'FAILED',
          finishedAt: finishedAt.toISOString(),
          durationMs,
          error: err.message,
        });

        const retriable = err.retriable !== false;
        const canRetry = retriable && task.attempts < task.maxAttempts;
        const patch = canRetry
          ? {
              status: 'RETRYING',
              nextRunAt: new Date(finishedAt.getTime() + backoffMs(this.config.retryBaseDelayMs, task.attempts)).toISOString(),
            }
          : { status: 'FAILED', nextRunAt: null };

        this.repo.update(id, {
          ...patch,
          lastError: err.message,
          lockedBy: null,
          lockedUntil: null,
          updatedAt: finishedAt.toISOString(),
        });
        log[canRetry ? 'warn' : 'error']('task failed', {
          scheduleId: id,
          attempt: task.attempts,
          retry: canRetry,
          error: err.message,
        });
      }
    });
  }
}

module.exports = { Scheduler };

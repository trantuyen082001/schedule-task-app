const path = require('path');

const env = process.env;
const num = (v, def) => (v === undefined || v === '' ? def : Number(v));

module.exports = {
  port: num(env.PORT, 3000),
  dbPath: env.DB_PATH || path.join(process.cwd(), 'data', 'schedules.db'),
  enableScheduler: env.ENABLE_SCHEDULER !== 'false',
  pollIntervalMs: num(env.POLL_INTERVAL_MS, 1000),
  maxConcurrency: num(env.MAX_CONCURRENCY, 4),
  defaultMaxAttempts: num(env.DEFAULT_MAX_ATTEMPTS, 3),
  defaultTimeoutMs: num(env.DEFAULT_TIMEOUT_MS, 30000),
  retryBaseDelayMs: num(env.RETRY_BASE_DELAY_MS, 2000),
  fileBaseDir: path.resolve(env.FILE_BASE_DIR || path.join(process.cwd(), 'data', 'files')),
  maxFileBytes: num(env.MAX_FILE_BYTES, 5 * 1024 * 1024),
  smtp: {
    host: env.SMTP_HOST || '',
    port: num(env.SMTP_PORT, 587),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || 'noreply@example.com',
  },
};

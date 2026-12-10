// Structured JSON logger. The correlationId is carried through async calls
// with AsyncLocalStorage, so every log line of a request/job shares one trace id.
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();

function write(level, message, meta = {}) {
  if (process.env.LOG_SILENT === '1') return;
  const line = {
    ts: new Date().toISOString(),
    level,
    message,
    correlationId: als.getStore()?.correlationId ?? null,
    ...meta,
  };
  (level === 'error' ? console.error : console.log)(JSON.stringify(line));
}

module.exports = {
  withContext: (correlationId, fn) => als.run({ correlationId }, fn),
  getCorrelationId: () => als.getStore()?.correlationId ?? null,
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
};

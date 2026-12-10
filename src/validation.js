// Validates and normalizes schedule input. Payload rules differ per task type (NFR05).
const config = require('./config');
const { validationError } = require('./errors');
const { isValidCron } = require('./utils/cron');
const { resolveSafePath } = require('./utils/paths');

const TYPES = ['FILE_READ', 'FILE_IMPORT', 'FORM_FILL', 'EMAIL'];
const STATUSES = ['PENDING', 'RUNNING', 'RETRYING', 'SUCCESS', 'FAILED', 'PAUSED', 'CANCELLED'];
const MAX_TIMEOUT_MS = 600000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isEmail = (v) => typeof v === 'string' && EMAIL_RE.test(v);
const isEmailList = (v) => Array.isArray(v) && v.length > 0 && v.every(isEmail);

function checkPath(errors, field, value) {
  if (!isStr(value)) {
    errors.push({ field, message: 'must be a non-empty string' });
    return;
  }
  try {
    resolveSafePath(value, config.fileBaseDir);
  } catch (err) {
    errors.push({ field, message: err.message });
  }
}

function validatePayload(type, p, errors) {
  if (!isObj(p)) {
    errors.push({ field: 'payload', message: 'must be an object' });
    return;
  }
  switch (type) {
    case 'FILE_READ':
      checkPath(errors, 'payload.path', p.path);
      return;
    case 'FILE_IMPORT':
      if (!Array.isArray(p.paths) || p.paths.length === 0 || p.paths.length > 100) {
        errors.push({ field: 'payload.paths', message: 'must be an array of 1..100 paths' });
        return;
      }
      p.paths.forEach((v, i) => checkPath(errors, `payload.paths[${i}]`, v));
      return;
    case 'FORM_FILL':
      if (!isObj(p.template)) errors.push({ field: 'payload.template', message: 'must be an object' });
      if (!isObj(p.data)) errors.push({ field: 'payload.data', message: 'must be an object' });
      return;
    case 'EMAIL':
      if (!isEmailList(p.to)) errors.push({ field: 'payload.to', message: 'must be a non-empty array of valid emails' });
      if (!isStr(p.subject) || p.subject.length > 200) errors.push({ field: 'payload.subject', message: 'must be 1..200 characters' });
      if (typeof p.body !== 'string') errors.push({ field: 'payload.body', message: 'must be a string' });
      for (const key of ['cc', 'bcc']) {
        if (p[key] !== undefined && !isEmailList(p[key])) {
          errors.push({ field: `payload.${key}`, message: 'must be an array of valid emails' });
        }
      }
      return;
    default:
  }
}

// Validates a create/push item. headerKey is the Idempotency-Key header (fallback when body has none).
function validateCreate(body, headerKey) {
  const errors = [];
  if (!isObj(body)) throw validationError('Request body must be a JSON object');

  if (!TYPES.includes(body.type)) errors.push({ field: 'type', message: `must be one of ${TYPES.join(', ')}` });

  const hasAt = body.scheduleAt != null;
  const hasCron = body.cronExpr != null;
  if (hasAt && hasCron) errors.push({ field: 'scheduleAt/cronExpr', message: 'use either scheduleAt or cronExpr, not both' });

  let scheduleAt = null;
  if (hasAt) {
    const d = new Date(body.scheduleAt);
    if (Number.isNaN(d.getTime())) errors.push({ field: 'scheduleAt', message: 'must be an ISO-8601 date' });
    else scheduleAt = d.toISOString();
  }

  let cronExpr = null;
  if (hasCron) {
    if (typeof body.cronExpr === 'string' && isValidCron(body.cronExpr)) cronExpr = body.cronExpr;
    else errors.push({ field: 'cronExpr', message: 'must be a valid cron expression (5 fields)' });
  }

  const maxAttempts = body.maxAttempts ?? config.defaultMaxAttempts;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
    errors.push({ field: 'maxAttempts', message: 'must be an integer 1..10' });
  }

  const timeoutMs = body.timeoutMs ?? config.defaultTimeoutMs;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > MAX_TIMEOUT_MS) {
    errors.push({ field: 'timeoutMs', message: `must be an integer 100..${MAX_TIMEOUT_MS}` });
  }

  const idempotencyKey = body.idempotencyKey ?? headerKey ?? null;
  if (idempotencyKey !== null && (!isStr(idempotencyKey) || idempotencyKey.length > 128)) {
    errors.push({ field: 'idempotencyKey', message: 'must be a non-empty string up to 128 characters' });
  }

  if (TYPES.includes(body.type)) validatePayload(body.type, body.payload, errors);

  if (errors.length) throw validationError('Invalid schedule request', errors);

  return {
    type: body.type,
    payload: body.payload,
    scheduleAt,
    cronExpr,
    maxAttempts,
    timeoutMs,
    idempotencyKey,
  };
}

module.exports = { validateCreate, TYPES, STATUSES };

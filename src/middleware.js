const { randomUUID } = require('crypto');
const { AppError } = require('./errors');
const log = require('./logger');

// Assigns (or reuses the client's) x-correlation-id and binds it to the request context.
function correlationId(req, res, next) {
  const id = req.get('x-correlation-id') || randomUUID();
  req.correlationId = id;
  res.setHeader('x-correlation-id', id);
  log.withContext(id, () => next());
}

function notFound(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.path} not found`,
      correlationId: req.correlationId,
    },
  });
}

// Single place that converts any error into the standard error body.
function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Internal server error';
  let details;

  if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Request body must be valid JSON';
  } else if (err instanceof AppError) {
    status = err.status;
    code = err.code;
    message = err.message;
    details = err.details;
  }

  if (status === 500) log.error('unhandled error', { error: err.message, stack: err.stack });
  else log.warn('request rejected', { status, code, error: err.message });

  res.status(status).json({ error: { code, message, details, correlationId: req.correlationId } });
}

module.exports = { correlationId, notFound, errorHandler };

// AppError: error returned to the API client (mapped to HTTP status + code).
// TaskError: error raised while executing a task. retriable=false skips retries.
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

class TaskError extends Error {
  constructor(message, { retriable = true } = {}) {
    super(message);
    this.name = 'TaskError';
    this.retriable = retriable;
  }
}

const validationError = (message, details) => new AppError(400, 'VALIDATION_ERROR', message, details);
const notFoundError = (what) => new AppError(404, 'NOT_FOUND', `${what} not found`);
const conflictError = (message) => new AppError(409, 'CONFLICT', message);

module.exports = { AppError, TaskError, validationError, notFoundError, conflictError };

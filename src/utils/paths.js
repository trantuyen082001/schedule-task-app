const path = require('path');
const { TaskError } = require('../errors');

// Resolves a client-supplied relative path inside baseDir and rejects traversal
// (../, absolute paths). This prevents reading arbitrary files on the host.
function resolveSafePath(relPath, baseDir) {
  if (typeof relPath !== 'string' || relPath.trim() === '') {
    throw new TaskError('path is required', { retriable: false });
  }
  if (path.isAbsolute(relPath)) {
    throw new TaskError('absolute paths are not allowed', { retriable: false });
  }
  const full = path.resolve(baseDir, relPath);
  const rel = path.relative(baseDir, full);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new TaskError('path escapes the base directory', { retriable: false });
  }
  return full;
}

module.exports = { resolveSafePath };

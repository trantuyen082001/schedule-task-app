// Task handlers: one function per task type. Each receives (payload, config)
// and returns a JSON-serializable result that is stored with the schedule.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { TaskError } = require('../errors');
const { resolveSafePath } = require('../utils/paths');
const { renderTemplate } = require('../utils/template');
const mailer = require('../services/mailer');

async function readFileSafe(relPath, cfg) {
  const full = resolveSafePath(relPath, cfg.fileBaseDir);
  let stat;
  try {
    stat = await fs.stat(full);
  } catch {
    throw new TaskError(`file not found: ${relPath}`, { retriable: false });
  }
  if (!stat.isFile()) throw new TaskError(`not a regular file: ${relPath}`, { retriable: false });
  if (stat.size > cfg.maxFileBytes) throw new TaskError(`file too large: ${relPath}`, { retriable: false });
  const buf = await fs.readFile(full);
  return { full, stat, buf, text: buf.toString('utf8') };
}

function parseRecords(text, ext) {
  if (ext === '.json') {
    const data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error('JSON must be an array of records');
    return { columns: Object.keys(data[0] || {}), records: data.length };
  }
  if (ext === '.csv') {
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    if (lines.length === 0) return { columns: [], records: 0 };
    return { columns: lines[0].split(',').map((c) => c.trim()), records: lines.length - 1 };
  }
  throw new Error(`unsupported file type: ${ext || '(none)'}`);
}

const handlers = {
  async FILE_READ(payload, cfg) {
    const { stat, buf, text } = await readFileSafe(payload.path, cfg);
    return {
      path: payload.path,
      sizeBytes: stat.size,
      lines: text.split(/\r?\n/).length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      modifiedAt: stat.mtime.toISOString(),
      preview: text.slice(0, 500),
    };
  },

  // Per-file failures do not fail the whole task; the result reports succeeded/failed counts.
  async FILE_IMPORT(payload, cfg) {
    const files = [];
    for (const p of payload.paths) {
      try {
        const { full, text } = await readFileSafe(p, cfg);
        const { columns, records } = parseRecords(text, path.extname(full).toLowerCase());
        files.push({ path: p, status: 'SUCCESS', records, columns });
      } catch (err) {
        files.push({ path: p, status: 'FAILED', error: err.message });
      }
    }
    const succeeded = files.filter((f) => f.status === 'SUCCESS').length;
    return { total: files.length, succeeded, failed: files.length - succeeded, files };
  },

  async FORM_FILL(payload) {
    const { output, missing } = renderTemplate(payload.template, payload.data);
    if (missing.length) {
      throw new TaskError(`missing data for placeholders: ${missing.join(', ')}`, { retriable: false });
    }
    return { output };
  },

  async EMAIL(payload) {
    const info = await mailer.send({
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject,
      text: payload.body,
    });
    return { messageId: info.messageId, accepted: info.accepted ?? payload.to, mode: mailer.mode() };
  },
};

module.exports = handlers;

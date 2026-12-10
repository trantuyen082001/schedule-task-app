// Integration / smoke test: runs the real HTTP server, DB (in-memory) and scheduler.
const fs = require('fs');
const os = require('os');
const path = require('path');

// Must be set before config is loaded.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-test-'));
process.env.FILE_BASE_DIR = tmp;
process.env.SMTP_HOST = '';
fs.writeFileSync(path.join(tmp, 'hello.txt'), 'hello world'); // 11 bytes
fs.writeFileSync(path.join(tmp, 'users.csv'), 'id,name\n1,An\n2,Binh\n');

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildContainer } = require('../../src/app');
const mailer = require('../../src/services/mailer');

let c;
let server;
let base;

const api = async (method, url, body, headers = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, headers: res.headers, body: await res.json() };
};
const runDue = async () => {
  await c.scheduler.tick();
  await c.scheduler.drain();
};
const getTask = async (id) => (await api('GET', `/api/schedules/${id}`)).body.data;

test.before(async () => {
  c = buildContainer({ dbPath: ':memory:', pollIntervalMs: 60000, maxConcurrency: 10, retryBaseDelayMs: 1000 });
  c.scheduler.start();
  await new Promise((resolve) => {
    server = c.app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await c.scheduler.stop();
  await new Promise((resolve) => server.close(resolve));
  c.db.close();
});

test('health and readiness endpoints', async () => {
  assert.equal((await api('GET', '/health')).status, 200);
  const ready = await api('GET', '/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.body.checks.scheduler, 'up');
});

test('POST /api/schedules creates a task (201) with correlation id', async () => {
  const res = await api('POST', '/api/schedules', {
    type: 'FORM_FILL',
    payload: { template: { greeting: 'Hello {{name}}' }, data: { name: 'An' } },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.status, 'PENDING');
  assert.ok(res.headers.get('x-correlation-id'));
});

test('push with the same Idempotency-Key never creates a duplicate', async () => {
  const body = { type: 'FILE_READ', payload: { path: 'hello.txt' } };
  const headers = { 'Idempotency-Key': 'order-42' };
  const first = await api('POST', '/api/schedules/push', body, headers);
  assert.equal(first.status, 202);
  assert.equal(first.body.summary.queued, 1);

  const second = await api('POST', '/api/schedules/push', body, headers);
  assert.equal(second.body.summary.duplicates, 1);
  assert.equal(second.body.results[0].task.id, first.body.results[0].task.id);

  const list = await api('GET', '/api/schedules?type=FILE_READ');
  assert.equal(list.body.meta.total, 1);
});

test('invalid request returns the standard error body and keeps the client correlation id', async () => {
  const res = await api(
    'POST',
    '/api/schedules',
    { type: 'EMAIL', payload: { to: ['not-an-email'] } },
    { 'x-correlation-id': 'trace-123' }
  );
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  assert.equal(res.body.error.correlationId, 'trace-123');
  assert.ok(res.body.error.details.length >= 2);
});

test('scheduler executes due tasks of every type and records run history', async () => {
  const form = await api('POST', '/api/schedules', {
    type: 'FORM_FILL',
    payload: { template: { greeting: 'Hello {{name}}', items: [{ qty: '{{qty}}' }] }, data: { name: 'An', qty: 3 } },
  });
  const read = await api('POST', '/api/schedules', { type: 'FILE_READ', payload: { path: 'hello.txt' } });
  const email = await api('POST', '/api/schedules', {
    type: 'EMAIL',
    payload: { to: ['boss@example.com'], subject: 'Daily report', body: 'Done' },
  });

  await runDue();

  const f = await getTask(form.body.data.id);
  assert.equal(f.status, 'SUCCESS');
  assert.equal(f.result.output.greeting, 'Hello An');
  assert.equal(f.result.output.items[0].qty, 3);

  const r = await getTask(read.body.data.id);
  assert.equal(r.status, 'SUCCESS');
  assert.equal(r.result.sizeBytes, 11);
  assert.equal(r.result.sha256.length, 64);

  const e = await getTask(email.body.data.id);
  assert.equal(e.status, 'SUCCESS');
  assert.equal(e.result.mode, 'dry-run');

  const runs = await api('GET', `/api/schedules/${form.body.data.id}/runs`);
  assert.equal(runs.body.data.length, 1);
  assert.equal(runs.body.data[0].status, 'SUCCESS');
  assert.ok(runs.body.data[0].durationMs >= 0);
  assert.ok(runs.body.data[0].correlationId.startsWith('run-'));
});

test('FILE_IMPORT reports per-file success and failure counts', async () => {
  const res = await api('POST', '/api/schedules', {
    type: 'FILE_IMPORT',
    payload: { paths: ['users.csv', 'missing.csv'] },
  });
  await runDue();
  const t = await getTask(res.body.data.id);
  assert.equal(t.status, 'SUCCESS');
  assert.equal(t.result.succeeded, 1);
  assert.equal(t.result.failed, 1);
  assert.equal(t.result.files[0].records, 2);
  assert.deepEqual(t.result.files[0].columns, ['id', 'name']);
});

test('non-retriable failure goes straight to FAILED without retrying', async () => {
  const res = await api('POST', '/api/schedules', {
    type: 'FILE_READ',
    payload: { path: 'nope.txt' },
    maxAttempts: 3,
  });
  await runDue();
  const t = await getTask(res.body.data.id);
  assert.equal(t.status, 'FAILED');
  assert.equal(t.attempts, 1);
  assert.match(t.lastError, /file not found/);
});

test('transient failure becomes RETRYING with backoff, then FAILED after max attempts', async () => {
  mailer.setTransport({ sendMail: async () => { throw new Error('SMTP unavailable'); } });
  try {
    const res = await api('POST', '/api/schedules', {
      type: 'EMAIL',
      maxAttempts: 2,
      payload: { to: ['a@example.com'], subject: 'S', body: 'B' },
    });
    const id = res.body.data.id;

    await runDue();
    let t = await getTask(id);
    assert.equal(t.status, 'RETRYING');
    assert.equal(t.attempts, 1);
    assert.ok(new Date(t.nextRunAt) > new Date(), 'retry must be scheduled in the future');

    c.repo.update(id, { nextRunAt: new Date(0).toISOString() }); // make it due now
    await runDue();
    t = await getTask(id);
    assert.equal(t.status, 'FAILED');
    assert.equal(t.attempts, 2);

    const runs = (await api('GET', `/api/schedules/${id}/runs`)).body.data;
    assert.equal(runs.length, 2);
    assert.ok(runs.every((r) => r.status === 'FAILED'));
  } finally {
    mailer.setTransport(null);
  }
});

test('cancel, pause and resume follow the allowed transitions', async () => {
  const future = new Date(Date.now() + 3600e3).toISOString();
  const created = await api('POST', '/api/schedules', { type: 'FILE_READ', scheduleAt: future, payload: { path: 'hello.txt' } });
  const id = created.body.data.id;

  assert.equal((await api('PATCH', `/api/schedules/${id}/pause`)).body.data.status, 'PAUSED');
  assert.equal((await api('PATCH', `/api/schedules/${id}/resume`)).body.data.status, 'PENDING');
  assert.equal((await api('PATCH', `/api/schedules/${id}/cancel`)).body.data.status, 'CANCELLED');

  const again = await api('PATCH', `/api/schedules/${id}/cancel`);
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'CONFLICT');
});

test('recurring (cron) task gets a future next run and stays PENDING after each run', async () => {
  const res = await api('POST', '/api/schedules', {
    type: 'FILE_READ',
    cronExpr: '*/5 * * * *',
    payload: { path: 'hello.txt' },
  });
  assert.equal(res.status, 201);
  const id = res.body.data.id;
  assert.ok(new Date(res.body.data.nextRunAt) > new Date());

  c.repo.update(id, { nextRunAt: new Date(0).toISOString() });
  await runDue();
  const t = await getTask(id);
  assert.equal(t.status, 'PENDING');
  assert.ok(new Date(t.nextRunAt) > new Date());
  assert.equal(t.result.sizeBytes, 11);
});

test('unknown id returns 404 and list endpoint supports status filter', async () => {
  const nf = await api('GET', '/api/schedules/does-not-exist');
  assert.equal(nf.status, 404);
  assert.equal(nf.body.error.code, 'NOT_FOUND');

  const list = await api('GET', '/api/schedules?status=SUCCESS&limit=50');
  assert.equal(list.status, 200);
  assert.ok(list.body.data.length > 0);
  assert.ok(list.body.data.every((t) => t.status === 'SUCCESS'));
});

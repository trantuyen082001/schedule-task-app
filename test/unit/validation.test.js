const test = require('node:test');
const assert = require('node:assert/strict');
const { validateCreate } = require('../../src/validation');

test('accepts a one-time EMAIL task and normalizes scheduleAt to UTC ISO', () => {
  const out = validateCreate({
    type: 'EMAIL',
    scheduleAt: '2030-01-01T09:00:00+07:00',
    payload: { to: ['boss@example.com'], subject: 'Report', body: 'Done' },
  });
  assert.equal(out.type, 'EMAIL');
  assert.equal(out.scheduleAt, '2030-01-01T02:00:00.000Z');
  assert.equal(out.cronExpr, null);
});

test('rejects scheduleAt and cronExpr used together', () => {
  assert.throws(
    () => validateCreate({
      type: 'FORM_FILL',
      scheduleAt: '2030-01-01T00:00:00Z',
      cronExpr: '*/5 * * * *',
      payload: { template: {}, data: {} },
    }),
    (e) => e.code === 'VALIDATION_ERROR' && e.details.some((d) => d.field === 'scheduleAt/cronExpr')
  );
});

test('rejects an invalid cron expression', () => {
  assert.throws(
    () => validateCreate({ type: 'FORM_FILL', cronExpr: 'not a cron', payload: { template: {}, data: {} } }),
    (e) => e.code === 'VALIDATION_ERROR' && e.details[0].field === 'cronExpr'
  );
});

test('rejects path traversal and absolute paths in FILE_READ', () => {
  for (const bad of ['../secret.txt', '/etc/passwd']) {
    assert.throws(
      () => validateCreate({ type: 'FILE_READ', payload: { path: bad } }),
      (e) => e.code === 'VALIDATION_ERROR' && e.details[0].field === 'payload.path',
      `expected rejection for ${bad}`
    );
  }
});

test('rejects EMAIL with invalid recipients', () => {
  assert.throws(
    () => validateCreate({ type: 'EMAIL', payload: { to: ['not-an-email'], subject: 'Hi', body: 'x' } }),
    (e) => e.details.some((d) => d.field === 'payload.to')
  );
});

test('uses the Idempotency-Key header when the body has no idempotencyKey', () => {
  const out = validateCreate({ type: 'FILE_READ', payload: { path: 'a.txt' } }, 'hdr-1');
  assert.equal(out.idempotencyKey, 'hdr-1');
});

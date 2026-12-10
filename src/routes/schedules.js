// HTTP layer for /api/schedules: parses request, calls service, shapes response.
const express = require('express');

module.exports = function scheduleRoutes(service) {
  const router = express.Router();

  router.post('/', (req, res) => {
    const { task, created } = service.create(req.body, {
      source: 'api',
      headerKey: req.get('Idempotency-Key'),
    });
    res.status(created ? 201 : 200).json({ data: task, duplicate: !created });
  });

  router.post('/push', (req, res) => {
    const out = service.push(req.body, { headerKey: req.get('Idempotency-Key') });
    const allRejected = out.summary.rejected === out.summary.total;
    res.status(allRejected ? 400 : 202).json(out);
  });

  router.get('/', (req, res) => {
    const { items, total, limit, offset } = service.list(req.query);
    res.json({ data: items, meta: { total, limit, offset } });
  });

  router.get('/:id', (req, res) => {
    res.json({ data: service.get(req.params.id) });
  });

  router.get('/:id/runs', (req, res) => {
    res.json({ data: service.runs(req.params.id) });
  });

  router.patch('/:id/cancel', (req, res) => res.json({ data: service.cancel(req.params.id) }));
  router.patch('/:id/pause', (req, res) => res.json({ data: service.pause(req.params.id) }));
  router.patch('/:id/resume', (req, res) => res.json({ data: service.resume(req.params.id) }));

  return router;
};

const express = require('express');

module.exports = function healthRoutes({ repo, scheduler }) {
  const router = express.Router();

  // Liveness: the process is up.
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', uptimeSec: Math.round(process.uptime()) });
  });

  // Readiness: the database answers and the scheduler loop is running.
  router.get('/ready', (_req, res) => {
    let database = 'up';
    try {
      repo.ping();
    } catch {
      database = 'down';
    }
    const schedulerStatus = scheduler.isRunning() ? 'up' : 'down';
    const ready = database === 'up' && schedulerStatus === 'up';
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      checks: { database, scheduler: schedulerStatus },
    });
  });

  return router;
};

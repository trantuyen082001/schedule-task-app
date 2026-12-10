// Composition root: wires db -> repository -> service -> scheduler -> express app.
const express = require('express');
const defaultConfig = require('./config');
const { openDb } = require('./db');
const { ScheduleRepository } = require('./repositories/scheduleRepository');
const { ScheduleService } = require('./services/scheduleService');
const { Scheduler } = require('./services/scheduler');
const handlers = require('./handlers');
const { correlationId, notFound, errorHandler } = require('./middleware');
const scheduleRoutes = require('./routes/schedules');
const healthRoutes = require('./routes/health');

function buildContainer(overrides = {}) {
  const config = { ...defaultConfig, ...overrides };
  const db = openDb(config.dbPath);
  const repo = new ScheduleRepository(db);
  const service = new ScheduleService({ repo });
  const scheduler = new Scheduler({ repo, handlers, config });

  const app = express();
  app.disable('x-powered-by');
  app.use(correlationId);
  app.use(express.json({ limit: '1mb' }));
  app.use(healthRoutes({ repo, scheduler }));
  app.use('/api/schedules', scheduleRoutes(service));
  app.use(notFound);
  app.use(errorHandler);

  return { config, db, repo, service, scheduler, app };
}

module.exports = { buildContainer };

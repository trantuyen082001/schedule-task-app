const fs = require('fs');
const { buildContainer } = require('./app');
const log = require('./logger');

const c = buildContainer();
fs.mkdirSync(c.config.fileBaseDir, { recursive: true });

const server = c.app.listen(c.config.port, () => {
  log.info('server listening', { port: c.config.port });
});
if (c.config.enableScheduler) c.scheduler.start();

async function shutdown(signal) {
  log.info('shutting down', { signal });
  server.close();
  await c.scheduler.stop(); // wait for in-flight tasks to finish
  c.db.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

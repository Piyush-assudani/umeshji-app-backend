const http = require('http');
const mongoose = require('mongoose');
const cfg = require('./config');
const { connectDb } = require('./config/db');
const { ensureRbacAndAdmins } = require('./services/rbac');
const { trackError } = require('./services/errorTracker');
const app = require('./app');
const attachSocket = require('./socket');

process.on('unhandledRejection', (err) => trackError(err));
process.on('uncaughtException', (err) => {
  trackError(err);
  console.error('[fatal]', err);
});

(async () => {
  await connectDb();
  await ensureRbacAndAdmins();
  // Local/dev convenience: SEED_DEMO=1 adds the demo content on boot
  if (process.env.SEED_DEMO === '1') await require('../scripts/demo-content').add();
  const server = http.createServer(app);
  app.set('io', attachSocket(server));
  server.keepAliveTimeout = 65000;
  server.listen(cfg.port, () => {
    console.log(`[api] Umesh Soni pid ${process.pid} listening on :${cfg.port}`);
    if (process.send) process.send('ready');
  });

  const stop = () => server.close(async () => { await mongoose.disconnect(); process.exit(0); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
})().catch((e) => { console.error(e); process.exit(1); });

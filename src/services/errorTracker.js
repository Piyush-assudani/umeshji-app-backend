const ErrorLog = require('../models/ErrorLog');

async function trackError(err, req = null) {
  const status = err.status || 500;
  const entry = {
    reqId: req?.reqId || 'sys',
    method: req?.method || 'SYS',
    path: req?.originalUrl || 'internal',
    status,
    message: String(err?.message || err).slice(0, 500),
    stack: status >= 500 ? String(err?.stack || '').slice(0, 2000) : undefined,
    userId: req?.user?.id,
    ip: req?.ip,
  };
  if (status >= 500) console.error(`[ERR ${entry.reqId}] ${entry.method} ${entry.path}:`, entry.message);
  try {
    if (status >= 500) await ErrorLog.create(entry);
  } catch (_) {}
}

module.exports = { trackError };

require('express-async-errors');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const mongoSanitize = require('express-mongo-sanitize');
const cfg = require('./config');
const { globalLimiter, checkBlocked } = require('./middleware/security');
const { trackError } = require('./services/errorTracker');

const app = express();
app.set('trust proxy', 1);
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
// Permissive CORS so mobile, web, and Cloudflare tunnel clients work without CORS friction
app.use(cors({ origin: true, credentials: true }));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(mongoSanitize());
app.use((req, _res, next) => { req.reqId = crypto.randomBytes(6).toString('hex'); next(); });
app.use(checkBlocked);
app.use(globalLimiter);

app.get('/health', (_req, res) => res.json({ ok: true, app: 'Umesh Soni', pid: process.pid, uptime: process.uptime() }));
app.use('/uploads', express.static(path.join(__dirname, '../uploads'), {
  maxAge: '30d',
  immutable: true,
  // Generic chat files are always downloaded, never rendered in the browser
  setHeaders: (res, p) => { if (p.includes(`${path.sep}f${path.sep}`)) res.setHeader('Content-Disposition', 'attachment'); },
}));
app.use('/api/auth', require('./routes/auth'));
app.use('/api', require('./routes/feed'));
app.use('/api', require('./routes/me'));
app.use('/api', require('./routes/moderation'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/admin', require('./routes/admin'));

const pub = path.join(__dirname, '../public');
app.use('/static', express.static(pub));
app.get('/privacy', (_q, r) => r.sendFile(path.join(pub, 'privacy.html')));
app.get('/terms', (_q, r) => r.sendFile(path.join(pub, 'terms.html')));
app.get('/delete-account', (_q, r) => r.sendFile(path.join(pub, 'delete-account.html')));
app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, _next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is too large (max 100 MB)' });
  trackError(err, req);
  if (!cfg.isProd) console.error(err);
  res.status(err.status || 500).json({ error: cfg.isProd && !err.status ? 'Server error' : err.message });
});

module.exports = app;

const rateLimit = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const { redis } = require('../config/redis');
const cache = require('../services/cache');
const BlockedIp = require('../models/BlockedIp');
const BlockedDevice = require('../models/BlockedDevice');
const IdempotencyKey = require('../models/IdempotencyKey');

const abuseHits = new Map();

async function recordAbuse(ip) {
  if (!ip) return;
  const now = Date.now();
  const entry = abuseHits.get(ip) || { count: 0, resetAt: now + 5 * 60_000 };
  if (now > entry.resetAt) { entry.count = 0; entry.resetAt = now + 5 * 60_000; }
  entry.count += 1;
  abuseHits.set(ip, entry);
  // Auto-block IP for 15 minutes after repeated rate-limit violations
  if (entry.count >= 5) {
    abuseHits.delete(ip);
    try {
      await BlockedIp.updateOne(
        { ip },
        { $set: { reason: 'Auto-blocked: repeated rate-limit abuse', expiresAt: new Date(Date.now() + 15 * 60_000) } },
        { upsert: true }
      );
      await cache.set(`blk:ip:${ip}`, true, 60);
    } catch (_) {}
  }
}

const make = (windowMs, limit, prefix) => rateLimit({
  windowMs, limit, standardHeaders: true, legacyHeaders: false,
  handler: async (req, res) => {
    await recordAbuse(req.ip);
    res.status(429).json({ error: 'Too many requests, please slow down' });
  },
  ...(redis ? { store: new RedisStore({ sendCommand: (...a) => redis.call(...a), prefix: `rl:${prefix}:` }) } : {}),
});

async function checkBlocked(req, res, next) {
  const ip = req.ip;
  if (ip) {
    const cKey = `blk:ip:${ip}`;
    let blk = await cache.get(cKey);
    if (blk === null) {
      const doc = await BlockedIp.findOne({ ip }).select('_id expiresAt').lean();
      blk = !!(doc && (!doc.expiresAt || doc.expiresAt > new Date()));
      await cache.set(cKey, blk, 30);
    }
    if (blk) return res.status(403).json({ error: 'Access denied from this IP' });
  }

  const deviceId = String(req.headers['x-device-id'] || '').trim();
  if (deviceId) {
    const dKey = `blk:dev:${deviceId}`;
    let dBlk = await cache.get(dKey);
    if (dBlk === null) {
      const doc = await BlockedDevice.findOne({ deviceId }).select('_id').lean();
      dBlk = !!doc;
      await cache.set(dKey, dBlk, 30);
    }
    if (dBlk) return res.status(403).json({ error: 'This device has been blocked by the administrator' });
  }
  next();
}

function idempotency(req, res, next) {
  const rawKey = String(req.headers['idempotency-key'] || '').trim();
  if (!rawKey || !['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  if (rawKey.length > 100) return res.status(400).json({ error: 'Invalid Idempotency-Key' });

  const scopedKey = `${req.user?.id || req.ip}:${req.path}:${rawKey}`;
  IdempotencyKey.findOne({ key: scopedKey }).lean().then((hit) => {
    if (hit) return res.status(hit.status).json(hit.body);
    const origJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode < 500) {
        IdempotencyKey.updateOne(
          { key: scopedKey },
          { $setOnInsert: { key: scopedKey, userId: req.user?.id || 'anon', status: res.statusCode, body } },
          { upsert: true }
        ).catch(() => {});
      }
      return origJson(body);
    };
    next();
  }).catch(() => next());
}

module.exports = {
  globalLimiter: make(60_000, 600, 'g'),
  authLimiter: make(15 * 60_000, 30, 'auth'),
  uploadLimiter: make(60_000, 30, 'up'),
  interactionLimiter: make(60_000, 120, 'act'),
  checkBlocked,
  idempotency,
};

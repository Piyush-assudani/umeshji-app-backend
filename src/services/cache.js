// Redis cache with in-memory fallback so the app also runs without Redis.
const { redis } = require('../config/redis');
const mem = new Map();

async function get(key) {
  try {
    if (redis) { const v = await redis.get(key); return v ? JSON.parse(v) : null; }
  } catch (_) {}
  const e = mem.get(key);
  if (e && e.exp > Date.now()) return e.v;
  mem.delete(key);
  return null;
}
async function set(key, value, ttlSec = 15) {
  try {
    if (redis) return void (await redis.set(key, JSON.stringify(value), 'EX', ttlSec));
  } catch (_) {}
  mem.set(key, { v: value, exp: Date.now() + ttlSec * 1000 });
}
async function delPrefix(prefix) {
  try {
    if (redis) {
      const keys = await redis.keys(prefix + '*');
      if (keys.length) await redis.del(keys);
      return;
    }
  } catch (_) {}
  for (const k of mem.keys()) if (k.startsWith(prefix)) mem.delete(k);
}
module.exports = { get, set, delPrefix };

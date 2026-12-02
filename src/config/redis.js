const Redis = require('ioredis');
const cfg = require('./index');

let client = null;
if (cfg.redisUrl) {
  client = new Redis(cfg.redisUrl, { maxRetriesPerRequest: 2 });
  client.on('error', (e) => console.error('[redis]', e.message));
}
module.exports = { redis: client, createRedis: () => (cfg.redisUrl ? new Redis(cfg.redisUrl) : null) };

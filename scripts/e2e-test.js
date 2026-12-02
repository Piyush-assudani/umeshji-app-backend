// Integration test: node scripts/e2e-test.js  (run server first: MONGO_URI= ADMIN_EMAIL=a@t.test PORT=4200 node src/server.js)
const { io } = require('socket.io-client');
const B = process.env.BASE || 'http://localhost:4200';
const assert = (c, m) => { if (!c) { console.error('FAIL', m); process.exit(1); } console.log('ok  ', m); };
const call = async (p, o = {}, t) => {
  const r = await fetch(B + '/api' + p, { ...o, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: o.body && JSON.stringify(o.body) });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
const sock = (t) => new Promise((res, rej) => { const s = io(B, { transports: ['websocket'], auth: { token: t } }); s.on('connect', () => res(s)); s.on('connect_error', rej); });
const emit = (s, e, d) => new Promise((r) => s.emit(e, d, r));

(async () => {
  const a = (await call('/auth/register', { method: 'POST', body: { name: 'Admin', email: 'a@t.test', password: 'password123', consent: 'true' } })).j;
  const u = (await call('/auth/register', { method: 'POST', body: { name: 'User', email: 'u@t.test', password: 'password123', consent: 'true' } })).j;
  assert(a.user.role === 'admin' && u.user.role === 'user', 'roles assigned');
  assert((await call('/auth/register', { method: 'POST', body: { name: 'X', email: 'x@t.test', password: 'password123' } })).s === 400, 'registration without consent rejected');
  assert((await call('/auth/login', { method: 'POST', body: { email: 'u@t.test', password: 'wrongpass1' } })).s === 401, 'bad password rejected');
  await call('/me/public-key', { method: 'PUT', body: { publicKey: 'AAA=' } }, a.accessToken);
  await call('/me/public-key', { method: 'PUT', body: { publicKey: 'BBB=' } }, u.accessToken);

  const us = await sock(u.accessToken), as = await sock(a.accessToken);
  assert((await emit(us, 'dm:send', { ciphertext: 'c', nonce: 'n' })).error === 'locked', 'locked user cannot DM over socket');
  assert((await emit(us, 'group:send', { ciphertext: 'c', nonce: 'n' })).error === 'locked', 'locked user cannot post to group');
  assert((await call('/chat/group', {}, u.accessToken)).s === 403, 'locked user cannot read group history');

  const gotAccess = new Promise((r) => as.once('access:requested', r));
  await call('/me/request-access', { method: 'POST' }, u.accessToken);
  assert(!!(await gotAccess), 'admin notified live of access request');

  const gotPerm = new Promise((r) => us.once('permissions:update', r));
  await call(`/admin/users/${u.user._id}`, { method: 'PATCH', body: { permissions: { chat: true, group: true }, wrappedGroupKey: 'w.k' } }, a.accessToken);
  assert((await gotPerm).permissions.chat === true, 'user unlocked live via socket');

  const gotDm = new Promise((r) => as.once('dm:new', r));
  const ack = await emit(us, 'dm:send', { ciphertext: 'SECRETCIPHER', nonce: 'N1' });
  assert(ack.ok, 'approved user DM accepted');
  assert((await gotDm).ciphertext === 'SECRETCIPHER', 'admin received ciphertext in real time');
  const hist = (await call(`/chat/direct?with=${u.user._id}`, {}, a.accessToken)).j;
  assert(hist.length === 1 && hist[0].ciphertext === 'SECRETCIPHER' && !('text' in hist[0]), 'server stores ciphertext only');

  const gotG = new Promise((r) => us.once('group:new', r));
  await emit(as, 'group:send', { ciphertext: 'GCIPHER', nonce: 'N2' });
  assert((await gotG).ciphertext === 'GCIPHER', 'group broadcast reaches member');
  assert((await call('/chat/keys', {}, u.accessToken)).j.wrappedGroupKey === 'w.k', 'wrapped group key delivered');

  const kicked = new Promise((r) => us.once('disconnect', r));
  await call(`/admin/users/${u.user._id}`, { method: 'PATCH', body: { status: 'banned' } }, a.accessToken);
  await kicked; assert(true, 'banned user kicked from live socket');
  assert((await call('/me', {}, u.accessToken)).s === 403, 'banned user API access denied');
  assert((await call('/auth/login', { method: 'POST', body: { email: 'u@t.test', password: 'password123' } })).s === 403, 'banned user cannot log in');

  const c = (await call('/auth/register', { method: 'POST', body: { name: 'C', email: 'c@t.test', password: 'password123', consent: 'true' } })).j;
  assert((await call('/me', { method: 'DELETE' }, c.accessToken)).j.erased, 'right-to-erasure works');
  assert((await call('/me', {}, c.accessToken)).s === 401, 'erased account cannot be used');
  console.log('\nALL PASSED'); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

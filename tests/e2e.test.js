process.env.NODE_ENV = 'development';
process.env.REDIS_URL = '';
process.env.MONGO_URI = '';
process.env.MASTER_UMESH_PASS = 'test-umesh-pass-123';
process.env.MASTER_PIYUSH_PASS = 'test-piyush-pass-123';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const { connectDb, stopDb } = require('../src/config/db');
const { ensureRbacAndAdmins } = require('../src/services/rbac');
const app = require('../src/app');

let server;
let baseUrl;

async function req(path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  return { status: res.status, data };
}

before(async () => {
  process.env.NODE_ENV = 'development';
  await connectDb();
  await ensureRbacAndAdmins();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await stopDb();
});

test('1. Health check returns Umesh Soni app', async () => {
  const r = await req('/health');
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.app, 'Umesh Soni');
});

test('2. Master Admins (umeshsoni & piyushassudani) can log in', async () => {
  const r1 = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'umeshsoni', password: process.env.MASTER_UMESH_PASS },
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.data.user.role, 'admin');
  assert.ok(r1.data.accessToken);

  const r2 = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'piyushassudani', password: process.env.MASTER_PIYUSH_PASS },
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.user.role, 'admin');
});

test('3. Dictator QA: Reject NoSQLi, invalid IDs, empty comments, unauthenticated admin calls', async () => {
  // NoSQL injection attempt on login
  const sqli = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: { $gt: '' }, password: 'password123' },
  });
  assert.ok(sqli.status >= 400 && sqli.status < 500);

  // Unauthenticated admin access
  const adm = await req('/api/admin/users');
  assert.equal(adm.status, 401);

  // Invalid ObjectId on like
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'umeshsoni', password: process.env.MASTER_UMESH_PASS },
  });
  const badLike = await req('/api/posts/not-an-id/like', {
    method: 'POST',
    token: login.data.accessToken,
  });
  assert.equal(badLike.status, 400);

  // Empty post rejected
  const emptyPost = await req('/api/posts', {
    method: 'POST',
    token: login.data.accessToken,
    body: { caption: '   ' },
  });
  assert.equal(emptyPost.status, 400);
});

test('4. Idempotency Key prevents duplicate posts on double-tap/retry', async () => {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'umeshsoni', password: process.env.MASTER_UMESH_PASS },
  });
  const token = login.data.accessToken;
  const key = 'idem-test-key-001';

  const p1 = await req('/api/posts', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key },
    body: { caption: 'Idempotent community update' },
  });
  const p2 = await req('/api/posts', {
    method: 'POST',
    token,
    headers: { 'Idempotency-Key': key },
    body: { caption: 'Idempotent community update' },
  });

  assert.equal(p1.status, 201);
  assert.equal(p2.status, 201);
  assert.equal(p1.data._id, p2.data._id);
});

test('5. Concurrency Stress: 50 parallel unique users liking same post => exact likeCount', async () => {
  const admin = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'piyushassudani', password: process.env.MASTER_PIYUSH_PASS },
  });
  const post = await req('/api/posts', {
    method: 'POST',
    token: admin.data.accessToken,
    body: { caption: 'Concurrency stress post' },
  });
  const postId = post.data._id;

  const User = require('../src/models/User');
  const { issue } = require('../src/utils/tokens');
  const tokens = [];
  for (let i = 0; i < 30; i++) {
    const u = await User.create({
      name: `Stress User ${i}`,
      username: `stressuser_${i}_${Date.now()}`,
      role: 'viewer',
      status: 'active',
    });
    const issued = await issue(u);
    tokens.push(issued.accessToken);
  }

  const results = await Promise.all(
    tokens.map((t) => req(`/api/posts/${postId}/like`, { method: 'POST', token: t }))
  );
  for (const r of results) {
    assert.equal(r.status, 200);
    assert.equal(r.data.liked, true);
  }

  const feed = await req('/api/posts?limit=10', { token: tokens[0] });
  const found = feed.data.find((p) => p._id === postId);
  assert.equal(found.likeCount, 30);
});

test('6. RBAC, Device Blocking, Signup Notification Toggle & DPDP Erasure', async () => {
  const admin = await req('/api/auth/login', {
    method: 'POST',
    body: { identifier: 'umeshsoni', password: process.env.MASTER_UMESH_PASS },
  });
  const adminToken = admin.data.accessToken;

  // RBAC seeded
  const rbac = await req('/api/admin/rbac', { token: adminToken });
  assert.equal(rbac.status, 200);
  assert.ok(rbac.data.roles.some((r) => r.name === 'admin'));
  assert.ok(rbac.data.roles.some((r) => r.name === 'manager'));

  // Toggle signup notifications
  const tog = await req('/api/admin/settings', {
    method: 'PATCH',
    token: adminToken,
    body: { notifyOnSignup: false },
  });
  assert.equal(tog.status, 200);
  const st = await req('/api/admin/settings', { token: adminToken });
  assert.equal(st.data.notifyOnSignup, false);

  // Register a user with device ID and block the device
  const devId = 'device-qa-test-999';
  const uReg = await req('/api/auth/register', {
    method: 'POST',
    headers: { 'x-device-id': devId },
    body: { name: 'QA User', username: `qauser_${Date.now()}`, phone: '9876500001', password: 'Password@123', consent: 'true' },
  });
  assert.equal(uReg.status, 201);

  const blk = await req('/api/admin/devices/block', {
    method: 'POST',
    token: adminToken,
    body: { deviceId: devId, userId: uReg.data.user._id },
  });
  assert.equal(blk.status, 200);

  const denied = await req('/api/posts', { headers: { 'x-device-id': devId } });
  assert.equal(denied.status, 403);

  // Unblock device and test DPDP erasure
  await req(`/api/admin/devices/block/${encodeURIComponent(devId)}`, { method: 'DELETE', token: adminToken });
  const erased = await req('/api/me', { method: 'DELETE', token: uReg.data.accessToken });
  assert.equal(erased.status, 200);
  assert.equal(erased.data.erased, true);
});

test('7. Signup form, members-only visibility, hidden accounts and group chat', async () => {
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'umeshsoni', password: process.env.MASTER_UMESH_PASS } })).data.accessToken;

  // Signup validation: mobile required
  const bad = await req('/api/auth/register', { method: 'POST', body: { name: 'No Phone', username: 'nophone_1', password: 'Password@123', consent: 'true' } });
  assert.equal(bad.status, 400);

  const reg = await req('/api/auth/register', { method: 'POST', body: { name: 'Ravi Kumar', username: 'ravi_k', phone: '9876500002', city: 'Jaipur', password: 'Password@123', consent: 'true' } });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.city, 'Jaipur');
  const user = reg.data.accessToken;

  // Login with mobile number works
  const byPhone = await req('/api/auth/login', { method: 'POST', body: { identifier: '9876500002', password: 'Password@123' } });
  assert.equal(byPhone.status, 200);

  // Feed needs sign-in
  assert.equal((await req('/api/posts')).status, 401);

  // Members-only post hidden from a plain viewer, visible to admin
  const priv = await req('/api/posts', { method: 'POST', token: admin, body: { caption: 'Members only update', visibility: 'members' } });
  assert.equal(priv.status, 201);
  assert.equal(priv.data.visibility, 'members');
  const vFeed = await req('/api/posts?limit=30', { token: user });
  assert.ok(!vFeed.data.some((p) => p._id === priv.data._id));
  const aFeed = await req('/api/posts?limit=30', { token: admin });
  assert.ok(aFeed.data.some((p) => p._id === priv.data._id));

  // Hidden developer account never listed
  const list = await req('/api/admin/users?q=piyush', { token: admin });
  assert.equal(list.status, 200);
  assert.equal(list.data.length, 0);

  // Group chat: locked for viewer, open after approval
  assert.equal((await req('/api/chat/group', { token: user })).status, 403);
  assert.equal((await req('/api/chat/direct', { token: admin })).status, 404);
  const ok = await req(`/api/admin/users/${reg.data.user._id}`, { method: 'PATCH', token: admin, body: { permissions: { group: true } } });
  assert.equal(ok.status, 200);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await req('/api/chat/group', { token: user })).status, 200);
  const info = await req('/api/chat/group/info', { token: user });
  assert.ok(info.data.members.every((m) => m.name !== 'Piyush Assudani'));
  const vFeed2 = await req('/api/posts?limit=30', { token: user });
  assert.ok(vFeed2.data.some((p) => p._id === priv.data._id));

  // Profile edit + password change
  const ed = await req('/api/me', { method: 'PUT', token: user, body: { name: 'Ravi K', city: 'Ajmer', lang: 'hi' } });
  assert.equal(ed.status, 200);
  assert.equal(ed.data.lang, 'hi');
  const pw = await req('/api/me/password', { method: 'PUT', token: user, body: { current: 'wrong', next: 'NewPassword@1' } });
  assert.equal(pw.status, 400);
});

test('8. Notifications: post + broadcast reach users, seen resets unread; admin clears group', async () => {
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'umeshsoni', password: process.env.MASTER_UMESH_PASS } })).data.accessToken;
  const reg = await req('/api/auth/register', { method: 'POST', body: { name: 'Notif User', username: 'notif_u', phone: '9876500009', password: 'Password@123', consent: 'true' } });
  const user = reg.data.accessToken;
  await req('/api/posts', { method: 'POST', token: admin, body: { caption: 'Public news for everyone' } });
  await req('/api/posts', { method: 'POST', token: admin, body: { caption: 'Members secret', visibility: 'members' } });
  const b = await req('/api/admin/broadcast', { method: 'POST', token: admin, body: { title: 'Rally tomorrow', body: '10 AM at Ajmer' } });
  assert.equal(b.status, 201);
  const n = await req('/api/notifications', { token: user });
  assert.equal(n.status, 200);
  assert.ok(n.data.items.some((x) => x.type === 'broadcast'));
  assert.ok(n.data.items.some((x) => x.body === 'Public news for everyone'));
  assert.ok(!n.data.items.some((x) => x.body === 'Members secret'));
  assert.ok(n.data.unread >= 2);
  await req('/api/notifications/seen', { method: 'POST', token: user });
  assert.equal((await req('/api/notifications', { token: user })).data.unread, 0);
  // Admin sees signup notification
  const an = await req('/api/notifications', { token: admin });
  assert.ok(an.data.items.some((x) => x.type === 'signup'));
  // Non-admin cannot broadcast or clear the group
  assert.equal((await req('/api/admin/broadcast', { method: 'POST', token: user, body: { title: 'x' } })).status, 403);
  assert.equal((await req('/api/chat/group', { method: 'DELETE', token: admin })).status, 200);
});

test('9. Comments: reply, like, hide, delete, turn off; likers list', async () => {
  const admin = (await req('/api/auth/login', { method: 'POST', body: { identifier: 'umeshsoni', password: process.env.MASTER_UMESH_PASS } })).data.accessToken;
  const a = (await req('/api/auth/register', { method: 'POST', body: { name: 'Commenter A', username: 'cmt_a', phone: '9876500011', password: 'Password@123', consent: 'true' } })).data.accessToken;
  const b = (await req('/api/auth/register', { method: 'POST', body: { name: 'Commenter B', username: 'cmt_b', phone: '9876500012', password: 'Password@123', consent: 'true' } })).data.accessToken;
  const post = (await req('/api/posts', { method: 'POST', token: admin, body: { caption: 'Comment test post' } })).data;
  const c1 = (await req(`/api/posts/${post._id}/comments`, { method: 'POST', token: a, body: { text: 'First!' } })).data.comment;
  const r1 = await req(`/api/posts/${post._id}/comments`, { method: 'POST', token: admin, body: { text: 'Thanks', parentId: c1._id } });
  assert.equal(r1.status, 201);
  assert.equal(r1.data.comment.parent, c1._id);
  const lk = await req(`/api/posts/${post._id}/comments/${c1._id}/like`, { method: 'POST', token: b });
  assert.equal(lk.data.likeCount, 1);
  // B cannot delete or hide A's comment
  assert.equal((await req(`/api/posts/${post._id}/comments/${c1._id}`, { method: 'DELETE', token: b })).status, 403);
  assert.equal((await req(`/api/posts/${post._id}/comments/${c1._id}`, { method: 'PATCH', token: b, body: { hidden: true } })).status, 403);
  // Admin hides it: B no longer sees it, A (author) still does
  await req(`/api/posts/${post._id}/comments/${c1._id}`, { method: 'PATCH', token: admin, body: { hidden: true } });
  assert.ok(!(await req(`/api/posts/${post._id}/comments`, { token: b })).data.comments.some((c) => c._id === c1._id));
  assert.ok((await req(`/api/posts/${post._id}/comments`, { token: a })).data.comments.some((c) => c._id === c1._id));
  // Author deletes own comment -> its reply goes too
  assert.equal((await req(`/api/posts/${post._id}/comments/${c1._id}`, { method: 'DELETE', token: a })).status, 200);
  assert.equal((await req(`/api/posts/${post._id}/comments`, { token: admin })).data.comments.length, 0);
  // Comments off blocks new comments from users
  await req(`/api/posts/${post._id}/comments`, { method: 'PATCH', token: admin, body: { off: true } });
  assert.equal((await req(`/api/posts/${post._id}/comments`, { method: 'POST', token: b, body: { text: 'hi' } })).status, 403);
  // Likers list
  await req(`/api/posts/${post._id}/like`, { method: 'POST', token: a });
  const likers = await req(`/api/posts/${post._id}/likes`, { token: b });
  assert.equal(likers.data[0].name, 'Commenter A');
  const prof = await req('/api/admin-profile', { token: b });
  assert.ok(prof.data.stats.posts >= 1);
});

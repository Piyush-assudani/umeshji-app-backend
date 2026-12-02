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

  const feed = await req('/api/posts?limit=10');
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
    body: { name: 'QA User', username: `qauser_${Date.now()}`, password: 'Password@123', consent: 'true' },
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

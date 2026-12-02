const router = require('express').Router();
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const User = require('../models/User');
const Visit = require('../models/Visit');
const AuditLog = require('../models/AuditLog');
const Role = require('../models/Role');
const Permission = require('../models/Permission');
const RolePermission = require('../models/RolePermission');
const AppSettings = require('../models/AppSettings');
const BlockedIp = require('../models/BlockedIp');
const BlockedDevice = require('../models/BlockedDevice');
const ErrorLog = require('../models/ErrorLog');
const Post = require('../models/Post');
const Story = require('../models/Story');
const Message = require('../models/Message');
const cache = require('../services/cache');
const cfg = require('../config');
const { notify } = require('../services/notify');
const { ROLES, GROUP_ROLES } = require('../services/rbac');
const { requireAuth, requireAdmin, requirePerm, invalidateUser, loadUser, hasPerm } = require('../middleware/auth');
const { idempotency } = require('../middleware/security');

router.use(requireAuth);

const permKeys = ['group', 'comment', 'create_post', 'create_story', 'manage_users', 'manage_visits', 'view_reports'];

// ---- User management ----
router.get('/users', requirePerm('manage_users'), async (req, res) => {
  const q = { deletedAt: null, username: { $nin: cfg.hiddenUsernames } };
  if (req.query.role) q.role = String(req.query.role);
  if (req.query.status) q.status = String(req.query.status);
  if (req.query.requested === 'true') q.accessRequested = true;
  if (req.query.q) {
    const rx = new RegExp(String(req.query.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    q.$or = [{ name: rx }, { username: rx }, { email: rx }];
  }
  const page = Math.max(+req.query.page || 1, 1);
  const users = await User.find(q).sort({ accessRequested: -1, createdAt: -1 })
    .skip((page - 1) * 30).limit(30)
    .select('name username email phone city photoUrl role status permissions accessRequested deviceId createdAt')
    .lean();
  res.json(users);
});

// Create user role-wise directly from Admin Office
router.post('/users', requireAdmin, idempotency, async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  const username = req.body.username ? String(req.body.username).trim().toLowerCase() : undefined;
  const email = req.body.email ? String(req.body.email).trim().toLowerCase() : undefined;
  const password = String(req.body.password || '');
  const role = String(req.body.role || 'member').toLowerCase();

  if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters' });
  if (!username && !email) return res.status(400).json({ error: 'Username or email is required' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });

  const dupOr = [];
  if (username) dupOr.push({ username });
  if (email) dupOr.push({ email });
  if (await User.findOne({ $or: dupOr })) return res.status(409).json({ error: 'User already exists' });

  const rolePerms = ROLES[role]?.perms || ['comment'];
  const permissions = {};
  for (const k of permKeys) permissions[k] = rolePerms.includes(k);
  if (req.body.permissions && typeof req.body.permissions === 'object') {
    for (const k of permKeys) {
      if (typeof req.body.permissions[k] === 'boolean') permissions[k] = req.body.permissions[k];
    }
  }

  const u = await User.create({
    name, username, email, role, status: 'active',
    passwordHash: await bcrypt.hash(password, 11),
    permissions,
    consent: { acceptedAt: new Date(), policyVersion: '1.0' },
  });
  await AuditLog.create({ actor: req.user.id, action: 'user.create', target: u.id, meta: { role } });
  res.status(201).json(u.toSafe());
});

// Approve / block / ban + role & granular permissions
router.patch('/users/:id', requirePerm('manage_users'), async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid user ID' });
  const set = {};
  const { status, role, permissions } = req.body;
  if (status && ['active', 'blocked', 'banned'].includes(status)) set.status = status;
  if (role && typeof role === 'string') set.role = role.trim().toLowerCase();
  for (const k of permKeys) {
    if (permissions && typeof permissions[k] === 'boolean') set[`permissions.${k}`] = permissions[k];
  }
  if (permissions?.group !== undefined || set.role) set.accessRequested = false;

  if (set.role && !ROLES[set.role]) return res.status(400).json({ error: 'Unknown role' });
  const u = await User.findOneAndUpdate({ _id: req.params.id, deletedAt: null, username: { $nin: cfg.hiddenUsernames } }, { $set: set }, { new: true });
  if (!u) return res.status(404).json({ error: 'User not found' });
  await invalidateUser(u.id);
  await AuditLog.create({ actor: req.user.id, action: 'user.update', target: u.id, meta: set });

  const io = req.app.get('io');
  if (io) {
    if (u.status !== 'active') io.in(`user:${u.id}`).disconnectSockets(true);
    else {
      const inGroup = hasPerm(await loadUser(u.id), 'group');
      if (inGroup) io.in(`user:${u.id}`).socketsJoin('group'); else io.in(`user:${u.id}`).socketsLeave('group');
      io.to(`user:${u.id}`).emit('permissions:update', { permissions: u.permissions, role: u.role });
    }
  }
  await cache.delPrefix('group:info');
  if (permissions?.group === true) {
    notify(io, { audience: 'user', user: u.id, type: 'approved', title: 'Welcome to the Community Group 🎉', body: 'Your request was approved. Say namaste to everyone!' });
  }
  res.json(u.toSafe());
});

// ---- Device & IP Blocking ----
router.get('/devices/blocked', requirePerm('manage_users'), async (_req, res) => {
  res.json(await BlockedDevice.find().sort({ createdAt: -1 }).limit(200).lean());
});

router.post('/devices/block', requirePerm('manage_users'), async (req, res) => {
  const deviceId = String(req.body.deviceId || '').trim();
  if (!deviceId) return res.status(400).json({ error: 'deviceId required' });
  await BlockedDevice.updateOne(
    { deviceId },
    { $set: { deviceId, reason: String(req.body.reason || 'Blocked by admin').slice(0, 200), userId: req.body.userId, blockedBy: req.user.id } },
    { upsert: true }
  );
  await cache.set(`blk:dev:${deviceId}`, true, 60);
  if (req.body.userId) req.app.get('io')?.in(`user:${req.body.userId}`).disconnectSockets(true);
  await AuditLog.create({ actor: req.user.id, action: 'device.block', target: deviceId });
  res.json({ ok: true });
});

router.delete('/devices/block/:deviceId', requirePerm('manage_users'), async (req, res) => {
  const deviceId = decodeURIComponent(req.params.deviceId);
  await BlockedDevice.deleteOne({ deviceId });
  await cache.set(`blk:dev:${deviceId}`, false, 60);
  res.json({ ok: true });
});

router.get('/ips/blocked', requireAdmin, async (_req, res) => {
  res.json(await BlockedIp.find().sort({ createdAt: -1 }).limit(200).lean());
});

router.post('/ips/block', requireAdmin, async (req, res) => {
  const ip = String(req.body.ip || '').trim();
  if (!ip) return res.status(400).json({ error: 'IP required' });
  await BlockedIp.updateOne({ ip }, { $set: { ip, reason: String(req.body.reason || 'Manual block').slice(0, 200), blockedBy: req.user.id } }, { upsert: true });
  await cache.set(`blk:ip:${ip}`, true, 60);
  res.json({ ok: true });
});

router.delete('/ips/block/:ip', requireAdmin, async (req, res) => {
  const ip = decodeURIComponent(req.params.ip);
  await BlockedIp.deleteOne({ ip });
  await cache.set(`blk:ip:${ip}`, false, 60);
  res.json({ ok: true });
});

// ---- App Settings (signup notifications toggle, etc.) ----
router.get('/settings', requireAdmin, async (_req, res) => {
  const rows = await AppSettings.find().lean();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  res.json({ notifyOnSignup: map.notifyOnSignup !== false });
});

router.patch('/settings', requireAdmin, async (req, res) => {
  if (typeof req.body.notifyOnSignup === 'boolean') {
    await AppSettings.updateOne({ key: 'notifyOnSignup' }, { $set: { value: req.body.notifyOnSignup } }, { upsert: true });
  }
  res.json({ ok: true });
});

// ---- RBAC introspection ----
router.get('/rbac', requireAdmin, async (_req, res) => {
  const [roles, permissions, mappings] = await Promise.all([
    Role.find().lean(), Permission.find().lean(), RolePermission.find().populate('role', 'name').populate('permission', 'key').lean(),
  ]);
  res.json({ roles, permissions, mappings });
});

// ---- Error Tracker & Backup ----
router.get('/errors', requireAdmin, async (_req, res) => {
  res.json(await ErrorLog.find().sort({ createdAt: -1 }).limit(100).lean());
});

router.get('/backup', requireAdmin, async (_req, res) => {
  const [users, posts, stories, visits] = await Promise.all([
    User.find().select('-passwordHash -refreshHash').lean(),
    Post.find().lean(),
    Story.find().lean(),
    Visit.find().lean(),
  ]);
  res.json({ exportedAt: new Date(), counts: { users: users.length, posts: posts.length, stories: stories.length, visits: visits.length }, users, posts, stories, visits });
});

// ---- Visitor / Meeting CRM ----
router.get('/visits', requirePerm('manage_visits'), async (req, res) => {
  const q = {};
  if (req.query.followUp) q.followUpStatus = String(req.query.followUp);
  if (req.query.type) q.type = String(req.query.type);
  if (req.query.q) q.$text = { $search: String(req.query.q) };
  res.json(await Visit.find(q).sort({ date: -1 }).limit(200).lean());
});

router.post('/visits', requirePerm('manage_visits'), idempotency, async (req, res) => {
  const { visitorName, phone, village, type, purpose, notes, date, followUpStatus, followUpDate, tags } = req.body;
  if (!visitorName || !purpose) return res.status(400).json({ error: 'Name and purpose required' });
  res.status(201).json(await Visit.create({ visitorName, phone, village, type, purpose, notes, date, followUpStatus, followUpDate, tags }));
});

router.put('/visits/:id', requirePerm('manage_visits'), async (req, res) => {
  const { visitorName, phone, village, type, purpose, notes, date, followUpStatus, followUpDate, tags } = req.body;
  res.json(await Visit.findByIdAndUpdate(req.params.id, { visitorName, phone, village, type, purpose, notes, date, followUpStatus, followUpDate, tags }, { new: true }));
});

router.delete('/visits/:id', requirePerm('manage_visits'), async (req, res) => {
  await Visit.deleteOne({ _id: req.params.id });
  res.json({ ok: true });
});

router.get('/stats', requirePerm('manage_users'), async (_req, res) => {
  const visibleUsers = { deletedAt: null, username: { $nin: cfg.hiddenUsernames } };
  const [users, pending, visits, followUps, blockedDevices, members, posts] = await Promise.all([
    User.countDocuments(visibleUsers),
    User.countDocuments({ ...visibleUsers, accessRequested: true }),
    Visit.countDocuments(),
    Visit.countDocuments({ followUpStatus: { $in: ['pending', 'in_progress'] } }),
    BlockedDevice.countDocuments(),
    User.countDocuments({ ...visibleUsers, $or: [{ 'permissions.group': true }, { role: { $in: GROUP_ROLES } }] }),
    Post.countDocuments(),
  ]);
  res.json({ users, pendingRequests: pending, visits, openFollowUps: followUps, blockedDevices, members, posts });
});

// ---- Broadcast: send a notification to everyone / members ----
router.post('/broadcast', requireAdmin, async (req, res) => {
  const title = String(req.body.title || '').trim().slice(0, 140);
  const body = String(req.body.body || '').trim().slice(0, 500);
  const audience = req.body.audience === 'members' ? 'members' : 'all';
  if (!title) return res.status(400).json({ error: 'Title is required' });
  const n = await notify(req.app.get('io'), { audience, type: 'broadcast', title, body });
  await AuditLog.create({ actor: req.user.id, action: 'broadcast', meta: { audience, title } });
  const sent = await User.countDocuments(audience === 'all'
    ? { deletedAt: null, status: 'active' }
    : { deletedAt: null, status: 'active', $or: [{ 'permissions.group': true }, { role: { $in: GROUP_ROLES } }] });
  res.status(201).json({ ok: true, id: n?._id, reach: sent });
});

router.get('/broadcasts', requireAdmin, async (_req, res) => {
  const Notification = require('../models/Notification');
  res.json(await Notification.find({ type: 'broadcast' }).sort({ createdAt: -1 }).limit(30).lean());
});

// ---- Insights: growth + engagement at a glance ----
router.get('/insights', requireAdmin, async (_req, res) => {
  let data = await cache.get('insights');
  if (!data) {
    const visible = { deletedAt: null, username: { $nin: cfg.hiddenUsernames } };
    const since = new Date(Date.now() - 13 * 86400000);
    since.setUTCHours(0, 0, 0, 0);
    const [users, members, posts, stories, messages, eng, signups, top, cities] = await Promise.all([
      User.countDocuments(visible),
      User.countDocuments({ ...visible, $or: [{ 'permissions.group': true }, { role: { $in: GROUP_ROLES } }] }),
      Post.countDocuments(),
      Story.countDocuments({ expiresAt: { $gt: new Date() } }),
      Message.countDocuments({ deletedAt: null, ciphertext: { $exists: false } }),
      Post.aggregate([{ $group: { _id: null, likes: { $sum: '$likeCount' }, comments: { $sum: { $size: { $ifNull: ['$comments', []] } } } } }]),
      User.aggregate([
        { $match: { ...visible, createdAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, n: { $sum: 1 } } },
      ]),
      Post.find().sort({ likeCount: -1, createdAt: -1 }).limit(3).select('caption likeCount comments media createdAt').lean(),
      User.aggregate([
        { $match: { ...visible, city: { $nin: [null, ''] } } },
        { $group: { _id: { $toLower: '$city' }, name: { $first: '$city' }, n: { $sum: 1 } } },
        { $sort: { n: -1 } }, { $limit: 5 },
      ]),
    ]);
    const byDay = Object.fromEntries(signups.map((s) => [s._id, s.n]));
    const days = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date(since.getTime() + i * 86400000);
      const k = d.toISOString().slice(0, 10);
      days.push({ day: k, n: byDay[k] || 0 });
    }
    data = {
      users, members, posts, stories, messages,
      likes: eng[0]?.likes || 0, comments: eng[0]?.comments || 0,
      signups: days,
      topPosts: top.map((p) => ({ _id: p._id, caption: (p.caption || '').slice(0, 120), likes: p.likeCount, comments: (p.comments || []).length, thumb: p.media?.[0]?.thumb || p.media?.[0]?.url, createdAt: p.createdAt })),
      cities: cities.map((c) => ({ name: c.name, n: c.n })),
    };
    await cache.set('insights', data, 60);
  }
  res.json(data);
});

// ---- Export members as CSV (opens in Excel / Google Sheets) ----
router.get('/users/export', requireAdmin, async (_req, res) => {
  const rows = await User.find({ deletedAt: null, username: { $nin: cfg.hiddenUsernames } })
    .sort({ createdAt: -1 }).select('name username phone email city role status permissions createdAt').lean();
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Name', 'Username', 'Mobile', 'Email', 'City', 'Role', 'Status', 'Group member', 'Joined'].join(',')];
  for (const u of rows) {
    lines.push([u.name, u.username, u.phone, u.email, u.city, u.role, u.status,
      u.permissions?.group || GROUP_ROLES.includes(u.role) ? 'Yes' : 'No', u.createdAt?.toISOString().slice(0, 10)].map(esc).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.send('\ufeff' + lines.join('\n'));
});

module.exports = router;

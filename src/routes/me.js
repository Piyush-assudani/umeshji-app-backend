const router = require('express').Router();
const User = require('../models/User');
const Post = require('../models/Post');
const Message = require('../models/Message');
const cfg = require('../config');
const bcrypt = require('bcryptjs');
const cache = require('../services/cache');
const Notification = require('../models/Notification');
const { notify } = require('../services/notify');
const upload = require('../middleware/upload');
const { uploadLimiter, authLimiter } = require('../middleware/security');
const { requireAuth, invalidateUser } = require('../middleware/auth');

// Public legal info (Privacy Policy / ToS / Grievance Officer)
router.get('/legal', (_req, res) => res.json({
  policyVersion: cfg.policyVersion,
  grievanceOfficer: cfg.grievance,
  dataFiduciary: 'The platform operator (the political leader / office), as Data Fiduciary under DPDP Act 2023',
  retention: 'Personal data is retained only while your account is active; erased on request.',
  rights: ['Access your data', 'Correct your data', 'Erase your data', 'Withdraw consent', 'Grievance redressal', 'Nominate a person'],
}));

router.get('/me', requireAuth, async (req, res) => res.json((await User.findById(req.user.id)).toSafe()));

// Edit own profile
router.put('/me', requireAuth, async (req, res) => {
  const set = {}, unset = {};
  const b = req.body || {};
  if (b.name !== undefined) {
    const name = String(b.name).trim();
    if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Name must be 2-80 characters' });
    set.name = name;
  }
  if (b.email !== undefined) {
    const email = String(b.email).trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Valid email required' });
    if (email) {
      if (await User.exists({ email, _id: { $ne: req.user.id } })) return res.status(409).json({ error: 'Email already in use' });
      set.email = email;
    } else unset.email = 1;
  }
  if (b.phone !== undefined) {
    const phone = String(b.phone).trim();
    if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ error: 'Enter a valid 10-digit mobile number' });
    if (await User.exists({ phone, _id: { $ne: req.user.id } })) return res.status(409).json({ error: 'Mobile number already in use' });
    set.phone = phone;
  }
  if (b.city !== undefined) set.city = String(b.city).trim().slice(0, 80);
  if (b.lang === 'en' || b.lang === 'hi') set.lang = b.lang;
  const u = await User.findByIdAndUpdate(req.user.id, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) }, { new: true });
  await invalidateUser(req.user.id);
  await Promise.all([cache.delPrefix('group:info'), cache.delPrefix('adminProfile')]);
  res.json(u.toSafe());
});

// Profile photo
router.post('/me/photo', requireAuth, uploadLimiter, upload.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Photo required' });
  const [m] = await upload.processFiles([req.file]);
  if (m.type !== 'image') return res.status(400).json({ error: 'Please choose an image' });
  const u = await User.findByIdAndUpdate(req.user.id, { photoUrl: m.url }, { new: true });
  await invalidateUser(req.user.id);
  await Promise.all([cache.delPrefix('group:info'), cache.delPrefix('adminProfile'), cache.delPrefix('feed:'), cache.delPrefix('stories')]);
  res.json(u.toSafe());
});

// Change password
router.put('/me/password', requireAuth, authLimiter, async (req, res) => {
  const current = String(req.body.current || ''), next = String(req.body.next || '');
  if (next.length < 8 || next.length > 128) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  const u = await User.findById(req.user.id).select('+passwordHash');
  if (!u?.passwordHash || !(await bcrypt.compare(current, u.passwordHash))) return res.status(400).json({ error: 'Current password is incorrect' });
  u.passwordHash = await bcrypt.hash(next, 11);
  await u.save();
  res.json({ ok: true });
});

// User asks admin to join the community group
router.post('/me/request-access', requireAuth, async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { accessRequested: true });
  req.app.get('io')?.to('admin').emit('access:requested', { userId: req.user.id, name: req.user.name });
  notify(req.app.get('io'), { audience: 'admins', type: 'request', title: req.user.name, body: 'Wants to join the community group', data: { userId: req.user.id } });
  res.json({ ok: true });
});

// Notification center: everything addressed to me or to an audience I belong to
router.get('/notifications', requireAuth, async (req, res) => {
  const { hasPerm } = require('../middleware/auth');
  const aud = ['all'];
  if (hasPerm(req.user, 'group') || hasPerm(req.user, 'create_post')) aud.push('members');
  if (req.user.role === 'admin') aud.push('admins');
  const me = await User.findById(req.user.id).select('notifSeenAt createdAt').lean();
  const q = { $or: [{ audience: { $in: aud } }, { audience: 'user', user: req.user.id }], createdAt: { $gte: me.createdAt } };
  const [items, unread] = await Promise.all([
    Notification.find(q).sort({ createdAt: -1 }).limit(60).lean(),
    Notification.countDocuments({ ...q, createdAt: { $gt: me.notifSeenAt > me.createdAt ? me.notifSeenAt : me.createdAt } }),
  ]);
  res.json({ items, unread, seenAt: me.notifSeenAt });
});

router.post('/notifications/seen', requireAuth, async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { notifSeenAt: new Date() });
  res.json({ ok: true });
});

// DPDP: right to access (data portability)
router.get('/me/export', requireAuth, async (req, res) => {
  const [user, msgs] = await Promise.all([
    User.findById(req.user.id), Message.find({ from: req.user.id }).select('type text media createdAt').limit(5000).lean(),
  ]);
  res.json({ exportedAt: new Date(), profile: user.toSafe(), groupMessages: msgs });
});

// DPDP: withdraw consent
router.post('/me/withdraw-consent', requireAuth, async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { 'consent.marketing': false });
  res.json({ ok: true });
});

// DPDP: right to erasure — hard-deletes personal data
router.delete('/me', requireAuth, async (req, res) => {
  if (req.user.role === 'admin') return res.status(400).json({ error: 'Admin account cannot self-delete' });
  await Promise.all([
    Message.deleteMany({ from: req.user.id }),
    Post.updateMany({}, { $pull: { likes: req.user.id, comments: { user: req.user.id } } }),
    User.deleteOne({ _id: req.user.id }),
  ]);
  await invalidateUser(req.user.id);
  await cache.delPrefix('group:info');
  req.app.get('io')?.in(`user:${req.user.id}`).disconnectSockets(true);
  res.json({ ok: true, erased: true });
});

module.exports = router;

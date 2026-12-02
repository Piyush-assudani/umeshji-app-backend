const router = require('express').Router();
const mongoose = require('mongoose');
const Message = require('../models/Message');
const User = require('../models/User');
const cfg = require('../config');
const cache = require('../services/cache');
const AppSettings = require('../models/AppSettings');
const { GROUP_ROLES } = require('../services/rbac');
const { requireAuth, requirePerm, requireAdmin } = require('../middleware/auth');
const { uploadLimiter } = require('../middleware/security');
const { chatUpload, processChatFile } = require('../middleware/upload');

router.use(requireAuth, requirePerm('group'));

const SENDER = 'name photoUrl role';
const visible = { isGroup: true, ciphertext: { $exists: false } }; // skip legacy encrypted rows

const shape = (m) => (m.deletedAt
  ? { _id: m._id, from: m.from, type: 'text', deleted: true, createdAt: m.createdAt }
  : m);

// Paginated history (newest first, 40 per page)
router.get('/group', async (req, res) => {
  const q = { ...visible };
  if (req.query.before && !Number.isNaN(Date.parse(req.query.before))) q.createdAt = { $lt: new Date(req.query.before) };
  const rows = await Message.find(q).sort({ createdAt: -1 }).limit(40)
    .select('-isGroup -__v').populate('from', SENDER).lean();
  res.json(rows.map(shape));
});

// Group settings: pinned message + "only admins can send"
async function groupMeta() {
  let meta = await cache.get('group:meta');
  if (!meta) {
    const rows = await AppSettings.find({ key: { $in: ['groupPinned', 'groupAdminsOnly'] } }).lean();
    const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    meta = { pinned: m.groupPinned || null, adminsOnly: m.groupAdminsOnly === true };
    await cache.set('group:meta', meta, 30);
  }
  return meta;
}
router.groupMeta = groupMeta;

const emitMeta = async (req) => {
  await Promise.all([cache.delPrefix('group:meta'), cache.delPrefix('group:adminsOnly')]);
  req.app.get('io')?.to('group').emit('group:meta', await groupMeta()); };

router.get('/group/meta', async (_req, res) => res.json(await groupMeta()));

router.post('/group/:id/pin', requireAdmin, async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid message ID' });
  const m = await Message.findOne({ _id: req.params.id, deletedAt: null }).populate('from', 'name').lean();
  if (!m) return res.status(404).json({ error: 'Message not found' });
  const value = { id: m._id, name: m.from?.name, type: m.type, text: (m.text || m.media?.name || '').slice(0, 300) };
  await AppSettings.updateOne({ key: 'groupPinned' }, { $set: { value } }, { upsert: true });
  await emitMeta(req);
  res.json({ ok: true });
});

router.delete('/group/pin', requireAdmin, async (req, res) => {
  await AppSettings.deleteOne({ key: 'groupPinned' });
  await emitMeta(req);
  res.json({ ok: true });
});

router.patch('/group/settings', requireAdmin, async (req, res) => {
  if (typeof req.body.adminsOnly === 'boolean') {
    await AppSettings.updateOne({ key: 'groupAdminsOnly' }, { $set: { value: req.body.adminsOnly } }, { upsert: true });
  }
  await emitMeta(req);
  res.json(await groupMeta());
});

// Group header: name + member count + member list
router.get('/group/info', async (_req, res) => {
  let info = await cache.get('group:info');
  if (!info) {
    const members = await User.find({
      deletedAt: null, status: 'active', username: { $nin: cfg.hiddenUsernames },
      $or: [{ 'permissions.group': true }, { role: { $in: GROUP_ROLES } }],
    }).sort({ role: 1, name: 1 }).limit(1000).select('name photoUrl role city').lean();
    info = { name: 'Community Group', memberCount: members.length, members };
    await cache.set('group:info', info, 30);
  }
  res.json({ ...info, ...(await groupMeta()) });
});

// Upload one attachment; the client then sends a socket message that references it
router.post('/upload', uploadLimiter, chatUpload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'File required' });
  res.status(201).json(await processChatFile(req.file));
});

// Admin: clear the whole group conversation
router.delete('/group', requireAdmin, async (req, res) => {
  const r = await Message.updateMany({ isGroup: true, deletedAt: null }, { $set: { deletedAt: new Date(), reactions: [] }, $unset: { text: 1, media: 1 } });
  await AppSettings.deleteOne({ key: 'groupPinned' });
  await emitMeta(req);
  req.app.get('io')?.to('group').emit('group:cleared', {});
  res.json({ ok: true, cleared: r.modifiedCount });
});

// Delete for everyone: own message, or any message for admins
router.delete('/group/:id', async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Invalid message ID' });
  const q = { _id: req.params.id, isGroup: true };
  if (req.user.role !== 'admin') q.from = req.user.id;
  const m = await Message.findOneAndUpdate(q, { $set: { deletedAt: new Date(), reactions: [] }, $unset: { text: 1, media: 1 } }, { new: true });
  if (!m) return res.status(404).json({ error: 'Message not found' });
  req.app.get('io')?.to('group').emit('group:deleted', { id: m.id });
  res.json({ ok: true });
});

module.exports = router;

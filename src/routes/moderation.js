// Play Store UGC policy: in-app reporting + admin moderation + web account-deletion request
const router = require('express').Router();
const { body, validationResult } = require('express-validator');
const Report = require('../models/Report');
const Post = require('../models/Post');
const Message = require('../models/Message');
const User = require('../models/User');
const DeletionRequest = require('../models/DeletionRequest');
const cache = require('../services/cache');
const { notify } = require('../services/notify');
const { requireAuth, requireAdmin, requirePerm, invalidateUser } = require('../middleware/auth');
const { authLimiter } = require('../middleware/security');

router.post('/reports', requireAuth,
  body('targetType').isIn(['post', 'comment', 'message', 'user']), body('targetId').isString().isLength({ min: 1, max: 64 }),
  async (req, res) => {
    if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Invalid report' });
    const { targetType, targetId, postId, reason, details } = req.body;
    await Report.create({ reporter: req.user.id, targetType, targetId, postId, reason, details: String(details || '').slice(0, 500) });
    req.app.get('io')?.to('admin').emit('report:new', { targetType });
    notify(req.app.get('io'), { audience: 'admins', type: 'report', title: `New report: ${targetType}`, body: `Reason: ${reason || 'other'} · by ${req.user.name}` });
    res.status(201).json({ ok: true });
  });

router.get('/admin/reports', requireAuth, requirePerm('view_reports'), async (req, res) => {
  const rows = await Report.find({ status: req.query.status || 'open' }).sort({ createdAt: -1 }).limit(100).populate('reporter', 'name').lean();
  // attach a preview of reported content
  for (const r of rows) {
    if (r.targetType === 'post') r.preview = (await Post.findById(r.targetId).select('caption').lean())?.caption;
    if (r.targetType === 'comment') {
      const p = await Post.findById(r.postId).select('comments').lean();
      r.preview = p?.comments?.find((c) => String(c._id) === r.targetId)?.text;
    }
    if (r.targetType === 'message') {
      const m = await Message.findById(r.targetId).select('text type media deletedAt').lean();
      r.preview = m?.deletedAt ? null : (m?.text || m?.media?.name || m?.type);
    }
  }
  res.json(rows);
});

// action: dismiss | remove (deletes post/comment) | block (blocks reported user)
router.patch('/admin/reports/:id', requireAuth, requirePerm('view_reports'), async (req, res) => {
  const r = await Report.findById(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  const { action } = req.body;
  if (action === 'remove') {
    if (r.targetType === 'post') await Post.deleteOne({ _id: r.targetId });
    if (r.targetType === 'comment') await Post.updateOne({ _id: r.postId }, { $pull: { comments: { _id: r.targetId } } });
    if (r.targetType === 'message') {
      await Message.updateOne({ _id: r.targetId }, { $set: { deletedAt: new Date() }, $unset: { text: 1, media: 1 } });
      req.app.get('io')?.to('group').emit('group:deleted', { id: String(r.targetId) });
    }
    await cache.delPrefix('feed:');
  }
  if (action === 'block' && r.targetType === 'user') {
    const u = await User.findOneAndUpdate({ _id: r.targetId, role: 'user' }, { status: 'blocked' });
    if (u) { await invalidateUser(u.id); req.app.get('io')?.in(`user:${u.id}`).disconnectSockets(true); }
  }
  r.status = action === 'dismiss' ? 'dismissed' : 'resolved';
  await r.save();
  res.json({ ok: true });
});

// Public web form for account deletion (required by Play Console "Data deletion" URL)
router.post('/deletion-requests', authLimiter, body('email').isEmail().normalizeEmail(), async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Valid email required' });
  await DeletionRequest.create({ email: req.body.email, reason: String(req.body.reason || '').slice(0, 300) });
  res.json({ ok: true });
});
router.get('/admin/deletion-requests', requireAuth, requireAdmin, async (_req, res) => res.json(await DeletionRequest.find({ status: 'open' }).sort({ createdAt: -1 }).lean()));

module.exports = router;

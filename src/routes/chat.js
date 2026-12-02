const router = require('express').Router();
const Message = require('../models/Message');
const User = require('../models/User');
const { requireAuth, requirePerm } = require('../middleware/auth');

router.use(requireAuth);

// Admin public key + user's wrapped group key (needed to do E2EE)
router.get('/keys', async (req, res) => {
  const admin = await User.findOne({ role: 'admin' }).select('_id publicKey name');
  const me = await User.findById(req.user.id).select('wrappedGroupKey');
  res.json({ adminId: admin?.id, adminPublicKey: admin?.publicKey, wrappedGroupKey: me?.wrappedGroupKey });
});

// 1-on-1 history. Users: only with admin. Admin: pass ?with=<userId>
router.get('/direct', requirePerm('chat'), async (req, res) => {
  let a = req.user.id, b;
  if (req.user.role === 'admin') b = req.query.with;
  else b = (await User.findOne({ role: 'admin' }).select('_id'))?.id;
  if (!b) return res.status(400).json({ error: 'Missing peer' });
  const q = { isGroup: false, $or: [{ from: a, to: b }, { from: b, to: a }] };
  if (req.query.before) q.createdAt = { $lt: new Date(req.query.before) };
  res.json((await Message.find(q).sort({ createdAt: -1 }).limit(50).lean()).reverse());
});

// Admin: list conversations
router.get('/conversations', async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  const rows = await Message.aggregate([
    { $match: { isGroup: false } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: { $cond: [{ $eq: ['$from', { $toObjectId: req.user.id }] }, '$to', '$from'] }, last: { $first: '$$ROOT' } } },
    { $limit: 100 },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } },
    { $unwind: '$u' },
    { $project: { _id: 1, name: '$u.name', publicKey: '$u.publicKey', last: 1 } },
  ]);
  res.json(rows);
});

router.get('/group', requirePerm('group'), async (req, res) => {
  const q = { isGroup: true };
  if (req.query.before) q.createdAt = { $lt: new Date(req.query.before) };
  res.json((await Message.find(q).sort({ createdAt: -1 }).limit(50).populate('from', 'name').lean()).reverse());
});

router.get('/group/members', requirePerm('group'), async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  res.json(await User.find({ 'permissions.group': true, deletedAt: null }).select('name publicKey').lean());
});

module.exports = router;

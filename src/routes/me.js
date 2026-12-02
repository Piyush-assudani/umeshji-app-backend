const router = require('express').Router();
const User = require('../models/User');
const Post = require('../models/Post');
const Message = require('../models/Message');
const cfg = require('../config');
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

// E2EE: register the device public key
router.put('/me/public-key', requireAuth, async (req, res) => {
  if (typeof req.body.publicKey !== 'string' || req.body.publicKey.length > 200) return res.status(400).json({ error: 'Bad key' });
  await User.updateOne({ _id: req.user.id }, { publicKey: req.body.publicKey });
  res.json({ ok: true });
});

// User asks admin to unlock chat/group
router.post('/me/request-access', requireAuth, async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { accessRequested: true });
  req.app.get('io')?.to('admin').emit('access:requested', { userId: req.user.id, name: req.user.name });
  res.json({ ok: true });
});

// DPDP: right to access (data portability)
router.get('/me/export', requireAuth, async (req, res) => {
  const [user, msgs] = await Promise.all([
    User.findById(req.user.id), Message.find({ $or: [{ from: req.user.id }, { to: req.user.id }] }).limit(5000).lean(),
  ]);
  res.json({ exportedAt: new Date(), profile: user.toSafe(), encryptedMessages: msgs });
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
    Message.deleteMany({ $or: [{ from: req.user.id }, { to: req.user.id }] }),
    Post.updateMany({}, { $pull: { likes: req.user.id, comments: { user: req.user.id } } }),
    User.deleteOne({ _id: req.user.id }),
  ]);
  await invalidateUser(req.user.id);
  req.app.get('io')?.in(`user:${req.user.id}`).disconnectSockets(true);
  res.json({ ok: true, erased: true });
});

module.exports = router;

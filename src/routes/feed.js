const router = require('express').Router();
const mongoose = require('mongoose');
const Post = require('../models/Post');
const Story = require('../models/Story');
const User = require('../models/User');
const cache = require('../services/cache');
const upload = require('../middleware/upload');
const cfg = require('../config');
const { notify } = require('../services/notify');
const { requireAuth, requireAdmin, requirePerm, hasPerm } = require('../middleware/auth');
const { uploadLimiter, interactionLimiter, idempotency } = require('../middleware/security');

const mediaOf = (files = []) => upload.processFiles(files);
const validId = (id) => mongoose.Types.ObjectId.isValid(id);
// Approved community members (and content creators) also see "members only" content
const isMember = (u) => hasPerm(u, 'group') || hasPerm(u, 'create_post') || hasPerm(u, 'create_story');
const audience = (u) => (isMember(u) ? 'all' : 'public');
const visFilter = (u) => (isMember(u) ? {} : { visibility: { $ne: 'members' } });
const vis = (v) => (v === 'members' ? 'members' : 'public');

// ---- Signed-in users only: posts / stories / admin profile ----
router.get('/posts', requireAuth, async (req, res) => {
  const limit = Math.min(Math.max(+req.query.limit || 10, 1), 30);
  const before = req.query.before && !Number.isNaN(Date.parse(req.query.before)) ? new Date(req.query.before) : new Date();
  const key = `feed:${audience(req.user)}:${before.getTime() > Date.now() - 60000 ? 'head' : before.toISOString()}:${limit}`;
  let items = await cache.get(key);
  if (!items) {
    items = await Post.find({ createdAt: { $lt: before }, ...visFilter(req.user) })
      .sort({ createdAt: -1 }).limit(limit).select('-likes')
      .populate('author', 'name photoUrl').lean();
    await cache.set(key, items, 10);
  }
  let liked = new Set();
  if (req.user && items.length) {
    const mine = await Post.find({ _id: { $in: items.map((i) => i._id) }, likes: req.user.id }).select('_id').lean();
    liked = new Set(mine.map((m) => String(m._id)));
  }
  res.json(items.map((p) => ({ ...p, liked: liked.has(String(p._id)), commentCount: (p.comments || []).length, comments: (p.comments || []).slice(-2) })));
});

router.get('/stories', requireAuth, async (req, res) => {
  const key = `stories:${audience(req.user)}`;
  let items = await cache.get(key);
  if (!items) {
    items = await Story.find({ expiresAt: { $gt: new Date() }, ...visFilter(req.user) }).sort({ createdAt: -1 })
      .select('-viewers').populate('author', 'name photoUrl').lean();
    await cache.set(key, items, 15);
  }
  res.json(items);
});

router.get('/admin-profile', requireAuth, async (_req, res) => {
  let p = await cache.get('adminProfile');
  if (!p) {
    const a = await User.findOne({ role: 'admin', username: { $nin: cfg.hiddenUsernames } }).sort({ createdAt: 1 }).select('name username photoUrl profile').lean();
    p = a || null;
    if (p) await cache.set('adminProfile', p, 60);
  }
  res.json(p);
});

router.get('/posts/:id/comments', requireAuth, async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
  const p = await Post.findOne({ _id: req.params.id, ...visFilter(req.user) }).select('comments').lean();
  if (!p) return res.status(404).json({ error: 'Post not found' });
  res.json((p.comments || []).slice(-200));
});

// ---- Logged-in interactions (atomic, race-condition free) ----
router.post('/posts/:id/like', requireAuth, interactionLimiter, async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
  const added = await Post.findOneAndUpdate(
    { _id: req.params.id, likes: { $ne: req.user.id } },
    { $addToSet: { likes: req.user.id }, $inc: { likeCount: 1 } },
    { new: true, select: 'likeCount' }
  );
  if (added) {
    await cache.delPrefix('feed:');
    return res.json({ liked: true, likeCount: added.likeCount });
  }
  const removed = await Post.findOneAndUpdate(
    { _id: req.params.id, likes: req.user.id },
    { $pull: { likes: req.user.id }, $inc: { likeCount: -1 } },
    { new: true, select: 'likeCount' }
  );
  if (!removed) return res.status(404).json({ error: 'Post not found' });
  await cache.delPrefix('feed:');
  res.json({ liked: false, likeCount: Math.max(0, removed.likeCount) });
});

router.post('/posts/:id/comments', requireAuth, interactionLimiter, requirePerm('comment'), idempotency, async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
  const text = String(req.body.text || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: 'Empty comment' });
  const updated = await Post.findOneAndUpdate(
    { _id: req.params.id, ...visFilter(req.user) },
    { $push: { comments: { user: req.user.id, name: req.user.name, text } } },
    { new: true, projection: { comments: { $slice: -1 } } }
  );
  if (!updated) return res.status(404).json({ error: 'Post not found' });
  await cache.delPrefix('feed:');
  res.status(201).json({ ok: true, comment: updated.comments[0] });
});

// ---- ADMIN / PERMITTED ROLES ----
router.post('/posts', requireAuth, requirePerm('create_post'), uploadLimiter, idempotency, upload.array('media', 10), async (req, res) => {
  const caption = String(req.body.caption || '').trim().slice(0, 3000);
  const media = await mediaOf(req.files);
  if (!caption && !media.length) return res.status(400).json({ error: 'Caption or media required' });
  const post = await Post.create({ author: req.user.id, caption, media, visibility: vis(req.body.visibility) });
  await cache.delPrefix('feed:');
  req.app.get('io')?.emit('feed:new', { id: post.id });
  notify(req.app.get('io'), {
    audience: post.visibility === 'members' ? 'members' : 'all', type: 'post',
    title: `${req.user.name}`, body: caption || (media[0]?.type === 'video' ? '🎥 New video' : '📷 New photo'),
    data: { postId: post.id, thumb: media[0]?.thumb || media[0]?.url },
  });
  res.status(201).json(post);
});

router.delete('/posts/:id', requireAuth, requirePerm('create_post'), async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid post ID' });
  await Post.deleteOne({ _id: req.params.id });
  await cache.delPrefix('feed:');
  res.json({ ok: true });
});

router.post('/stories', requireAuth, requirePerm('create_story'), uploadLimiter, idempotency, upload.single('media'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Media required' });
  const caption = String(req.body.caption || '').trim().slice(0, 300);
  const s = await Story.create({ author: req.user.id, caption, media: (await mediaOf([req.file]))[0], visibility: vis(req.body.visibility) });
  await cache.delPrefix('stories');
  req.app.get('io')?.emit('story:new', { id: s.id });
  notify(req.app.get('io'), { audience: s.visibility === 'members' ? 'members' : 'all', type: 'story', title: req.user.name, body: caption || '✨ New story', data: { storyId: s.id, thumb: s.media?.thumb || s.media?.url } });
  res.status(201).json(s);
});

router.delete('/stories/:id', requireAuth, requirePerm('create_story'), async (req, res) => {
  if (!validId(req.params.id)) return res.status(400).json({ error: 'Invalid story ID' });
  await Story.deleteOne({ _id: req.params.id });
  await cache.delPrefix('stories');
  res.json({ ok: true });
});

router.put('/admin-profile', requireAuth, requireAdmin, async (req, res) => {
  const { bio, position, party, constituency, portfolio } = req.body;
  const cleanPortfolio = Array.isArray(portfolio)
    ? portfolio.slice(0, 20).map((w) => ({
        title: String(w.title || '').trim().slice(0, 120),
        description: String(w.description || '').trim().slice(0, 500),
        year: String(w.year || '').trim().slice(0, 20),
      }))
    : [];
  await User.updateOne({ _id: req.user.id }, {
    $set: {
      profile: {
        bio: String(bio || '').trim().slice(0, 2000),
        position: String(position || '').trim().slice(0, 120),
        party: String(party || '').trim().slice(0, 120),
        constituency: String(constituency || '').trim().slice(0, 120),
        portfolio: cleanPortfolio,
      },
    },
  });
  await cache.delPrefix('adminProfile');
  res.json({ ok: true });
});

module.exports = router;

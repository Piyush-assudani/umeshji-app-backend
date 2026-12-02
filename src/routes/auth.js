const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { body, validationResult } = require('express-validator');
const User = require('../models/User');
const AppSettings = require('../models/AppSettings');
const cfg = require('../config');
const { notify } = require('../services/notify');
const { issue, verifyRefresh } = require('../utils/tokens');
const { authLimiter } = require('../middleware/security');
const { requireAuth } = require('../middleware/auth');

const check = (req, res) => {
  const e = validationResult(req);
  if (!e.isEmpty()) { res.status(400).json({ error: e.array()[0].msg }); return false; }
  return true;
};

const consentOf = (req) => ({ acceptedAt: new Date(), policyVersion: cfg.policyVersion, ip: req.ip });
const respond = async (res, user, code = 200) => res.status(code).json({ user: user.toSafe(), ...(await issue(user)) });

router.post('/register', authLimiter,
  body('name').trim().isLength({ min: 2, max: 80 }).withMessage('Name must be 2-80 characters'),
  body('username').trim().isLength({ min: 3, max: 30 }).withMessage('Username must be 3-30 characters')
    .matches(/^[a-zA-Z0-9._]+$/).withMessage('Username can only use letters, numbers, . and _'),
  body('phone').trim().matches(/^[6-9]\d{9}$/).withMessage('Enter a valid 10-digit mobile number'),
  body('city').optional({ checkFalsy: true }).trim().isLength({ max: 80 }),
  body('email').optional({ checkFalsy: true }).isEmail().normalizeEmail().withMessage('Valid email required'),
  body('password').isLength({ min: 8, max: 128 }).withMessage('Password must be at least 8 characters'),
  body('consent').equals('true').withMessage('Consent is required (DPDP Act 2023)'),
  async (req, res) => {
    if (!check(req, res)) return;
    const name = String(req.body.name).trim();
    const rawUsername = req.body.username ? String(req.body.username).trim().toLowerCase() : undefined;
    const rawEmail = req.body.email ? String(req.body.email).trim().toLowerCase() : undefined;
    const phone = String(req.body.phone).trim();
    const city = req.body.city ? String(req.body.city).trim().slice(0, 80) : undefined;
    const lang = req.body.lang === 'hi' ? 'hi' : 'en';

    const taken = await User.findOne({ $or: [
      { username: rawUsername }, { phone }, ...(rawEmail ? [{ email: rawEmail }] : []),
    ] }).select('username email phone').lean();
    if (taken) {
      const what = taken.username === rawUsername ? 'username' : taken.phone === phone ? 'mobile number' : 'email';
      return res.status(409).json({ error: `An account with this ${what} already exists` });
    }

    const deviceId = String(req.headers['x-device-id'] || '').trim().slice(0, 120) || undefined;
    const user = await User.create({
      name,
      username: rawUsername,
      email: rawEmail,
      phone,
      city,
      lang,
      role: 'viewer',
      deviceId,
      consent: consentOf(req),
      passwordHash: await bcrypt.hash(req.body.password, 11),
    });

    const setting = await AppSettings.findOne({ key: 'notifyOnSignup' }).lean();
    if (setting?.value !== false) {
      req.app.get('io')?.to('admin').emit('admin:signup', {
        id: user.id, name: user.name, username: user.username, email: user.email, createdAt: user.createdAt,
      });
    }
    notify(req.app.get('io'), { audience: 'admins', type: 'signup', title: user.name, body: [user.username && `@${user.username}`, user.city].filter(Boolean).join(' · '), data: { userId: user.id } });
    await respond(res, user, 201);
  });

router.post('/login', authLimiter,
  body('password').notEmpty().withMessage('Password is required'),
  async (req, res) => {
    if (!check(req, res)) return;
    const identifier = String(req.body.identifier || req.body.username || req.body.email || '').trim().toLowerCase();
    if (!identifier) return res.status(400).json({ error: 'Username, mobile or email is required' });

    const user = await User.findOne({
      deletedAt: null,
      $or: [{ username: identifier }, { email: identifier }, { phone: identifier }],
    }).select('+passwordHash');

    if (!user?.passwordHash || !(await bcrypt.compare(req.body.password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    if (user.status !== 'active') return res.status(403).json({ error: `Account ${user.status}` });

    const deviceId = String(req.headers['x-device-id'] || '').trim().slice(0, 120);
    if (deviceId && user.deviceId !== deviceId) {
      await User.updateOne({ _id: user._id }, { $set: { deviceId } });
      user.deviceId = deviceId;
    }
    await respond(res, user);
  });

router.post('/refresh', async (req, res) => {
  try {
    const rt = String(req.body.refreshToken || '');
    if (!rt) return res.status(401).json({ error: 'Invalid refresh token' });
    const { sub } = verifyRefresh(rt);
    const user = await User.findById(sub).select('+refreshHash');
    if (!user || user.status !== 'active' || !user.refreshHash ||
        !(await bcrypt.compare(rt.slice(-40), user.refreshHash))) {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }
    await respond(res, user);
  } catch (_) { res.status(401).json({ error: 'Invalid refresh token' }); }
});

router.post('/logout', requireAuth, async (req, res) => {
  await User.updateOne({ _id: req.user.id }, { $unset: { refreshHash: 1 } });
  res.json({ ok: true });
});

module.exports = router;

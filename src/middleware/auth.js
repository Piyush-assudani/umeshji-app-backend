const User = require('../models/User');
const cache = require('../services/cache');
const { getRolePermissions } = require('../services/rbac');
const { verifyAccess } = require('../utils/tokens');

async function loadUser(id) {
  const key = `u:${id}`;
  let u = await cache.get(key);
  if (!u) {
    const doc = await User.findById(id).lean();
    if (!doc || doc.deletedAt) return null;
    const rolePerms = await getRolePermissions(doc.role);
    u = {
      id: String(doc._id),
      role: doc.role,
      status: doc.status,
      permissions: doc.permissions || {},
      rolePerms,
      name: doc.name,
      username: doc.username,
      photoUrl: doc.photoUrl,
      deviceId: doc.deviceId,
    };
    await cache.set(key, u, 20);
  }
  return u;
}
const invalidateUser = (id) => cache.delPrefix(`u:${id}`);

const optionalAuth = async (req, _res, next) => {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) {
    try { req.user = await loadUser(verifyAccess(h.slice(7)).sub); } catch (_) {}
  }
  next();
};

const requireAuth = async (req, res, next) => {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return res.status(401).json({ error: 'Login required' });
  try {
    const u = await loadUser(verifyAccess(h.slice(7)).sub);
    if (!u) return res.status(401).json({ error: 'Invalid session' });
    if (u.status !== 'active') return res.status(403).json({ error: `Account ${u.status}` });
    req.user = u;
    next();
  } catch (_) { res.status(401).json({ error: 'Token expired or invalid' }); }
};

const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Admin only' });

const hasPerm = (u, perm) =>
  u?.role === 'admin' || u?.permissions?.[perm] === true || (u?.rolePerms || []).includes(perm);

const requirePerm = (perm) => (req, res, next) =>
  hasPerm(req.user, perm)
    ? next()
    : res.status(403).json({ error: `Access to ${perm} not approved by admin`, code: 'LOCKED' });

module.exports = { optionalAuth, requireAuth, requireAdmin, requirePerm, hasPerm, loadUser, invalidateUser };

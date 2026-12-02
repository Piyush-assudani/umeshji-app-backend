const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const cfg = require('../config');

const signAccess = (u) => jwt.sign({ sub: u.id, role: u.role }, cfg.accessSecret, { expiresIn: '15m' });
const signRefresh = (u) => jwt.sign({ sub: u.id }, cfg.refreshSecret, { expiresIn: '30d' });
async function issue(user) {
  const refreshToken = signRefresh(user);
  user.refreshHash = await bcrypt.hash(refreshToken.slice(-40), 8);
  await user.save();
  return { accessToken: signAccess(user), refreshToken };
}
module.exports = { signAccess, issue, verifyAccess: (t) => jwt.verify(t, cfg.accessSecret), verifyRefresh: (t) => jwt.verify(t, cfg.refreshSecret) };

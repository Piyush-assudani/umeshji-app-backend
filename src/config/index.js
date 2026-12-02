require('dotenv').config();
const isProd = process.env.NODE_ENV === 'production';
const need = (k, dev) => {
  const v = process.env[k] || (isProd ? null : dev);
  if (!v) throw new Error(`Missing env ${k}`);
  return v;
};
module.exports = {
  isProd,
  port: +process.env.PORT || 4000,
  mongoUri: process.env.MONGO_URI || '',
  redisUrl: process.env.REDIS_URL || '',
  accessSecret: need('JWT_ACCESS_SECRET', 'dev-access-secret'),
  refreshSecret: need('JWT_REFRESH_SECRET', 'dev-refresh-secret'),
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@umedji.app').toLowerCase(),
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  corsOrigins: (process.env.CORS_ORIGINS || '*').split(','),
  baseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:4000',
  // Internal/developer accounts that never appear in member lists or counts
  hiddenUsernames: (process.env.HIDDEN_USERNAMES || 'piyushassudani').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  policyVersion: process.env.POLICY_VERSION || '1.0',
  grievance: {
    name: process.env.GRIEVANCE_NAME || 'Grievance Officer',
    email: process.env.GRIEVANCE_EMAIL || 'grievance@example.com',
    phone: process.env.GRIEVANCE_PHONE || '',
    address: process.env.GRIEVANCE_ADDRESS || '',
  },
};

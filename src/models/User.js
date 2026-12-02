const { Schema, model } = require('mongoose');

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  username: { type: String, unique: true, sparse: true, lowercase: true, trim: true, maxlength: 50 },
  email: { type: String, unique: true, sparse: true, lowercase: true, trim: true, maxlength: 120 },
  phone: { type: String, unique: true, sparse: true, trim: true, maxlength: 15 },
  city: { type: String, trim: true, maxlength: 80 },
  lang: { type: String, enum: ['en', 'hi'], default: 'en' },
  passwordHash: { type: String, select: false },
  photoUrl: String,
  role: { type: String, default: 'viewer', index: true },
  // active = can view public content; blocked = temporarily locked; banned = permanent
  status: { type: String, enum: ['active', 'blocked', 'banned'], default: 'active', index: true },
  // Admin-assigned granular permissions. Default: view-only.
  permissions: {
    chat: { type: Boolean, default: false },
    group: { type: Boolean, default: false },
    comment: { type: Boolean, default: true },
    create_post: { type: Boolean, default: false },
    create_story: { type: Boolean, default: false },
    manage_users: { type: Boolean, default: false },
    manage_visits: { type: Boolean, default: false },
    view_reports: { type: Boolean, default: false },
  },
  accessRequested: { type: Boolean, default: false, index: true },
  deviceId: { type: String, index: true },
  // Admin public profile
  profile: {
    bio: String, position: String, party: String, constituency: String,
    portfolio: [{ title: String, description: String, year: String }],
    coverUrl: String,
  },
  // DPDP consent record
  consent: {
    acceptedAt: Date, policyVersion: String, ip: String,
    marketing: { type: Boolean, default: false },
  },
  refreshHash: { type: String, select: false },
  fcmToken: String,
  notifSeenAt: { type: Date, default: () => new Date(0) },
  deletedAt: { type: Date, index: true },
}, { timestamps: true });

userSchema.index({ deletedAt: 1, role: 1, accessRequested: -1, createdAt: -1 });

userSchema.methods.toSafe = function () {
  const o = this.toObject();
  delete o.passwordHash; delete o.refreshHash; delete o.__v;
  return o;
};

module.exports = model('User', userSchema);

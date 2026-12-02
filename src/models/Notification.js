const { Schema, model } = require('mongoose');
// In-app notification. audience: all | members | admins | user (then `user` is set)
const schema = new Schema({
  audience: { type: String, enum: ['all', 'members', 'admins', 'user'], required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User' },
  type: { type: String, maxlength: 30 }, // post | story | broadcast | approved | signup | request | report
  title: { type: String, maxlength: 140 },
  body: { type: String, maxlength: 500 },
  data: { type: Schema.Types.Mixed },
}, { timestamps: true });
schema.index({ audience: 1, createdAt: -1 });
schema.index({ user: 1, createdAt: -1 });
// Keep 60 days of notifications
schema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 3600 });
module.exports = model('Notification', schema);

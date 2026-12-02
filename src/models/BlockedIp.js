const { Schema, model } = require('mongoose');

const blockedIpSchema = new Schema({
  ip: { type: String, required: true, unique: true, trim: true },
  reason: { type: String, default: 'Abuse / manual block' },
  blockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  expiresAt: { type: Date, index: { expires: 0 } },
}, { timestamps: true });

module.exports = model('BlockedIp', blockedIpSchema);

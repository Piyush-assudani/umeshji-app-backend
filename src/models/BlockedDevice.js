const { Schema, model } = require('mongoose');

const blockedDeviceSchema = new Schema({
  deviceId: { type: String, required: true, unique: true, trim: true },
  reason: { type: String, default: 'Blocked by admin' },
  userId: { type: Schema.Types.ObjectId, ref: 'User' },
  blockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = model('BlockedDevice', blockedDeviceSchema);

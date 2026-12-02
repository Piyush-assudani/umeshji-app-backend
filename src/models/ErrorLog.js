const { Schema, model } = require('mongoose');

const errorLogSchema = new Schema({
  reqId: String,
  method: String,
  path: String,
  status: Number,
  message: String,
  stack: String,
  userId: String,
  ip: String,
  expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 3600 * 1000), index: { expires: 0 } },
}, { timestamps: true });

module.exports = model('ErrorLog', errorLogSchema);

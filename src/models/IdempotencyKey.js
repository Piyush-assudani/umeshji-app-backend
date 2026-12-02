const { Schema, model } = require('mongoose');

const idempotencyKeySchema = new Schema({
  key: { type: String, required: true, unique: true },
  userId: { type: String, default: 'anon' },
  status: { type: Number, required: true },
  body: { type: Schema.Types.Mixed },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 3600 * 1000), index: { expires: 0 } },
}, { timestamps: true });

module.exports = model('IdempotencyKey', idempotencyKeySchema);

const { Schema, model } = require('mongoose');
// Server only ever sees ciphertext (E2EE).
const msgSchema = new Schema({
  from: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  to: { type: Schema.Types.ObjectId, ref: 'User' },  // null when group
  isGroup: { type: Boolean, default: false },
  ciphertext: { type: String, required: true, maxlength: 20000 },
  nonce: { type: String, required: true },
  readAt: Date,
}, { timestamps: true });
msgSchema.index({ isGroup: 1, createdAt: -1 });
msgSchema.index({ from: 1, to: 1, createdAt: -1 });
module.exports = model('Message', msgSchema);

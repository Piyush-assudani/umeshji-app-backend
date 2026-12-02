const { Schema, model } = require('mongoose');
const s = new Schema({
  actor: { type: Schema.Types.ObjectId, ref: 'User' },
  action: String, target: String, meta: Object,
}, { timestamps: true });
module.exports = model('AuditLog', s);

const { Schema, model } = require('mongoose');

const roleSchema = new Schema({
  name: { type: String, required: true, unique: true, lowercase: true, trim: true },
  description: { type: String, default: '' },
  isSystem: { type: Boolean, default: false },
}, { timestamps: true });

module.exports = model('Role', roleSchema);

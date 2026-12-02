const { Schema, model } = require('mongoose');

const permissionSchema = new Schema({
  key: { type: String, required: true, unique: true, lowercase: true, trim: true },
  description: { type: String, default: '' },
}, { timestamps: true });

module.exports = model('Permission', permissionSchema);

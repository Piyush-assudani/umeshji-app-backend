const { Schema, model } = require('mongoose');
module.exports = model('DeletionRequest', new Schema({
  email: { type: String, required: true, lowercase: true, trim: true }, reason: String,
  status: { type: String, enum: ['open', 'done'], default: 'open' },
}, { timestamps: true }));

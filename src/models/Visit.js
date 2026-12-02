const { Schema, model } = require('mongoose');
// Admin-only CRM: offline visitors / meetings / grievances
const visitSchema = new Schema({
  visitorName: { type: String, required: true, trim: true },
  phone: String, village: String,
  type: { type: String, enum: ['visit', 'meeting', 'grievance', 'call', 'event'], default: 'visit' },
  purpose: { type: String, required: true },
  notes: String,
  date: { type: Date, default: Date.now, index: true },
  followUpStatus: { type: String, enum: ['none', 'pending', 'in_progress', 'done'], default: 'none', index: true },
  followUpDate: Date,
  tags: [String],
}, { timestamps: true });
visitSchema.index({ visitorName: 'text', purpose: 'text', village: 'text' });
module.exports = model('Visit', visitSchema);

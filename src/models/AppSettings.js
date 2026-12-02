const { Schema, model } = require('mongoose');

const appSettingsSchema = new Schema({
  key: { type: String, required: true, unique: true },
  value: { type: Schema.Types.Mixed, required: true },
}, { timestamps: true });

module.exports = model('AppSettings', appSettingsSchema);

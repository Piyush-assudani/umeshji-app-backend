const { Schema, model } = require('mongoose');
// Community group message (WhatsApp-style). Encrypted in transit (TLS) and stored server side.
const mediaSchema = new Schema({
  url: String, thumb: String, name: String, mime: String, size: Number,
}, { _id: false });
const msgSchema = new Schema({
  from: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  isGroup: { type: Boolean, default: true },
  type: { type: String, enum: ['text', 'image', 'video', 'audio', 'document'], default: 'text' },
  text: { type: String, maxlength: 4000 },
  media: mediaSchema,
  replyTo: {
    id: { type: Schema.Types.ObjectId },
    name: String, type: { type: String }, text: String,
  },
  reactions: [{ _id: false, user: { type: Schema.Types.ObjectId, ref: 'User' }, emoji: { type: String, maxlength: 16 } }],
  clientId: { type: String, maxlength: 64 },
  deletedAt: Date,
}, { timestamps: true });
msgSchema.index({ isGroup: 1, createdAt: -1 });
module.exports = model('Message', msgSchema);

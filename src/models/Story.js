const { Schema, model } = require('mongoose');
const storySchema = new Schema({
  author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  media: { url: String, thumb: String, type: { type: String, enum: ['image', 'video'] } },
  caption: String,
  visibility: { type: String, enum: ['public', 'members'], default: 'public' },
  viewers: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  // MongoDB TTL index: story auto-deletes after 24h
  expiresAt: { type: Date, default: () => new Date(Date.now() + 24 * 3600 * 1000), index: { expires: 0 } },
}, { timestamps: true });
module.exports = model('Story', storySchema);

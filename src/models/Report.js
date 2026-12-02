const { Schema, model } = require('mongoose');
const s = new Schema({
  reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  targetType: { type: String, enum: ['post', 'comment', 'message', 'user'], required: true },
  targetId: { type: String, required: true },   // post id / comment id / message id / user id
  postId: String,                               // for comments
  reason: { type: String, enum: ['spam', 'abuse', 'hate', 'misinformation', 'illegal', 'other'], default: 'other' },
  details: { type: String, maxlength: 500 },
  status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open', index: true },
}, { timestamps: true });
module.exports = model('Report', s);

const { Schema, model } = require('mongoose');
const postSchema = new Schema({
  author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  caption: { type: String, maxlength: 3000 },
  media: [{ url: String, thumb: String, type: { type: String, enum: ['image', 'video'] } }],
  // public = every signed-in user; members = approved community members only
  visibility: { type: String, enum: ['public', 'members'], default: 'public' },
  likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  likeCount: { type: Number, default: 0 },
  commentsOff: { type: Boolean, default: false },
  comments: [{
    user: { type: Schema.Types.ObjectId, ref: 'User' },
    name: String, text: { type: String, maxlength: 500 }, at: { type: Date, default: Date.now },
    parent: { type: Schema.Types.ObjectId }, // reply to another comment
    hidden: { type: Boolean, default: false }, // hidden by moderator: only author + moderators see it
    likes: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  }],
}, { timestamps: true });
postSchema.index({ visibility: 1, createdAt: -1 });
postSchema.index({ createdAt: -1 });
module.exports = model('Post', postSchema);

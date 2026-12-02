// Automated JSON database backup with 7-day retention
require('dotenv').config();
const fs = require('fs/promises');
const path = require('path');
const { connectDb } = require('../src/config/db');
const User = require('../src/models/User');
const Post = require('../src/models/Post');
const Story = require('../src/models/Story');
const Visit = require('../src/models/Visit');
const Message = require('../src/models/Message');

(async () => {
  await connectDb();
  const dir = path.join(__dirname, '../backups');
  await fs.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const [users, posts, stories, visits, messages] = await Promise.all([
    User.find().select('-passwordHash -refreshHash').lean(),
    Post.find().lean(),
    Story.find().lean(),
    Visit.find().lean(),
    Message.find().lean(),
  ]);
  const out = path.join(dir, `backup-${stamp}.json`);
  await fs.writeFile(out, JSON.stringify({ createdAt: new Date(), users, posts, stories, visits, messages }));
  // Prune backups older than 7 days
  const files = await fs.readdir(dir);
  const cutoff = Date.now() - 7 * 24 * 3600 * 1000;
  for (const f of files) {
    if (!f.startsWith('backup-')) continue;
    const st = await fs.stat(path.join(dir, f));
    if (st.mtimeMs < cutoff) await fs.unlink(path.join(dir, f));
  }
  console.log('Backup written:', out);
  process.exit(0);
})();

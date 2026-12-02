// Adds polished demo content so the app looks alive on first launch:
// leader profile (if empty), 4 posts, a story, 4 demo members and a community conversation with reactions.
//   node scripts/demo-content.js           -> add (safe to run once; skips if already added)
//   node scripts/demo-content.js --remove  -> remove everything this script added
require('dotenv').config();
const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const sharp = require('sharp');
const { connectDb } = require('../src/config/db');
const { ensureRbacAndAdmins } = require('../src/services/rbac');
const cfg = require('../src/config');
const cache = require('../src/services/cache');
const User = require('../src/models/User');
const Post = require('../src/models/Post');
const Story = require('../src/models/Story');
const Message = require('../src/models/Message');
const AppSettings = require('../src/models/AppSettings');
const Notification = require('../src/models/Notification');

const UP = path.join(__dirname, '../uploads');
const POSTER = path.join(__dirname, 'assets/leader-poster.jpg');
const FACE = path.join(__dirname, 'assets/leader-face.jpg');
const KEY = 'demoContent';

async function saveImage(input) {
  const id = crypto.randomBytes(16).toString('hex');
  const img = sharp(input).rotate();
  await img.clone().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toFile(path.join(UP, `${id}.webp`));
  await img.clone().resize({ width: 480, height: 480, fit: 'inside' }).webp({ quality: 70 }).toFile(path.join(UP, `${id}_t.webp`));
  return { url: `${cfg.baseUrl}/uploads/${id}.webp`, thumb: `${cfg.baseUrl}/uploads/${id}_t.webp`, type: 'image' };
}

// Branded "impact card" (1080x1350) rendered from SVG
const x = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function card({ kicker, big, line1, line2, from, to }) {
  [kicker, big, line1, line2] = [kicker, big, line1, line2].map(x);
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>
    <radialGradient id="r" cx="0.85" cy="0.1" r="0.7"><stop offset="0" stop-color="#ffffff" stop-opacity="0.28"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="1080" height="1350" fill="url(#g)"/>
  <rect width="1080" height="1350" fill="url(#r)"/>
  <circle cx="930" cy="1180" r="260" fill="#ffffff" opacity="0.06"/>
  <circle cx="120" cy="240" r="140" fill="#ffffff" opacity="0.05"/>
  <rect x="90" y="120" width="230" height="56" rx="28" fill="#ffffff" opacity="0.18"/>
  <text x="205" y="158" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="26" font-weight="700" letter-spacing="3" fill="#fff">${kicker}</text>
  <text x="90" y="640" font-family="Helvetica, Arial, sans-serif" font-size="260" font-weight="800" fill="#fff" letter-spacing="-8">${big}</text>
  <text x="96" y="760" font-family="Helvetica, Arial, sans-serif" font-size="64" font-weight="700" fill="#fff">${line1}</text>
  <text x="96" y="840" font-family="Helvetica, Arial, sans-serif" font-size="40" font-weight="500" fill="#fff" opacity="0.88">${line2}</text>
  <rect x="96" y="1150" width="120" height="8" rx="4" fill="#FF9933"/><rect x="226" y="1150" width="120" height="8" rx="4" fill="#ffffff"/><rect x="356" y="1150" width="120" height="8" rx="4" fill="#138808"/>
  <text x="96" y="1230" font-family="Helvetica, Arial, sans-serif" font-size="34" font-weight="700" fill="#fff">UMESH SONI</text>
  <text x="96" y="1272" font-family="Helvetica, Arial, sans-serif" font-size="26" font-weight="500" fill="#fff" opacity="0.8">Official Community</text>
</svg>`);
}

const ago = (h) => new Date(Date.now() - h * 3600 * 1000);

async function add() {
  if (await AppSettings.findOne({ key: KEY })) { console.log('Demo content already added. Run with --remove first to re-add.'); return; }
  await fs.mkdir(UP, { recursive: true });
  const leader = await User.findOne({ role: 'admin', username: { $nin: cfg.hiddenUsernames } }).sort({ createdAt: 1 });
  if (!leader) throw new Error('No admin account found. Run "npm run seed" first.');

  if (!leader.profile?.bio) {
    leader.profile = {
      position: 'जिला संयोजक · District Convenor',
      party: 'Jan Seva',
      constituency: 'Ajmer, Rajasthan',
      bio: 'जनसेवा ही मेरा संकल्प है। पिछले 20 वर्षों से अजमेर ज़िले के गाँव-गाँव में शिक्षा, स्वच्छ पानी और युवाओं के रोज़गार के लिए काम कर रहा हूँ।\n\nServing the people of Ajmer district for two decades — education, clean drinking water and jobs for our youth.',
      portfolio: [
        { title: 'Har Ghar Jal — 42 villages', description: 'Piped drinking water connected to 42 villages across the district.', year: '2024' },
        { title: 'Yuva Skill Centres', description: '6 skill centres opened; 3,000+ youth trained in IT, tailoring and electrical work.', year: '2023' },
        { title: 'Beti Padhao Scholarships', description: '1,200 scholarships for girls in government schools.', year: '2022' },
        { title: 'Covid Seva Kendra', description: 'Oxygen, medicines and ration kits delivered to 15,000 families.', year: '2021' },
      ],
    };
  }
  if (!leader.photoUrl) leader.photoUrl = (await saveImage(FACE)).url;
  await leader.save();

  // Demo members (cannot sign in: random password nobody knows)
  const people = [
    { name: 'Ramesh Kumar', username: 'demo.ramesh', city: 'Ajmer' },
    { name: 'Sunita Sharma', username: 'demo.sunita', city: 'Pushkar' },
    { name: 'Vikram Singh Rathore', username: 'demo.vikram', city: 'Kishangarh' },
    { name: 'Pooja Meena', username: 'demo.pooja', city: 'Beawar' },
  ];
  const hash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 11);
  const members = [];
  for (const p of people) {
    members.push(await User.create({
      ...p, role: 'member', status: 'active', passwordHash: hash,
      permissions: { group: true, comment: true },
      consent: { acceptedAt: new Date(), policyVersion: cfg.policyVersion },
    }));
  }
  const [ramesh, sunita, vikram, pooja] = members;

  const water = await saveImage(card({ kicker: 'HAR GHAR JAL', big: '42', line1: 'villages now have', line2: 'clean piped drinking water', from: '#0A84FF', to: '#0047AB' }));
  const youth = await saveImage(card({ kicker: 'YUVA SKILL', big: '3,000+', line1: 'youth trained & placed', line2: 'across 6 skill centres', from: '#FF9A3D', to: '#C2410C' }));
  const poster = await saveImage(POSTER);

  const c = (u, text, h) => ({ user: u._id, name: u.name, text, at: ago(h) });
  const posts = await Post.insertMany([
    {
      author: leader._id, media: [poster], visibility: 'public', createdAt: ago(2), updatedAt: ago(2),
      caption: 'नमस्ते अजमेर! 🙏\nआप सबके प्यार और आशीर्वाद के लिए दिल से धन्यवाद। आज से यह ऐप हमारा अपना परिवार है — यहाँ आपको हर अपडेट, हर कार्यक्रम और सीधा संवाद मिलेगा।\n\nजनसेवा ही मेरा संकल्प है। 🇮🇳',
      likes: members.map((m) => m._id), likeCount: 4,
      comments: [c(ramesh, 'बहुत बढ़िया पहल भाई साहब! 🙏', 1.6), c(sunita, 'Congratulations ji, app is very nice 👏', 1.2), c(pooja, 'जय हो 🚩', 0.8)],
    },
    {
      author: leader._id, media: [water], visibility: 'public', createdAt: ago(26), updatedAt: ago(26),
      caption: 'Har Ghar Jal 💧\n42 villages of our district now have clean piped drinking water at home. Next target: 60 villages by March. Thank you to every sarpanch and volunteer who made this possible.',
      likes: [ramesh._id, vikram._id, pooja._id], likeCount: 3,
      comments: [c(vikram, 'Kishangarh mein bhi pipeline ka kaam shuru ho gaya hai, dhanyavaad 🙏', 20)],
    },
    {
      author: leader._id, media: [youth], visibility: 'public', createdAt: ago(52), updatedAt: ago(52),
      caption: 'युवा ही देश की ताक़त हैं 💪\nहमारे 6 Skill Centres से अब तक 3,000+ युवाओं को ट्रेनिंग और रोज़गार मिला है। नया बैच 15 तारीख़ से शुरू — रजिस्ट्रेशन के लिए नज़दीकी केंद्र पर संपर्क करें।',
      likes: [sunita._id, pooja._id], likeCount: 2,
      comments: [c(pooja, 'Beawar centre ka address bata dijiye please', 48)],
    },
    {
      author: leader._id, media: [], visibility: 'members', createdAt: ago(5), updatedAt: ago(5),
      caption: '📌 सदस्यों के लिए सूचना\nइस रविवार सुबह 11 बजे पार्टी कार्यालय, अजमेर में ज़िला स्तरीय बैठक है। सभी वार्ड प्रभारी अपनी रिपोर्ट के साथ आएँ। कृपया ग्रुप में अपनी उपस्थिति कन्फ़र्म करें।',
      likes: [ramesh._id, vikram._id], likeCount: 2,
      comments: [c(ramesh, 'Ward 12 ki report ready hai ✅', 4)],
    },
  ]);

  const story = await Story.create({ author: leader._id, media: poster, caption: 'आज पुष्कर में जनसंवाद 🙏', visibility: 'public', createdAt: ago(3) });

  const L = leader._id;
  const convo = [
    [L, 'सभी साथियों का समुदाय ग्रुप में हार्दिक स्वागत है 🙏 यहाँ हम सीधे जुड़े रहेंगे — कोई भी समस्या या सुझाव बेझिझक लिखें।', 30, [[ramesh, '🙏'], [sunita, '❤️'], [vikram, '🙏'], [pooja, '👍']]],
    [ramesh, 'Dhanyavaad bhai sahab! Bahut accha kiya ye group banake 👏', 29.8, [[sunita, '👍']]],
    [sunita, 'पुष्कर में महिला स्वयं सहायता समूह की मीटिंग अगले हफ़्ते रखी है, आप आ सकें तो बहुत अच्छा रहेगा।', 29.5, []],
    [L, 'ज़रूर सुनीता जी, तारीख़ फ़ाइनल करके बता दीजिए। मैं समय निकालूँगा।', 29.2, [[sunita, '🙏']], 2],
    [vikram, 'Kishangarh ward 7 mein street lights ka kaam pending hai, photo bhej raha hoon', 6, []],
    [pooja, 'रविवार की मीटिंग में मैं आऊँगी ✅', 4.5, [[L, '👍']]],
    [ramesh, 'Main bhi aa raha hoon, ward 12 ki report saath laaunga ✅', 4.2, [[L, '👍'], [vikram, '👍']]],
    [L, 'बहुत बढ़िया! रविवार 11 बजे मिलते हैं। चाय-नाश्ते की व्यवस्था रहेगी ☕', 4, [[ramesh, '😂'], [pooja, '❤️'], [vikram, '🙏']]],
  ];
  const msgIds = [];
  const created = [];
  for (const [who, text, h, reacts, replyIdx] of convo) {
    const from = who._id || who;
    const reply = replyIdx !== undefined ? created[replyIdx] : null;
    const m = await Message.create({
      from, type: 'text', text, createdAt: ago(h), updatedAt: ago(h),
      reactions: reacts.map(([u, e]) => ({ user: u._id || u, emoji: e })),
      replyTo: reply ? { id: reply._id, name: reply.fromName, type: 'text', text: reply.text } : undefined,
    });
    created.push({ _id: m._id, text, fromName: from.equals(L) ? leader.name : members.find((x) => x._id.equals(from)).name });
    msgIds.push(m._id);
  }
  // A photo from the ground
  const photoMsg = await Message.create({ from: vikram._id, type: 'image', media: { ...poster, name: 'ward7.webp', mime: 'image/webp' }, createdAt: ago(5.9), updatedAt: ago(5.9), reactions: [{ user: L, emoji: '👍' }] });
  msgIds.push(photoMsg._id);
  await AppSettings.updateOne({ key: 'groupPinned' }, { $set: { value: { id: msgIds[0], name: leader.name, type: 'text', text: convo[0][1] } } }, { upsert: true });

  const notifs = await Notification.insertMany(posts.map((p) => ({
    audience: p.visibility === 'members' ? 'members' : 'all', type: 'post', title: leader.name,
    body: (p.caption || '').split('\n')[0].slice(0, 160), data: { postId: p._id, thumb: p.media?.[0]?.thumb },
    createdAt: p.createdAt, updatedAt: p.createdAt,
  })));
  await AppSettings.create({ key: KEY, value: { notifications: notifs.map((n) => n._id), posts: posts.map((p) => p._id), stories: [story._id], messages: msgIds, users: members.map((m) => m._id) } });
  await cache.delPrefix('');
  console.log(`Added: ${posts.length} posts, 1 story, ${members.length} demo members, ${msgIds.length} group messages.`);
}

async function remove() {
  const row = await AppSettings.findOne({ key: KEY }).lean();
  if (!row) { console.log('No demo content found.'); return; }
  const v = row.value;
  await Promise.all([
    Post.deleteMany({ _id: { $in: v.posts } }),
    Notification.deleteMany({ _id: { $in: v.notifications || [] } }),
    Story.deleteMany({ _id: { $in: v.stories } }),
    Message.deleteMany({ _id: { $in: v.messages } }),
    User.deleteMany({ _id: { $in: v.users } }),
    AppSettings.deleteOne({ key: KEY }),
    AppSettings.deleteOne({ key: 'groupPinned', 'value.id': { $in: v.messages } }),
  ]);
  await cache.delPrefix('');
  console.log('Demo content removed.');
}

module.exports = { add, remove };

if (require.main === module) (async () => {
  await connectDb();
  await ensureRbacAndAdmins();
  await (process.argv.includes('--remove') ? remove() : add());
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// Publishes starter content to the LIVE app through its public API (no database access needed):
// leader profile + photo, 2 home posts and 1 community group message.
// Asks for the admin password at runtime (never stored).   Usage: node scripts/publish-live.js
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { io } = require('socket.io-client');

const BASE = process.env.API || 'https://umeshji.piyushassudani.in';
const A = (f) => path.join(__dirname, 'assets', f);

function ask(q, hidden = false) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(q)) rl.output.write(s); };
    rl.question(q, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}

async function api(method, p, token, body, isForm) {
  const r = await fetch(BASE + '/api' + p, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(isForm ? {} : body ? { 'Content-Type': 'application/json' } : {}) },
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${data.error || ''}`);
  return data;
}

const file = (f, name, type) => new Blob([fs.readFileSync(A(f))], { type });

(async () => {
  const user = process.env.ADMIN_USER || (await ask('Admin username [umeshsoni]: ')) || 'umeshsoni';
  const password = process.env.ADMIN_PASSWORD || await ask('Admin password: ', true);
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: user, password }) });
  const auth = await login.json();
  if (!login.ok) throw new Error('Login failed: ' + (auth.error || login.status));
  const T = auth.accessToken;
  console.log('✓ Signed in as', auth.user.name);

  // 1) Leader profile + photo
  await api('PUT', '/admin-profile', T, {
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
  });
  const photo = new FormData();
  photo.append('photo', file('leader-face.jpg', 'leader.jpg', 'image/jpeg'), 'leader.jpg');
  await api('POST', '/me/photo', T, photo, true);
  console.log('✓ Leader profile + photo updated');

  // 2) Two home posts
  const p1 = new FormData();
  p1.append('caption', 'नमस्ते अजमेर! 🙏\nआप सबके प्यार और आशीर्वाद के लिए दिल से धन्यवाद। आज से यह ऐप हमारा अपना परिवार है — यहाँ आपको हर अपडेट, हर कार्यक्रम और सीधा संवाद मिलेगा।\n\nजनसेवा ही मेरा संकल्प है। 🇮🇳');
  p1.append('visibility', 'public');
  p1.append('media', file('leader-poster.jpg', 'poster.jpg', 'image/jpeg'), 'poster.jpg');
  await api('POST', '/posts', T, p1, true);
  const p2 = new FormData();
  p2.append('caption', 'Har Ghar Jal 💧\nहमारे ज़िले के 42 गाँवों में अब घर-घर साफ़ पीने का पानी पहुँच रहा है। अगला लक्ष्य: मार्च तक 60 गाँव। हर सरपंच और कार्यकर्ता का धन्यवाद! 🙏');
  p2.append('visibility', 'public');
  p2.append('media', file('water-card.jpg', 'har-ghar-jal.jpg', 'image/jpeg'), 'har-ghar-jal.jpg');
  await api('POST', '/posts', T, p2, true);
  console.log('✓ 2 posts published');

  // 3) Community group welcome message (pinned)
  const s = io(BASE, { transports: ['websocket'], auth: { token: T }, forceNew: true });
  await new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); });
  const msg = await new Promise((res) => s.emit('group:send', { type: 'text', text: 'सभी साथियों का समुदाय ग्रुप में हार्दिक स्वागत है 🙏 यहाँ हम सीधे जुड़े रहेंगे — कोई भी समस्या या सुझाव बेझिझक लिखें। जय हिंद! 🇮🇳' }, res));
  s.close();
  if (msg?.error) throw new Error('Group message failed: ' + msg.error);
  await api('POST', `/chat/group/${msg.id}/pin`, T);
  console.log('✓ Community message sent and pinned');
  console.log('\nAll done 🎉');
  process.exit(0);
})().catch((e) => { console.error('✗', e.message); process.exit(1); });

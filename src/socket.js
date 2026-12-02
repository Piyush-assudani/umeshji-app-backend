const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const { createRedis } = require('./config/redis');
const mongoose = require('mongoose');
const cfg = require('./config');
const Message = require('./models/Message');
const AppSettings = require('./models/AppSettings');
const cache = require('./services/cache');
const { verifyAccess } = require('./utils/tokens');
const { loadUser, hasPerm } = require('./middleware/auth');

const TYPES = ['text', 'image', 'video', 'audio', 'document'];
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined);

module.exports = function attach(server) {
  const io = new Server(server, {
    transports: ['websocket'],
    cors: { origin: true, credentials: true },
    maxHttpBufferSize: 64 * 1024,
    pingInterval: 25000,
    pingTimeout: 20000,
  });
  const pub = createRedis();
  if (pub) io.adapter(createAdapter(pub, pub.duplicate()));

  io.use(async (socket, next) => {
    try {
      const u = await loadUser(verifyAccess(socket.handshake.auth?.token).sub);
      if (!u || u.status !== 'active') return next(new Error('unauthorized'));
      socket.user = u;
      next();
    } catch (_) { next(new Error('unauthorized')); }
  });

  const allow = (s) => {
    const now = Date.now();
    s._w = (s._w || []).filter((t) => now - t < 10000);
    if (s._w.length >= 30) return false;
    s._w.push(now);
    return true;
  };

  io.on('connection', async (socket) => {
    const u = socket.user;
    socket.join(`user:${u.id}`);
    socket.join('users');
    if (u.role === 'admin') socket.join('admin');
    if (hasPerm(u, 'group')) socket.join('group');

    const fresh = async () => { const f = await loadUser(u.id); return f && f.status === 'active' ? f : null; };

    socket.on('group:send', async (p = {}, ack) => {
      try {
        if (!allow(socket)) return ack?.({ error: 'rate_limited' });
        const me = await fresh();
        if (!me || !hasPerm(me, 'group')) return ack?.({ error: 'locked' });
        if (me.role !== 'admin') {
          let only = await cache.get('group:adminsOnly');
          if (only === null) {
            only = (await AppSettings.findOne({ key: 'groupAdminsOnly' }).lean())?.value === true;
            await cache.set('group:adminsOnly', only, 15);
          }
          if (only) return ack?.({ error: 'admins_only' });
        }
        const type = TYPES.includes(p.type) ? p.type : 'text';
        const text = str(p.text, 4000)?.trim();
        let media;
        if (type !== 'text') {
          const url = str(p.media?.url, 500);
          // Only accept attachments that were uploaded to this server
          if (!url || !url.startsWith(`${cfg.baseUrl}/uploads/`)) return ack?.({ error: 'bad_media' });
          media = {
            url,
            thumb: str(p.media.thumb, 500)?.startsWith(`${cfg.baseUrl}/uploads/`) ? p.media.thumb : undefined,
            name: str(p.media.name, 120), mime: str(p.media.mime, 100), size: Number(p.media.size) || undefined,
          };
        } else if (!text) return ack?.({ error: 'empty' });

        let replyTo;
        if (p.replyTo && mongoose.Types.ObjectId.isValid(p.replyTo)) {
          const r = await Message.findById(p.replyTo).select('type text from deletedAt').populate('from', 'name').lean();
          if (r && !r.deletedAt) replyTo = { id: r._id, name: r.from?.name, type: r.type, text: (r.text || '').slice(0, 200) };
        }
        const m = await Message.create({ from: me.id, type, text, media, replyTo, clientId: str(p.clientId, 64) });
        const out = { ...m.toObject(), from: { _id: me.id, name: me.name, photoUrl: me.photoUrl, role: me.role } };
        delete out.isGroup; delete out.__v;
        io.to('group').emit('group:new', out);
        ack?.({ ok: true, id: m.id });
      } catch (_) { ack?.({ error: 'server' }); }
    });

    // WhatsApp-style reaction: one emoji per user per message; same emoji again removes it
    socket.on('group:react', async ({ id, emoji } = {}, ack) => {
      try {
        if (!allow(socket)) return ack?.({ error: 'rate_limited' });
        const me = await fresh();
        if (!me || !hasPerm(me, 'group')) return ack?.({ error: 'locked' });
        if (!mongoose.Types.ObjectId.isValid(id) || typeof emoji !== 'string' || !emoji || emoji.length > 16) return ack?.({ error: 'bad_payload' });
        const m = await Message.findOne({ _id: id, deletedAt: null }).select('reactions');
        if (!m) return ack?.({ error: 'not_found' });
        const mine = m.reactions.find((r) => String(r.user) === me.id);
        m.reactions = m.reactions.filter((r) => String(r.user) !== me.id);
        if (!mine || mine.emoji !== emoji) m.reactions.push({ user: me.id, emoji });
        await m.save();
        io.to('group').emit('group:reaction', { id, reactions: m.reactions });
        ack?.({ ok: true });
      } catch (_) { ack?.({ error: 'server' }); }
    });

    socket.on('group:typing', () => {
      if (hasPerm(u, 'group')) socket.to('group').emit('group:typing', { id: u.id, name: u.name });
    });
  });
  return io;
};

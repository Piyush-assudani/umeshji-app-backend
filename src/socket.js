const { Server } = require('socket.io');
const { createAdapter } = require('@socket.io/redis-adapter');
const { createRedis } = require('./config/redis');
const Message = require('./models/Message');
const User = require('./models/User');
const { verifyAccess } = require('./utils/tokens');
const { loadUser, hasPerm } = require('./middleware/auth');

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
    if (u.role === 'admin') socket.join('admin');
    if (hasPerm(u, 'group')) socket.join('group');

    const fresh = async () => { const f = await loadUser(u.id); return f && f.status === 'active' ? f : null; };

    socket.on('dm:send', async ({ to, ciphertext, nonce }, ack) => {
      try {
        if (!allow(socket)) return ack?.({ error: 'rate_limited' });
        const me = await fresh();
        if (!me || !hasPerm(me, 'chat')) return ack?.({ error: 'locked' });
        if (typeof ciphertext !== 'string' || typeof nonce !== 'string') return ack?.({ error: 'bad_payload' });
        let peer = to;
        if (me.role !== 'admin') peer = (await User.findOne({ role: 'admin' }).sort({ createdAt: 1 }).select('_id'))?.id;
        const target = await User.findById(peer).select('role permissions status');
        if (!target || (me.role === 'admin' && !target.permissions?.chat)) return ack?.({ error: 'peer_locked' });
        const m = await Message.create({ from: me.id, to: peer, ciphertext, nonce });
        const out = m.toObject();
        io.to(`user:${peer}`).to(`user:${me.id}`).emit('dm:new', out);
        ack?.({ ok: true, id: m.id });
      } catch (_) { ack?.({ error: 'server' }); }
    });

    socket.on('group:send', async ({ ciphertext, nonce }, ack) => {
      try {
        if (!allow(socket)) return ack?.({ error: 'rate_limited' });
        const me = await fresh();
        if (!me || !hasPerm(me, 'group')) return ack?.({ error: 'locked' });
        if (typeof ciphertext !== 'string' || typeof nonce !== 'string') return ack?.({ error: 'bad_payload' });
        const m = await Message.create({ from: me.id, isGroup: true, ciphertext, nonce });
        io.to('group').emit('group:new', { ...m.toObject(), from: { _id: me.id, name: me.name } });
        ack?.({ ok: true, id: m.id });
      } catch (_) { ack?.({ error: 'server' }); }
    });

    socket.on('typing', ({ to }) => { if (to) io.to(`user:${to}`).emit('typing', { from: u.id }); });
    socket.on('disconnect', () => {});
  });
  return io;
};

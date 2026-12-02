const Notification = require('../models/Notification');

/** Store a notification and push it live to the right sockets. Never throws. */
async function notify(io, { audience, user, type, title, body, data }) {
  try {
    const n = await Notification.create({ audience, user, type, title: String(title || '').slice(0, 140), body: String(body || '').slice(0, 500), data });
    const out = n.toObject();
    if (!io) return out;
    if (audience === 'all') io.to('users').emit('notify', out);
    else if (audience === 'members') io.to('group').to('admin').emit('notify', out);
    else if (audience === 'admins') io.to('admin').emit('notify', out);
    else if (user) io.to(`user:${user}`).emit('notify', out);
    return out;
  } catch (_) { return null; }
}

module.exports = { notify };

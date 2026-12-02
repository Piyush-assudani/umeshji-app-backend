// WebSocket concurrency test. Needs a valid user JWT: k6 run -e TOKEN=xxx -e WS=ws://localhost:4000 loadtest/k6-ws.js
import ws from 'k6/ws';
import { check } from 'k6';

export const options = {
  stages: [{ duration: '1m', target: 5000 }, { duration: '2m', target: 5000 }, { duration: '30s', target: 0 }],
  thresholds: { ws_connecting: ['p(95)<1000'] },
};
const WS = __ENV.WS || 'ws://localhost:4000';

export default function () {
  // Socket.io raw WS endpoint; auth is passed in the Engine.IO connect packet
  const url = `${WS}/socket.io/?EIO=4&transport=websocket`;
  const res = ws.connect(url, {}, (socket) => {
    socket.on('open', () => socket.send(`40${JSON.stringify({ token: __ENV.TOKEN })}`));
    socket.on('message', (m) => { if (m === '2') socket.send('3'); }); // heartbeat
    socket.setTimeout(() => socket.close(), 60000);
  });
  check(res, { 'ws 101': (r) => r && r.status === 101 });
}

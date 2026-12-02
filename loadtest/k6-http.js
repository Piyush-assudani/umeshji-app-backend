// k6 run -e BASE=http://localhost:4000 loadtest/k6-http.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    spike: {
      executor: 'ramping-vus',
      stages: [
        { duration: '30s', target: 200 },
        { duration: '1m', target: 1000 },   // traffic spike
        { duration: '2m', target: 1000 },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<400'] },
};
const BASE = __ENV.BASE || 'http://localhost:4000';

export default function () {
  const r = http.batch([
    ['GET', `${BASE}/api/posts?limit=10`],
    ['GET', `${BASE}/api/stories`],
    ['GET', `${BASE}/api/admin-profile`],
  ]);
  r.forEach((x) => check(x, { 'status 200': (res) => res.status === 200 }));
  sleep(Math.random() * 2 + 0.5);
}

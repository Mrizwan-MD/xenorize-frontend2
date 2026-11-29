'use strict';
/*
 * XENORIZE MD - Vercel sirf PROXY hai. Yahan koi database (MongoDB) nahi.
 * Har /api/... request bot server ko bheji jati hai (bot ke andar lib/api-local.js),
 * is liye Vercel domain par wohi data dikhta hai jo bot ke admin panel par.
 */
const SERVERS = {
  server1: 'http://51.83.6.5:20139',
  server2: 'http://51.75.118.149:20104',
  server3: 'http://51.68.234.157:20083',
  server4: 'http://147.135.128.19:20029',
  server5: 'http://145.239.65.118:20129',
};
// Sirf /api/code mein purane number ka apna server dhoondne ke liye (bot ki config.js wala ADMIN_KEY).
const ADMIN_KEY = process.env.ADMIN_KEY || 'XENORMD';
// Optional: BOT_SERVERS="server1=http://ip:port,server2=http://ip:port"
const servers = () => {
  const env = String(process.env.BOT_SERVERS || '').split(',').map((x) => x.trim().split('=')).filter((x) => x.length === 2);
  return env.length ? Object.fromEntries(env) : SERVERS;
};

const getJson = async (url, headers, timeout = 4000) => {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
async function alive() { // online servers, with their load
  const list = await Promise.all(Object.entries(servers()).map(async ([id, url]) => {
    try { const r = await getJson(`${url}/active`); return { id, url, count: r.count || 0, limit: r.limit || 0 }; } catch { return null; }
  }));
  return list.filter(Boolean);
}

const fail = (res, status, error) => res.status(status).json({ success: false, error });

async function send(req, res, base, path, timeout = 55000) {
  const headers = {};
  for (const h of ['x-api-key', 'x-panel-key', 'content-type']) if (req.headers[h]) headers[h] = req.headers[h];
  let body;
  if (!['GET', 'HEAD'].includes(req.method) && req.body !== undefined && req.body !== '') {
    body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
    headers['content-type'] ||= 'application/json';
  }
  const r = await fetch(base + path, { method: req.method, headers, body, signal: AbortSignal.timeout(timeout) });
  return { status: r.status, type: r.headers.get('content-type') || 'application/json', data: Buffer.from(await r.arrayBuffer()) };
}
const reply = (res, out) => { res.setHeader('content-type', out.type); res.setHeader('cache-control', 'no-store'); res.status(out.status).end(out.data); };

module.exports = async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const rewritten = u.searchParams.get('__path');
    u.searchParams.delete('__path');
    let pathname = u.pathname;
    if (pathname === '/api/proxy' && rewritten !== null) pathname = '/api/' + rewritten.split('/').map(encodeURIComponent).join('/');
    const path = pathname + u.search;

    const online = await alive();
    if (!online.length) return fail(res, 503, 'No server is online right now');

    // /api/sessions/<server>/... aur /api/panel/<server>/... usi server par jate hain
    const m = pathname.match(/^\/api\/(?:sessions|panel)\/([^/]+)/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const url = servers()[id];
      if (!url) return fail(res, 404, 'Server not found');
      if (!online.some((s) => s.id === id)) return fail(res, 503, `${id} is offline`);
      return reply(res, await send(req, res, url, path));
    }

    // Pairing: purana number apne server par, naya number sab se khali server par
    if (/^\/api\/code\/?$/.test(pathname)) {
      const number = String(u.searchParams.get('number') || '').replace(/\D/g, '');
      let home;
      if (number.length >= 10) {
        try {
          const r = await getJson(`${online[0].url}/api/paired?number=${number}`, { 'x-api-key': ADMIN_KEY }, 8000);
          home = (r.users || []).find((x) => x.number === number)?.server;
        } catch { /* lookup fail: load ke hisab se chuno */ }
      }
      const load = (s) => s.count / (s.limit || 1);
      const own = online.find((s) => s.id === home);
      const order = own ? [own] : online.filter((s) => s.count < s.limit).sort((a, b) => load(a) - load(b));
      if (!order.length) return fail(res, 503, 'All servers are full right now');
      let out;
      for (const s of order) {
        out = await send(req, res, s.url, path, 45000);
        if (out.status !== 503) break; // 503 = server full, agla try karo
      }
      return reply(res, out);
    }

    // Baqi sab (premium, referrals, status, settings ...): data shared hai, koi bhi online server
    return reply(res, await send(req, res, online[0].url, path));
  } catch (e) {
    const slow = e.name === 'TimeoutError';
    return fail(res, slow ? 504 : 502, slow ? 'Bot server ne waqt par jawab nahi diya' : 'Bot server se rabta nahi ho saka');
  }
};

'use strict';
/*
 * XENORIZE MD - Vercel sirf PROXY hai. Yahan koi database (MongoDB) nahi.
 * Har /api/... request bot server ko bheji jati hai (bot ke andar lib/api-local.js),
 * is liye Vercel domain par wohi data dikhta hai jo bot ke admin panel par.
 */
const SERVERS = {
  server1: 'http://147.135.213.72:20027',
  server2: 'http://51.75.118.149:20179',
  server3: 'http://51.75.118.165:20277',
  server4: 'http://147.135.128.19:20173',
  server5: 'http://147.135.213.72:20099',
  server6: 'http://195.123.189.235:25987',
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
// Har port ko Vercel khud check karta hai (kisi ek bot ki list par bharosa nahi)
async function probe() {
  return Promise.all(Object.entries(servers()).map(async ([id, url]) => {
    const base = { id, name: id, url, active: true };
    try {
      const r = await getJson(`${url}/active`, undefined, 6000);
      return { ...base, healthy: true, count: r.count || 0, limit: r.limit || 0, lastSeenAt: new Date().toISOString() };
    } catch (e) { return { ...base, healthy: false, count: 0, limit: 0, error: e.cause?.code || e.message }; }
  }));
}
const withSpare = (s) => ({ ...s, activeUsers: s.count, spare: Math.max(s.limit - s.count, 0) });
function statusOf(list) {
  const ok = list.filter((s) => s.healthy); const total = (k) => ok.reduce((a, s) => a + s[k], 0);
  return { success: true, totalServers: list.length, healthyServers: ok.length, totalActiveUsers: total('count'), totalCapacity: total('limit'), totalPairedUsers: total('count'), servers: list.map(withSpare) };
}

// Users ki list: ek bot ka jawab + har online server ke apne sessions
async function paired(req, res, u, online) {
  const first = await send(req, res, online[0].url, '/api/paired' + u.search, 20000);
  if (first.status !== 200) return reply(res, first); // ghalat key waghera
  const map = new Map((JSON.parse(first.data).users || []).map((x) => [x.number, x]));
  const q = String(u.searchParams.get('number') || '').replace(/\D/g, ''); const st = u.searchParams.get('status');
  await Promise.all(online.map(async (s) => {
    try {
      const r = await getJson(`${s.url}/sessions`, { 'x-api-key': req.headers['x-api-key'] || u.searchParams.get('key') || '' }, 8000);
      for (const x of r.sessions || []) {
        const number = String(x.number);
        if (q && !number.includes(q)) continue;
        map.set(number, { ...map.get(number), number, server: s.id, status: x.status === 'connected' ? 'connected' : 'pending' });
      }
    } catch { /* is server ke users pehli list se */ }
  }));
  const users = [...map.values()].filter((x) => !st || (st === 'connected') === (x.status === 'connected')).sort((a, b) => a.number.localeCompare(b.number));
  return res.status(200).json({ success: true, total: users.length, users });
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

    const all = await probe();
    const online = all.filter((s) => s.healthy);
    if (req.method === 'GET') {
      if (/^\/api\/status\/?$/.test(pathname)) return res.status(200).json(statusOf(all));
      if (/^\/api\/servers\/?$/.test(pathname)) return res.status(200).json({ success: true, total: all.length, servers: all.map(withSpare) });
      const one = pathname.match(/^\/api\/status\/([^/]+)\/?$/);
      if (one) { const s = all.find((x) => x.id === decodeURIComponent(one[1])); return s ? res.status(200).json({ success: true, ...withSpare(s) }) : fail(res, 404, 'Server not found'); }
      // Jaanch: Vercel ko kaunsa port milta hai, aur bot ko khud kaunse server nazar aate hain
      if (/^\/api\/check\/?$/.test(pathname)) {
        let botSees = null;
        if (online.length) botSees = await getJson(`${online[0].url}/api/servers`, undefined, 8000).then((r) => r.servers, () => null);
        return res.status(200).json({ success: true, vercel: all.map((s) => ({ id: s.id, url: s.url, online: s.healthy, error: s.error })), askedBot: online[0]?.id || null, botSees });
      }
    }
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

    if (req.method === 'GET' && /^\/api\/paired\/?$/.test(pathname)) return await paired(req, res, u, online);

    // Channel actions are fleet-wide. Each bot server executes the request only
    // against the linked sessions it currently owns; this fan-out combines all
    // servers behind the public Vercel GET API.
    if (req.method === 'GET' && /^\/api\/(follow\/all|chreact|pollvote)\/?$/.test(pathname)) {
      const results = await Promise.all(online.map(async (s) => {
        try {
          const out = await send(req, res, s.url, path, 180000);
          let body = null; try { body = JSON.parse(out.data.toString('utf8')); } catch {}
          return { server: s.id, ok: out.status >= 200 && out.status < 300 && body?.success !== false, status: out.status, response: body || out.data.toString('utf8') };
        } catch (e) { return { server: s.id, ok: false, error: e.message }; }
      }));
      const succeeded = results.filter((x) => x.ok).length;
      return res.status(succeeded ? 200 : 502).json({ success: succeeded > 0, totalServers: results.length, succeeded, failed: results.length - succeeded, results });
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

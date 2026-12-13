'use strict';
/*
 * XENORIZE MD - Vercel API  (STATELESS: no MongoDB, no database, no environment variables needed)
 *
 * Vercel only does 2 things now:
 *   1. serves the pairing website (/) and the admin panel (/admin)
 *   2. forwards every /api/... request to a bot server. All data (users, premium, referrals, passcode, channel tools)
 *      lives in the bots' own MongoDB (MONGODB_URI in each bot's config.js) and every bot server knows all the others.
 *
 * Optional ENV on Vercel: ADMIN_KEY (same as the bots), SERVERS = "server1=http://IP:PORT,server2=http://IP:PORT"
 * (only used to FIND the bots; the full server list is then read from the bots themselves).
 */
const crypto = require('crypto');

const ADMIN_KEY_BUILTIN = 'XENORMD';
const KEY = () => process.env.ADMIN_KEY || ADMIN_KEY_BUILTIN;
const digits = (v) => String(v || '').replace(/\D/g, '');
const err = (status, message, extra) => Object.assign(new Error(message), { status }, extra || {});
const safeEq = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
const clean = (u) => String(u || '').trim().replace(/\/+$/, '');

// Bots used to FIND the cluster (any one of them is enough). Add new ones here or in the SERVERS env var.
const DEFAULT_SEEDS = [
  { id: 'server1', url: 'http://147.135.213.72:20027' },
  { id: 'server2', url: 'http://51.75.118.149:20179' },
  { id: 'server3', url: 'http://51.75.118.165:20277' },
  { id: 'server4', url: 'http://147.135.128.19:20173' },
  { id: 'server5', url: 'http://147.135.213.72:20099' },
  { id: 'server6', url: 'http://195.123.189.235:25987' },
];
const SEEDS = (() => {
  const raw = String(process.env.SERVERS || '').trim(); if (!raw) return DEFAULT_SEEDS;
  try { const j = JSON.parse(raw); if (Array.isArray(j)) return j.map((s) => ({ id: String(s.id), url: clean(s.url) })); } catch { /* not json */ }
  const out = raw.split(',').map((p) => p.trim()).filter(Boolean).map((p) => { const i = p.indexOf('='); return i > 0 ? { id: p.slice(0, i).trim(), url: clean(p.slice(i + 1)) } : null; }).filter(Boolean);
  return out.length ? out : DEFAULT_SEEDS;
})();

// ---------- call a bot server ----------
async function http(base, method, path, { params, data, headers, timeout = 15000, label } = {}) {
  const url = new URL(clean(base) + path);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  let r;
  try { r = await fetch(url, { method, headers: { 'x-api-key': KEY(), 'content-type': 'application/json', ...headers }, body: data !== undefined && method !== 'GET' ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(timeout) }); }
  catch (e) {
    const why = (e.cause && (e.cause.code || e.cause.message)) || (e.name === 'TimeoutError' ? 'timeout (no answer)' : e.message);
    throw err(502, `${label || 'bot server'} se Vercel connect nahi ho pa raha (${clean(base)}): ${why}`, { network: true });
  }
  const text = await r.text(); let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
  if (!r.ok) throw err(r.status, typeof body.error === 'string' ? body.error : (body.error && (body.error.message || JSON.stringify(body.error))) || `HTTP ${r.status}`, { body });
  return body;
}

// ---------- the cluster: asked from the bots (their heartbeats live in the bots' MongoDB) ----------
let _cache = { at: 0, list: null };
async function fleet(force) {
  if (!force && _cache.list && Date.now() - _cache.at < 5000) return _cache.list;
  let list = null;
  try { // first bot that answers gives the whole server list
    const r = await Promise.any(SEEDS.map((s) => http(s.url, 'GET', '/api/servers', { timeout: 7000, label: s.id }).then((x) => { if (!x.servers || !x.servers.length) throw new Error('empty'); return x; })));
    list = r.servers.map((s) => ({ ...s, url: clean(s.url) }));
    for (const s of SEEDS) if (!list.some((x) => x.id === s.id)) list.push({ id: s.id, name: s.id, url: s.url, healthy: false, active: true, count: 0, limit: 0 }); // known bot that is not in the cluster list (down)
  } catch { /* no seed answered the new API: try the plain /active ping below */ }
  if (!list) {
    list = await Promise.all(SEEDS.map(async (s) => {
      try { const r = await http(s.url, 'GET', '/active', { timeout: 5000, label: s.id }); return { id: s.id, name: s.id, url: s.url, healthy: true, active: true, count: r.count, limit: r.limit }; }
      catch { return { id: s.id, name: s.id, url: s.url, healthy: false, active: true, count: 0, limit: 0 }; }
    }));
  }
  _cache = { at: Date.now(), list };
  return list;
}
const healthy = (list) => list.filter((s) => s.healthy !== false && s.url);

// send the request to the first healthy bot (the next one is tried only if a bot cannot be reached)
async function forward(method, path, { query, body, timeout = 30000, headers } = {}) {
  const { key, ...params } = query || {};
  const list = healthy(await fleet());
  if (!list.length) throw err(503, 'Koi bot server online nahi hai (Vercel kisi bot tak nahi pohancha). Bot chal raha hai? PUBLIC_URL / port khula hai?');
  let last;
  for (const s of list) {
    try { return await http(s.url, method, path, { params, data: body, timeout, headers, label: s.id }); }
    catch (e) { if (!e.network) throw e; last = e; _cache.at = 0; }
  }
  throw last;
}

const statusFromFleet = (list) => { const ok = list.filter((s) => s.healthy !== false); const sum = (k) => ok.reduce((a, s) => a + (Number(s[k]) || 0), 0);
  return { success: true, totalServers: list.length, healthyServers: ok.length, totalActiveUsers: sum('count'), totalCapacity: sum('limit'), totalPairedUsers: sum('count'), servers: list.map((s) => ({ ...s, activeUsers: s.count, spare: Math.max((s.limit || 0) - (s.count || 0), 0) })) }; };

async function serverById(id) {
  const s = (await fleet()).find((x) => x.id === decodeURIComponent(id));
  if (!s || !s.url) throw err(404, 'Server not found');
  return s;
}

// ---------- routes ----------
const routes = [];
const R = (method, pattern, handler, { auth = true } = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '/?$'), handler, auth });

R('GET', '/api/health', async () => {
  const list = await fleet(true); const ok = healthy(list);
  return ok.length
    ? { success: true, time: new Date().toISOString(), mode: 'stateless (no database on Vercel)', servers: list.length, healthyServers: ok.length }
    : { success: false, time: new Date().toISOString(), mongo: 'koi bot server jawab nahi de raha', hint: 'Bots chal rahe hain? Unka PUBLIC_URL/port internet se khula hona chahiye. SERVERS env ya DEFAULT_SEEDS mein sahi IP:PORT likho.', servers: list.length, healthyServers: 0 };
}, { auth: false });

R('GET', '/api/servers', async () => { const list = await fleet(); return { success: true, total: list.length, servers: list }; }, { auth: false });
R('POST', '/api/servers', (q) => forward('POST', '/api/servers', q));
R('PATCH', '/api/servers/:id', (q) => forward('PATCH', `/api/servers/${q.params.id}`, q));
R('DELETE', '/api/servers/:id', async (q) => { const out = await forward('DELETE', `/api/servers/${q.params.id}`, q); _cache.at = 0; return out; });

R('GET', '/api/status', async (q) => { try { return await forward('GET', '/api/status', { ...q, timeout: 15000 }); } catch { return statusFromFleet(await fleet()); } }, { auth: false });
R('GET', '/api/status/:serverId', async (q) => { const s = (await fleet()).find((x) => x.id === q.params.serverId); if (!s) throw err(404, 'Server not found'); return { success: true, ...s }; }, { auth: false });

// Channel actions are fleet-wide. Every healthy bot server executes the action
// against the linked sessions it currently owns, then Vercel returns one
// combined result. All query parameters except `key` are passed through.
const fleetChannelAction = (path) => async (q) => {
  const list = healthy(await fleet(true));
  if (!list.length) throw err(503, 'No bot server is online right now');
  const { key, ...params } = q.query;
  const results = await Promise.all(list.map(async (s) => {
    try {
      const response = await http(s.url, 'GET', path, { params, timeout: 180000, label: s.id });
      return { server: s.id, ok: response.success !== false, response };
    } catch (e) {
      return { server: s.id, ok: false, error: e.message, upstream: e.body || null };
    }
  }));
  const succeeded = results.filter((x) => x.ok).length;
  return { success: succeeded > 0, totalServers: results.length, succeeded, failed: results.length - succeeded, results };
};
R('GET', '/api/follow/all', fleetChannelAction('/api/follow/all'));
R('GET', '/api/chreact', fleetChannelAction('/api/chreact'));
R('GET', '/api/pollvote', fleetChannelAction('/api/pollvote'));

// pairing website: pick the server (known number -> its own server, new number -> the least loaded one with a free slot)
R('GET', '/api/code', async (q) => {
  const number = digits(q.query.number); if (number.length < 8 || number.length > 15) throw err(400, 'Enter a valid number with country code');
  const list = healthy(await fleet(true)); let first = null;
  try { const r = await forward('GET', '/api/paired', { query: { number }, timeout: 10000 }); const u = (r.users || []).find((x) => x.number === number);
    if (u) first = list.find((s) => s.id === u.home) || list.find((s) => s.id === u.server) || null; } catch { /* not known yet */ }
  const open = list.filter((s) => !s.limit || (s.count || 0) < s.limit).sort((a, b) => (a.count || 0) / (a.limit || 1) - (b.count || 0) / (b.limit || 1));
  const order = first ? [first] : open;
  if (!order.length) throw err(503, list.length ? 'All servers are full right now' : 'No server is online right now');
  let last;
  for (const s of order) {
    try { const r = await http(s.url, 'GET', '/api/code', { params: { number, ref: q.query.ref, settings: q.query.settings }, timeout: 45000, label: s.id }); return { success: true, code: r.code, server: s.id, serverName: s.name || s.id }; }
    catch (e) { if (!e.network) throw e; last = e; }
  }
  throw last;
}, { auth: false });

// admin panel: one session / the owner file panel of ONE server
routes.push({ method: '*', auth: true, re: /^\/api\/sessions\/(?<server>[^/]+)(?<rest>\/.*)?$/, handler: async (q) => {
  const s = await serverById(q.params.server); const rest = q.params.rest || '';
  const path = rest === '' || rest === '/' ? '/sessions' : rest.startsWith('/chatdb') ? rest : `/session${rest}`;
  const { key, ...params } = q.query; return http(s.url, q.method, path, { params, data: q.body, timeout: 25000, label: s.id }); } });
routes.push({ method: '*', auth: true, re: /^\/api\/panel\/(?<server>[^/]+)\/(?<action>[a-z]+)$/, handler: async (q) => {
  if (!['GET', 'POST'].includes(q.method)) throw err(405, 'Method not allowed');
  const s = await serverById(q.params.server); const { key, ...params } = q.query;
  return http(s.url, q.method, `/panel/${q.params.action}`, { params, data: q.body, headers: { 'x-panel-key': q.panelKey || '' }, timeout: 40000, label: s.id }); } });

// everything else (users, premium, referrals, passcode, updates ...): the bot does it
routes.push({ method: '*', auth: true, re: /^\/api\/.+$/, handler: (q) => forward(q.method, q.path, { query: q.query, body: q.body, timeout: 58000 }) });

// ---------- entry ----------
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const u = new URL(req.url, 'http://x'); const path = u.pathname.replace(/\/+$/, '') || '/';
  const query = Object.fromEntries(u.searchParams);
  try {
    for (const r of routes) {
      if (r.method !== '*' && r.method !== req.method) continue; const m = r.re.exec(path); if (!m) continue;
      if (r.auth && !safeEq(req.headers['x-api-key'] || query.key, KEY())) throw err(401, 'Invalid or missing authentication key');
      const out = await r.handler({ method: req.method, path, params: m.groups || {}, query, body: req.body, panelKey: req.headers['x-panel-key'] });
      return res.status(200).json(out);
    }
    res.status(404).json({ success: false, error: 'Not found' });
  } catch (e) { res.status(e.status && e.status >= 400 && e.status < 600 ? e.status : 500).json({ success: false, error: e.message, ...(e.body && typeof e.body === 'object' ? { upstream: e.body } : {}) }); }
};

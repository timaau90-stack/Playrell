// ONE QR — server qismi (Cloudflare Worker + Durable Object SQLite).
// Marshrutlar (hammasi shu worker domenida):
//   /qr/api/*        → foydalanuvchi QR kodlari (Telegram initData bilan, faqat o‘z hisobi)
//   /q/<slug>        → Dynamic QR yo‘naltirish (skanerlash hisoblanadi)
//   /qr/f/<tok>/<n>  → vaqtinchalik yuklab olish fayli (Telegram downloadFile uchun, 10 daqiqa)
// Sir: TELEGRAM_BOT_TOKEN (Mars bilan umumiy, allaqachon o‘rnatilgan).

const TYPES = ['link', 'telegram', 'instagram', 'wifi', 'text', 'phone', 'contact', 'email', 'location', 'whatsapp', 'payment'];
// Tariflar: hozir hamma "free". Premium sotuvga chiqqanda users.plan='premium' qilinadi.
const PLANS = {
  free: { items: 500, dyn: 5, hist: 200, stats: true, premiumTemplates: false },
  premium: { items: 5000, dyn: 500, hist: 1000, stats: true, premiumTemplates: true },
};
const MAX_ITEM = 60000, FILE_MAX = 1.6e6, FILE_TTL = 600e3;
const ID = /^[a-z0-9]{10,24}$/;
const SLUG_ABC = '23456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const BOTS = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|discord|skype|curl|wget/i;

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? new TextEncoder().encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data));
}
async function verifyTelegram(initData, token) {
  if (!token || typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  try {
    const p = new URLSearchParams(initData); const hash = p.get('hash');
    if (!/^[0-9a-f]{64}$/.test(hash || '')) return null;
    p.delete('hash');
    const check = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = await hmac('WebAppData', token);
    if (hex(await hmac(new Uint8Array(secret), check)) !== hash) return null;
    const auth = Number(p.get('auth_date')), now = Date.now() / 1000;
    if (!Number.isFinite(auth) || auth > now + 60 || now - auth > 7 * 86400) return null;
    const u = JSON.parse(p.get('user') || 'null');
    if (!u || !Number.isSafeInteger(u.id) || u.id <= 0) return null;
    return { id: String(u.id), name: String(u.first_name || '').slice(0, 40) };
  } catch { return null; }
}
const rand = (n, abc = SLUG_ABC) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => abc[b % abc.length]).join(''); };
const day = (t = Date.now()) => new Date(t + 5 * 3600e3).toISOString().slice(0, 10); // Toshkent vaqti
const okUrl = s => { try { const u = new URL(s); return (u.protocol === 'https:' || u.protocol === 'http:') && s.length <= 2000 ? u.href : null; } catch { return null; } };
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Init-Data',
  'Access-Control-Max-Age': '86400',
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const page = (title, text, status) => new Response(`<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} — ONE QR</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#0e0b14;color:#fff}main{max-width:360px;padding:28px;text-align:center}b{display:block;font-size:22px;margin:14px 0 6px}p{color:#b9b2c6;margin:0 0 18px}a{color:#c4a5ff}.l{width:56px;height:56px;border-radius:16px;background:#7c3aed;display:inline-grid;place-items:center;font-weight:900;font-size:20px}</style></head><body><main><div class="l">QR</div><b>${esc(title)}</b><p>${esc(text)}</p><a href="https://t.me/Onegameapp">ONE ilovasini ochish</a></main></body></html>`, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

// Worker darajasidagi marshrutlash. true emas — null qaytsa, so‘rov Mars'ga o‘tadi.
export async function handleQr(req, env) {
  const url = new URL(req.url), p = url.pathname;
  const isApi = p.startsWith('/qr/api/'), isRedirect = /^\/q\/[A-Za-z0-9]{4,12}$/.test(p), isFile = p.startsWith('/qr/f/');
  if (!isApi && !isRedirect && !isFile && p !== '/qr/health') return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const stub = env.QR.get(env.QR.idFromName('one-qr-1'));
  const h = new Headers(); h.set('X-Path', p);
  if (isApi) {
    const user = await verifyTelegram(req.headers.get('X-Init-Data') || '', env.TELEGRAM_BOT_TOKEN);
    if (!user) return json({ error: 'auth', message: 'Telegram orqali kiring' }, 401);
    h.set('X-Uid', user.id);
    const body = req.method === 'POST' ? await req.text() : '';
    if (body.length > 2.4e6) return json({ error: 'big', message: 'Ma’lumot juda katta' }, 413);
    return stub.fetch('https://qr/' + p.slice(8) + url.search, { method: req.method, headers: h, body: req.method === 'POST' ? body : undefined });
  }
  if (isRedirect) {
    h.set('X-UA', req.headers.get('User-Agent') || ''); h.set('X-Method', req.method);
    const r = await stub.fetch('https://qr/__go/' + p.slice(3), { headers: h, redirect: 'manual' });
    const go = r.headers.get('X-Go');
    return go ? new Response(null, { status: 302, headers: { Location: go, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } }) : r;
  }
  if (isFile) return stub.fetch('https://qr/__file/' + p.slice(6), { headers: h });
  return json({ service: 'one-qr', ok: true, tg: !!env.TELEGRAM_BOT_TOKEN });
}

export class OneQR {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS qr(
      id TEXT PRIMARY KEY, uid TEXT NOT NULL, data TEXT NOT NULL, fav INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, updated INTEGER NOT NULL,
      slug TEXT UNIQUE, target TEXT, active INTEGER NOT NULL DEFAULT 1, scans INTEGER NOT NULL DEFAULT 0, last_scan INTEGER)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS qr_uid ON qr(uid, updated)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS scans(slug TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(slug, day))');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS hist(id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, kind TEXT NOT NULL, qid TEXT, type TEXT, title TEXT, content TEXT, ts INTEGER NOT NULL)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS hist_uid ON hist(uid, ts)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users(uid TEXT PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'free', until INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS files(tok TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, body BLOB NOT NULL, exp INTEGER NOT NULL)');
  }
  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  row(q, ...a) { return this.rows(q, ...a)[0] || null; }
  plan(uid) {
    const u = this.row('SELECT plan, until FROM users WHERE uid=?', uid);
    const id = u && u.plan === 'premium' && u.until > Date.now() ? 'premium' : 'free';
    return { id, until: id === 'premium' ? u.until : 0, ...PLANS[id] };
  }
  out(r) {
    let d = {}; try { d = JSON.parse(r.data); } catch {}
    return { ...d, id: r.id, fav: !!r.fav, created: r.created, updated: r.updated, dyn: r.slug ? { slug: r.slug, target: r.target, active: !!r.active, scans: r.scans, last: r.last_scan || 0 } : null };
  }
  hist(uid, kind, o) {
    this.sql.exec('INSERT INTO hist(uid, kind, qid, type, title, content, ts) VALUES(?,?,?,?,?,?,?)', uid, kind, o.qid || null, clean(o.type, 20), clean(o.title, 80), String(o.content ?? '').slice(0, 3000), Date.now());
    const lim = this.plan(uid).hist;
    this.sql.exec('DELETE FROM hist WHERE uid=? AND id NOT IN (SELECT id FROM hist WHERE uid=? ORDER BY ts DESC LIMIT ?)', uid, uid, lim);
  }

  async fetch(req) {
    const path = req.headers.get('X-Path') || '', url = new URL(req.url), op = url.pathname.slice(1);
    try {
      if (op.startsWith('__go/')) return this.go(op.slice(5), req);
      if (op.startsWith('__file/')) return this.file(op.slice(7));
      const uid = req.headers.get('X-Uid');
      if (!uid || !/^[0-9]{1,16}$/.test(uid)) return json({ error: 'auth' }, 401);
      const body = req.method === 'POST' ? JSON.parse((await req.text()) || '{}') : {};
      switch (op) {
        case 'list': return this.list(uid);
        case 'save': return this.save(uid, body);
        case 'del': return this.del(uid, body);
        case 'fav': return this.fav(uid, body);
        case 'dyn': return this.dyn(uid, body);
        case 'stats': return this.stats(uid, url.searchParams.get('id'));
        case 'hist': return this.histAdd(uid, body);
        case 'hist-clear': this.sql.exec('DELETE FROM hist WHERE uid=?', uid); return json({ ok: true });
        case 'file': return this.fileAdd(body);
        case 'send': return this.send(uid, body);
      }
      return json({ error: 'op', message: 'Noma’lum amal: ' + path }, 404);
    } catch (e) {
      console.log('qr', e?.stack || e);
      return json({ error: 'server', message: 'Serverda xatolik. Qaytadan urinib ko‘ring.' }, 500);
    }
  }

  list(uid) {
    const items = this.rows('SELECT * FROM qr WHERE uid=? ORDER BY updated DESC', uid).map(r => this.out(r));
    const hist = this.rows('SELECT id, kind, qid, type, title, content, ts FROM hist WHERE uid=? ORDER BY ts DESC LIMIT 200', uid);
    return json({ items, hist, plan: this.plan(uid), base: 'https://playrell-mars.timaau90.workers.dev/q/' });
  }
  save(uid, b) {
    const it = b.item || {};
    if (!ID.test(it.id || '')) return json({ error: 'bad', message: 'QR identifikatori noto‘g‘ri' }, 400);
    if (!TYPES.includes(it.type)) return json({ error: 'bad', message: 'QR turi noto‘g‘ri' }, 400);
    const content = String(it.content || '');
    if (!content || content.length > 2900) return json({ error: 'bad', message: 'QR ma’lumoti bo‘sh yoki juda uzun' }, 400);
    const data = JSON.stringify({ name: clean(it.name, 60) || 'QR kod', type: it.type, fields: it.fields && typeof it.fields === 'object' ? it.fields : {}, content, design: it.design && typeof it.design === 'object' ? it.design : {} });
    if (data.length > MAX_ITEM) return json({ error: 'big', message: 'Logo rasmi juda katta. Kichikroq rasm tanlang.' }, 413);
    const cur = this.row('SELECT uid, created FROM qr WHERE id=?', it.id), now = Date.now();
    if (cur && cur.uid !== uid) return json({ error: 'forbidden' }, 403);
    if (!cur) {
      const n = this.row('SELECT COUNT(*) AS n FROM qr WHERE uid=?', uid).n, pl = this.plan(uid);
      if (n >= pl.items) return json({ error: 'limit', message: `Ko‘pi bilan ${pl.items} ta QR saqlash mumkin. Eskilarini o‘chiring.` }, 403);
      this.sql.exec('INSERT INTO qr(id, uid, data, fav, created, updated) VALUES(?,?,?,?,?,?)', it.id, uid, data, it.fav ? 1 : 0, now, now);
      this.hist(uid, 'create', { qid: it.id, type: it.type, title: it.name, content });
    } else {
      this.sql.exec('UPDATE qr SET data=?, updated=? WHERE id=?', data, now, it.id);
      this.hist(uid, 'edit', { qid: it.id, type: it.type, title: it.name, content });
    }
    return json({ item: this.out(this.row('SELECT * FROM qr WHERE id=?', it.id)) });
  }
  del(uid, b) {
    const r = this.row('SELECT uid, slug, data FROM qr WHERE id=?', String(b.id || ''));
    if (!r || r.uid !== uid) return json({ error: 'nf', message: 'QR topilmadi' }, 404);
    this.sql.exec('DELETE FROM qr WHERE id=?', b.id);
    if (r.slug) this.sql.exec('DELETE FROM scans WHERE slug=?', r.slug);
    let d = {}; try { d = JSON.parse(r.data); } catch {}
    this.hist(uid, 'delete', { qid: b.id, type: d.type, title: d.name, content: '' });
    return json({ ok: true });
  }
  fav(uid, b) {
    const r = this.row('SELECT uid FROM qr WHERE id=?', String(b.id || ''));
    if (!r || r.uid !== uid) return json({ error: 'nf', message: 'QR topilmadi' }, 404);
    this.sql.exec('UPDATE qr SET fav=? WHERE id=?', b.fav ? 1 : 0, b.id);
    return json({ ok: true, fav: !!b.fav });
  }
  // Dynamic QR: yaratish (slug beriladi), manzilni o‘zgartirish, yoqish/o‘chirish
  dyn(uid, b) {
    const r = this.row('SELECT * FROM qr WHERE id=?', String(b.id || ''));
    if (!r || r.uid !== uid) return json({ error: 'nf', message: 'Avval QR kodni saqlang' }, 404);
    const target = b.target !== undefined ? okUrl(String(b.target).trim()) : r.target;
    if (!target) return json({ error: 'bad', message: 'Manzil http:// yoki https:// bilan boshlanadigan havola bo‘lishi kerak' }, 400);
    let slug = r.slug;
    if (!slug) {
      const pl = this.plan(uid), n = this.row('SELECT COUNT(*) AS n FROM qr WHERE uid=? AND slug IS NOT NULL', uid).n;
      if (n >= pl.dyn) return json({ error: 'limit', message: `Hozircha ${pl.dyn} ta Dynamic QR yaratish mumkin.` }, 403);
      for (let i = 0; i < 8 && (!slug || this.row('SELECT 1 AS x FROM qr WHERE slug=?', slug)); i++) slug = rand(7);
    }
    const active = b.active === undefined ? (r.slug ? r.active : 1) : (b.active ? 1 : 0);
    this.sql.exec('UPDATE qr SET slug=?, target=?, active=?, updated=? WHERE id=?', slug, target, active, Date.now(), r.id);
    return json({ item: this.out(this.row('SELECT * FROM qr WHERE id=?', r.id)) });
  }
  stats(uid, id) {
    const r = this.row('SELECT uid, slug, scans, last_scan, created FROM qr WHERE id=?', String(id || ''));
    if (!r || r.uid !== uid) return json({ error: 'nf', message: 'QR topilmadi' }, 404);
    if (!r.slug) return json({ total: 0, last: 0, days: [] });
    const days = this.rows('SELECT day AS d, n FROM scans WHERE slug=? ORDER BY day DESC LIMIT 60', r.slug);
    return json({ total: r.scans, last: r.last_scan || 0, days });
  }
  histAdd(uid, b) {
    if (!['scan'].includes(b.kind)) return json({ error: 'bad' }, 400);
    this.hist(uid, 'scan', { type: b.type, title: b.title, content: b.content });
    return json({ ok: true });
  }
  go(slug, req) {
    const r = this.row('SELECT id, target, active FROM qr WHERE slug=?', slug);
    if (!r) return page('QR topilmadi', 'Bu QR kod o‘chirilgan yoki mavjud emas.', 404);
    if (!r.active) return page('QR vaqtincha o‘chirilgan', 'QR egasi bu kodni vaqtincha to‘xtatgan. Keyinroq urinib ko‘ring.', 410);
    const ua = req.headers.get('X-UA') || '';
    if (req.headers.get('X-Method') !== 'HEAD' && !BOTS.test(ua)) {
      const now = Date.now();
      this.sql.exec('UPDATE qr SET scans=scans+1, last_scan=? WHERE id=?', now, r.id);
      this.sql.exec('INSERT INTO scans(slug, day, n) VALUES(?,?,1) ON CONFLICT(slug, day) DO UPDATE SET n=n+1', slug, day(now));
    }
    return new Response('', { status: 200, headers: { 'X-Go': r.target } });
  }
  fileAdd(b) {
    const name = clean(b.name, 60).replace(/[^\w.\-]+/g, '_') || 'one-qr.png';
    const mime = { png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', vcf: 'text/vcard' }[name.split('.').pop()];
    if (!mime || typeof b.b64 !== 'string') return json({ error: 'bad', message: 'Fayl turi noto‘g‘ri' }, 400);
    const bin = Uint8Array.from(atob(b.b64), c => c.charCodeAt(0));
    if (!bin.length || bin.length > FILE_MAX) return json({ error: 'big', message: 'Fayl juda katta. O‘lchamni kichraytiring.' }, 413);
    const now = Date.now();
    this.sql.exec('DELETE FROM files WHERE exp<?', now);
    const tok = rand(20);
    this.sql.exec('INSERT INTO files(tok, name, mime, body, exp) VALUES(?,?,?,?,?)', tok, name, mime, bin, now + FILE_TTL);
    return json({ url: `https://playrell-mars.timaau90.workers.dev/qr/f/${tok}/${name}` });
  }
  file(rest) {
    const [tok] = rest.split('/');
    const r = this.row('SELECT name, mime, body, exp FROM files WHERE tok=?', tok || '');
    if (!r || r.exp < Date.now()) return new Response('Fayl muddati tugagan', { status: 404, headers: CORS });
    return new Response(r.body, { headers: { 'Content-Type': r.mime, 'Content-Disposition': `attachment; filename="${r.name}"`, 'Cache-Control': 'no-store', ...CORS } });
  }
  async send(uid, b) {
    const token = this.env.TELEGRAM_BOT_TOKEN;
    if (!token) return json({ error: 'cfg', message: 'Bot sozlanmagan' }, 503);
    const name = clean(b.name, 60).replace(/[^\w.\-]+/g, '_') || 'one-qr.png';
    const ext = name.split('.').pop(), mime = { png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', vcf: 'text/vcard' }[ext];
    if (!mime || typeof b.b64 !== 'string') return json({ error: 'bad', message: 'Fayl turi noto‘g‘ri' }, 400);
    const bin = Uint8Array.from(atob(b.b64), c => c.charCodeAt(0));
    if (!bin.length || bin.length > FILE_MAX) return json({ error: 'big', message: 'Fayl juda katta' }, 413);
    const fd = new FormData();
    fd.append('chat_id', uid);
    fd.append('caption', clean(b.caption, 900) || 'ONE QR');
    fd.append('document', new Blob([bin], { type: mime }), name);
    const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) return json({ error: 'tg', message: j.error_code === 403 ? 'Avval @Onegameapp botini ishga tushiring (Start).' : 'Telegram faylni qabul qilmadi. Keyinroq urinib ko‘ring.' }, 502);
    return json({ ok: true });
  }
}

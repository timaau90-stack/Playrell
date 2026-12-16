// ONE CV — server qismi (Cloudflare Worker + Durable Object SQLite).
// Marshrutlar (playrell-mars worker domenida):
//   /cv/api/*        → foydalanuvchi CV va motivatsion xatlari (Telegram initData bilan, faqat o‘z hisobi)
//   /cv/f/<tok>/<n>  → vaqtinchalik PDF fayl (Telegram downloadFile uchun, 15 daqiqa)
//   /cv/health       → holat
// Premium: /api/home (Vercel) buyurtma → admin tasdig‘i → bot imzolangan kod yuboradi (k:'cv').
// Kod shu yerda TELEGRAM_BOT_TOKEN asosidagi kalit bilan tekshiriladi va users jadvaliga yoziladi.
// Premium muddati tugasa ma’lumotlar O‘CHIRILMAYDI: faqat yangi CV qo‘shish va premium shablonni tanlash yopiladi.

const PLANS = {
  free: { cv: 1, letters: 1, premium: false },
  premium: { cv: 30, letters: 30, premium: true },
};
const FREE_TPL = ['classic', 'modern', 'minimal'];
const ALL_TPL = ['classic', 'modern', 'minimal', 'professional', 'creative', 'elegant', 'executive', 'student', 'developer', 'europass'];
const FREE_LETTER = ['standard'];
const ALL_LETTER = ['standard', 'experienced', 'junior', 'career', 'short'];
const MAX_DOC = 450000, FILE_MAX = 1.9e6, FILE_TTL = 900e3;
const ID = /^[a-z0-9]{12,24}$/;
const ABC = '23456789abcdefghijkmnpqrstuvwxyz';
const SITE_API = 'https://playrell-mars.timaau90.workers.dev';

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const enc = s => new TextEncoder().encode(s);
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc(data));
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
// /api/home dagi seal() bilan bir xil: kalit = sha256('one-home:' + botToken), imzo = base64url(HMAC-SHA256(kalit, payload))
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64u(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return new TextDecoder().decode(Uint8Array.from(b, c => c.charCodeAt(0)));
}
async function unseal(token, s) {
  if (!token || typeof s !== 'string' || s.length > 2000) return null;
  const [p, sig] = s.split('.'); if (!p || !sig) return null;
  const key = await crypto.subtle.digest('SHA-256', enc('one-home:' + token));
  const exp = b64u(await hmac(new Uint8Array(key), p));
  if (exp.length !== sig.length) return null;
  let diff = 0; for (let i = 0; i < exp.length; i++) diff |= exp.charCodeAt(i) ^ sig.charCodeAt(i);
  if (diff) return null;
  try { return JSON.parse(unb64u(p)); } catch { return null; }
}
const rand = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => ABC[b % ABC.length]).join(''); };
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const fname = s => (clean(s, 80).normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'ONE_CV') ;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Init-Data',
  'Access-Control-Max-Age': '86400',
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });

// Tarjima uchun tayyor arxitektura: provayder ulanmagan bo‘lsa caps.translate=false va tugma ko‘rsatilmaydi.
// Ulash: Workers AI (wrangler.toml → [ai] binding = "AI") yoki CV_TRANSLATE_URL (POST {q[],source,target} → {translations[]}).
const LANGS = ['uz', 'ru', 'en', 'tr', 'de'];
function translator(env) {
  if (env.CV_TRANSLATE_URL) {
    return async (q, source, target) => {
      const r = await fetch(env.CV_TRANSLATE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(env.CV_TRANSLATE_KEY ? { Authorization: 'Bearer ' + env.CV_TRANSLATE_KEY } : {}) }, body: JSON.stringify({ q, source, target }) });
      const j = await r.json(); if (!Array.isArray(j.translations)) throw new Error('bad translate reply');
      return j.translations.map(String);
    };
  }
  if (env.AI && typeof env.AI.run === 'function') {
    return async (q, source, target) => {
      const out = [];
      for (const text of q) { const r = await env.AI.run('@cf/meta/m2m100-1.2b', { text, source_lang: source, target_lang: target }); out.push(String(r?.translated_text ?? text)); }
      return out;
    };
  }
  return null;
}

export async function handleCv(req, env) {
  const url = new URL(req.url), p = url.pathname;
  const isApi = p.startsWith('/cv/api/'), isFile = p.startsWith('/cv/f/');
  if (!isApi && !isFile && p !== '/cv/health') return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const stub = env.CV.get(env.CV.idFromName('one-cv-1'));
  const h = new Headers(); h.set('X-Path', p);
  if (isFile) return stub.fetch('https://cv/__file/' + p.slice(6), { headers: h });
  if (!isApi) return json({ service: 'one-cv', ok: true, tg: !!env.TELEGRAM_BOT_TOKEN, translate: !!translator(env) });
  const user = await verifyTelegram(req.headers.get('X-Init-Data') || '', env.TELEGRAM_BOT_TOKEN);
  if (!user) return json({ error: 'auth', message: 'Telegram orqali kiring' }, 401);
  const op = p.slice(8);
  let body = '';
  if (req.method === 'POST') { body = await req.text(); if (body.length > 3e6) return json({ error: 'big', message: 'Ma’lumot juda katta' }, 413); }
  if (op === 'translate') return translate(env, body);
  if (op === 'activate') {
    let b = {}; try { b = JSON.parse(body || '{}'); } catch {}
    const d = await unseal(env.TELEGRAM_BOT_TOKEN, String(b.token || '').trim());
    if (!d || d.k !== 'cv') return json({ error: 'code', message: 'Faollashtirish kodi noto‘g‘ri' }, 400);
    if (String(d.u) !== user.id) return json({ error: 'owner', message: 'Bu kod boshqa Telegram hisobiga tegishli' }, 403);
    if (!(d.exp > Date.now() / 1000)) return json({ error: 'expired', message: 'Kod muddati tugagan' }, 400);
    h.set('X-Until', String(Math.floor(d.exp * 1000))); h.set('X-Order', clean(d.id, 20));
  }
  h.set('X-Uid', user.id);
  return stub.fetch('https://cv/' + op + url.search, { method: req.method, headers: h, body: req.method === 'POST' ? body : undefined });
}

async function translate(env, body) {
  const tr = translator(env);
  if (!tr) return json({ error: 'off', message: 'Tarjima xizmati hali ulanmagan' }, 501);
  let b = {}; try { b = JSON.parse(body || '{}'); } catch {}
  const q = Array.isArray(b.q) ? b.q.slice(0, 60).map(s => String(s).slice(0, 2000)) : [];
  if (!q.length || !LANGS.includes(b.source) || !LANGS.includes(b.target) || b.source === b.target) return json({ error: 'bad', message: 'So‘rov noto‘g‘ri' }, 400);
  if (q.join('').length > 20000) return json({ error: 'big', message: 'Matn juda uzun' }, 413);
  try { return json({ translations: await tr(q, b.source, b.target) }); } catch (e) { console.log('cv translate', e?.message || e); return json({ error: 'tr', message: 'Tarjima qilib bo‘lmadi. Keyinroq urinib ko‘ring.' }, 502); }
}

export class OneCV {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env; this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS docs(
      id TEXT PRIMARY KEY, uid TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, tpl TEXT NOT NULL,
      data TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS docs_uid ON docs(uid, kind, updated)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users(uid TEXT PRIMARY KEY, plan TEXT NOT NULL DEFAULT 'free', until INTEGER NOT NULL DEFAULT 0, orders TEXT NOT NULL DEFAULT '')`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS files(tok TEXT PRIMARY KEY, uid TEXT NOT NULL, name TEXT NOT NULL, body BLOB NOT NULL, exp INTEGER NOT NULL)');
  }
  rows(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  row(q, ...a) { return this.rows(q, ...a)[0] || null; }
  plan(uid) {
    const u = this.row('SELECT plan, until FROM users WHERE uid=?', uid);
    const id = u && u.plan === 'premium' && u.until > Date.now() ? 'premium' : 'free';
    return { id, until: id === 'premium' ? u.until : 0, expired: !!(u && u.plan === 'premium' && u.until <= Date.now()), ...PLANS[id] };
  }
  count(uid, kind) { return this.row('SELECT COUNT(*) AS n FROM docs WHERE uid=? AND kind=?', uid, kind).n; }
  out(r, full = true) {
    let d = {}; if (full) { try { d = JSON.parse(r.data); } catch {} }
    return { id: r.id, kind: r.kind, title: r.title, tpl: r.tpl, created: r.created, updated: r.updated, data: full ? d : undefined };
  }

  async fetch(req) {
    const url = new URL(req.url), op = url.pathname.slice(1);
    try {
      if (op.startsWith('__file/')) return this.file(op.slice(7));
      const uid = req.headers.get('X-Uid');
      if (!uid || !/^[0-9]{1,16}$/.test(uid)) return json({ error: 'auth' }, 401);
      let body = {};
      if (req.method === 'POST') { try { body = JSON.parse((await req.text()) || '{}'); } catch { return json({ error: 'bad', message: 'So‘rov noto‘g‘ri' }, 400); } }
      switch (op) {
        case 'me': return this.me(uid);
        case 'list': return this.list(uid);
        case 'get': return this.get(uid, url.searchParams.get('id'));
        case 'save': return this.save(uid, body);
        case 'dup': return this.dup(uid, body);
        case 'del': return this.del(uid, body);
        case 'file': return this.fileAdd(uid, body);
        case 'send': return this.send(uid, body);
        case 'activate': return this.activate(uid, Number(req.headers.get('X-Until')), req.headers.get('X-Order') || '');
      }
      return json({ error: 'op', message: 'Noma’lum amal' }, 404);
    } catch (e) {
      console.log('cv', e?.stack || e);
      return json({ error: 'server', message: 'Serverda xatolik. Qaytadan urinib ko‘ring.' }, 500);
    }
  }

  me(uid) {
    return json({ plan: this.plan(uid), counts: { cv: this.count(uid, 'cv'), letter: this.count(uid, 'letter') }, caps: { translate: !!translator(this.env), freeTpl: FREE_TPL, freeLetter: FREE_LETTER } });
  }
  list(uid) {
    const docs = this.rows('SELECT * FROM docs WHERE uid=? ORDER BY updated DESC', uid).map(r => this.out(r));
    return json({ docs, plan: this.plan(uid) });
  }
  get(uid, id) {
    const r = this.row('SELECT * FROM docs WHERE id=? AND uid=?', String(id || ''), uid);
    return r ? json({ doc: this.out(r) }) : json({ error: 'nf', message: 'Topilmadi' }, 404);
  }
  check(uid, kind, tpl, prevTpl) {
    const pl = this.plan(uid);
    const list = kind === 'cv' ? ALL_TPL : ALL_LETTER, free = kind === 'cv' ? FREE_TPL : FREE_LETTER;
    if (!list.includes(tpl)) return json({ error: 'tpl', message: 'Shablon noto‘g‘ri' }, 400);
    // Premium tugagan bo‘lsa ham avval tanlangan shablon saqlanib qoladi (ma’lumot o‘chmaydi), faqat yangisini tanlash yopiq.
    if (!pl.premium && !free.includes(tpl) && tpl !== prevTpl) return json({ error: 'premium', message: 'Bu shablon ONE CV Premium’da' }, 402);
    return null;
  }
  save(uid, b) {
    const kind = b.kind === 'letter' ? 'letter' : 'cv';
    const data = b.data && typeof b.data === 'object' ? b.data : null;
    if (!data) return json({ error: 'bad', message: 'Ma’lumot yo‘q' }, 400);
    const raw = JSON.stringify(data);
    if (raw.length > MAX_DOC) return json({ error: 'big', message: 'CV juda katta (rasmni kichraytiring)' }, 413);
    const title = clean(b.title || data.title, 80) || (kind === 'cv' ? 'Mening CV' : 'Motivatsion xat');
    const tpl = clean(data.tpl || (kind === 'cv' ? 'classic' : 'standard'), 20);
    const now = Date.now();
    if (b.id) {
      const id = String(b.id);
      const r = this.row('SELECT id, kind, tpl, updated FROM docs WHERE id=? AND uid=?', id, uid);
      if (r) {
        if (r.kind !== kind) return json({ error: 'bad', message: 'Turi mos emas' }, 400);
        const bad = this.check(uid, kind, tpl, r.tpl); if (bad) return bad;
        // Oxirgi yozuv yutadi, lekin eski qurilma yangisining ustiga yozib yubormasligi uchun base tekshiriladi.
        if (Number.isFinite(b.base) && b.base < r.updated && !b.force) return json({ error: 'conflict', message: 'Bu CV boshqa qurilmada o‘zgartirilgan', doc: this.out(this.row('SELECT * FROM docs WHERE id=?', id)) }, 409);
        this.sql.exec('UPDATE docs SET title=?, tpl=?, data=?, updated=? WHERE id=? AND uid=?', title, tpl, raw, now, id, uid);
        return json({ ok: true, id, updated: now, created: false });
      }
      if (!ID.test(id)) return json({ error: 'bad', message: 'ID noto‘g‘ri' }, 400);
      if (this.row('SELECT 1 AS x FROM docs WHERE id=?', id)) return json({ error: 'bad', message: 'ID band' }, 409);
      return this.create(uid, kind, id, title, tpl, raw, now);
    }
    return this.create(uid, kind, rand(16), title, tpl, raw, now);
  }
  create(uid, kind, id, title, tpl, raw, now) {
    const pl = this.plan(uid), lim = kind === 'cv' ? pl.cv : pl.letters;
    if (this.count(uid, kind) >= lim) return json({ error: 'limit', message: kind === 'cv' ? `Bepul tarifda ${lim} ta CV saqlanadi. Ko‘proq CV uchun ONE CV Premium.` : `Bepul tarifda ${lim} ta xat saqlanadi. Ko‘proq uchun ONE CV Premium.`, plan: pl }, 402);
    const bad = this.check(uid, kind, tpl, null); if (bad) return bad;
    this.sql.exec('INSERT INTO docs(id, uid, kind, title, tpl, data, created, updated) VALUES(?,?,?,?,?,?,?,?)', id, uid, kind, title, tpl, raw, now, now);
    return json({ ok: true, id, updated: now, created: true });
  }
  dup(uid, b) {
    const r = this.row('SELECT * FROM docs WHERE id=? AND uid=?', String(b.id || ''), uid);
    if (!r) return json({ error: 'nf', message: 'Topilmadi' }, 404);
    let data = {}; try { data = JSON.parse(r.data); } catch {}
    const title = clean(((clean(b.title, 70) || r.title) + ' (nusxa)'), 80); data.title = title;
    const pl = this.plan(uid);
    // Nusxa premium shablonni faqat premium bo‘lsa saqlaydi; aks holda bepul shablonga o‘tadi (ma’lumot to‘liq ko‘chadi).
    let tpl = r.tpl;
    const free = r.kind === 'cv' ? FREE_TPL : FREE_LETTER;
    if (!pl.premium && !free.includes(tpl)) { tpl = free[0]; data.tpl = tpl; }
    const res = this.create(uid, r.kind, rand(16), title, tpl, JSON.stringify(data), Date.now());
    return res;
  }
  del(uid, b) {
    this.sql.exec('DELETE FROM docs WHERE id=? AND uid=?', String(b.id || ''), uid);
    return json({ ok: true });
  }
  activate(uid, until, order) {
    if (!Number.isFinite(until) || until <= Date.now()) return json({ error: 'expired', message: 'Kod muddati tugagan' }, 400);
    const u = this.row('SELECT until, orders FROM users WHERE uid=?', uid);
    const orders = new Set(String(u?.orders || '').split(',').filter(Boolean));
    // Faol premium ustiga yangi buyurtma qo‘shilsa muddat jamlanadi; o‘sha kod qayta kiritilsa hech narsa o‘zgarmaydi.
    const cur = u ? u.until : 0, now = Date.now();
    let newUntil;
    if (order && orders.has(order)) newUntil = Math.max(cur, until);
    else newUntil = cur > now ? cur + (until - now) : until;
    if (order) orders.add(order);
    this.sql.exec(`INSERT INTO users(uid, plan, until, orders) VALUES(?, 'premium', ?, ?) ON CONFLICT(uid) DO UPDATE SET plan='premium', until=excluded.until, orders=excluded.orders`, uid, newUntil, [...orders].slice(-50).join(','));
    return json({ ok: true, plan: this.plan(uid) });
  }

  pdf(b) {
    const name = fname(String(b.name || 'ONE_CV').replace(/\.pdf$/i, '')) + '.pdf';
    if (typeof b.b64 !== 'string') return { err: json({ error: 'bad', message: 'Fayl yo‘q' }, 400) };
    let bin;
    try { bin = Uint8Array.from(atob(b.b64), c => c.charCodeAt(0)); } catch { return { err: json({ error: 'bad', message: 'Fayl buzilgan' }, 400) }; }
    if (!bin.length || bin.length > FILE_MAX) return { err: json({ error: 'big', message: 'PDF juda katta. Rasmni kichraytiring.' }, 413) };
    if (String.fromCharCode(...bin.slice(0, 5)) !== '%PDF-') return { err: json({ error: 'bad', message: 'Bu PDF emas' }, 400) };
    return { name, bin };
  }
  fileAdd(uid, b) {
    const f = this.pdf(b); if (f.err) return f.err;
    const now = Date.now();
    this.sql.exec('DELETE FROM files WHERE exp<?', now);
    this.sql.exec('DELETE FROM files WHERE uid=? AND tok NOT IN (SELECT tok FROM files WHERE uid=? ORDER BY exp DESC LIMIT 4)', uid, uid);
    const tok = rand(24);
    this.sql.exec('INSERT INTO files(tok, uid, name, body, exp) VALUES(?,?,?,?,?)', tok, uid, f.name, f.bin, now + FILE_TTL);
    return json({ url: `${SITE_API}/cv/f/${tok}/${encodeURIComponent(f.name)}`, name: f.name });
  }
  async send(uid, b) {
    const token = this.env.TELEGRAM_BOT_TOKEN;
    if (!token) return json({ error: 'cfg', message: 'Bot sozlanmagan' }, 503);
    const f = this.pdf(b); if (f.err) return f.err;
    const fd = new FormData();
    fd.append('chat_id', uid);
    fd.append('caption', clean(b.caption, 900) || '📄 ONE CV');
    fd.append('document', new Blob([f.bin], { type: 'application/pdf' }), f.name);
    const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) return json({ error: 'tg', message: j.error_code === 403 ? 'Avval @Onegameapp botini ishga tushiring (Start).' : 'Telegram faylni qabul qilmadi. Keyinroq urinib ko‘ring.' }, 502);
    return json({ ok: true });
  }
  file(rest) {
    const [tok] = rest.split('/');
    const r = this.row('SELECT name, body, exp FROM files WHERE tok=?', tok || '');
    if (!r || r.exp < Date.now()) return new Response('Fayl muddati tugagan. ONE CV’dan qayta yuklab oling.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS } });
    return new Response(r.body, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${r.name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...CORS } });
  }
}

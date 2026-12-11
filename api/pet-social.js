// PlayRell Pet World — ijtimoiy server: do'stlar, sovg'alar, haftalik reyting.
// Saqlash: Vercel Blob (bitta JSON fayl), kirish: Telegram WebApp initData (HMAC) tekshiruvi.
// Blob "advanced" amallarini tejash uchun: list ishlatilmaydi, faqat o'zgarish bo'lsa put qilinadi.
const crypto = require('crypto');

const PATH = 'pet-social/world.json';
const MAX_USERS = 4000;
const GIFTS = { treat: 1, vitamin: 1, coins: 1 };
const SPECIES = ['cat', 'dog', 'rabbit', 'hamster', 'panda', 'fox', 'dragon', 'unicorn'];
const ACCS = ['bow', 'hat', 'scarf', 'glasses', 'santa', 'crown'];
const weekNo = (t = Date.now()) => Math.floor((t / 86400000 + 3) / 7);
const dayNo = (t = Date.now()) => Math.floor(t / 86400000);

function verifyInitData(initData, token, maxAgeSec = 86400) {
  if (typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => k + '=' + v).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > maxAgeSec) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return null;
    return user;
  } catch { return null; }
}
// Do'st kodi: Telegram ID oshkor bo'lmaydi
function codeOf(id, token) {
  const d = crypto.createHmac('sha256', 'playrell-pet:' + token).update(String(id)).digest();
  return (d.readUIntBE(0, 5) % 78364164096).toString(36).toUpperCase().padStart(7, '0');
}
const clean = (s, n) => String(s == null ? '' : s).replace(/[<>&"'\u0000-\u001f]/g, '').trim().slice(0, n);
const int = (v, a, b) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : a; };
const isCode = c => typeof c === 'string' && /^[0-9A-Z]{7}$/.test(c);

// ---- Blob ----
let blob = null;
function blobLib() { if (!blob) blob = require('@vercel/blob'); return blob; }
let ACCESS = process.env.PET_BLOB_ACCESS || null; // 'private' | 'public' (aniqlanmasa — sinab ko'riladi)
let mem = null; // { world, etag, at }
async function readWorld(fresh) {
  if (!fresh && mem && Date.now() - mem.at < 15000) return { world: JSON.parse(JSON.stringify(mem.world)), etag: mem.etag };
  const { get } = blobLib();
  const tries = ACCESS ? [ACCESS] : ['private', 'public'];
  let lastErr;
  for (const access of tries) {
    try {
      const r = await get(PATH, { access, useCache: false });
      ACCESS = access;
      if (!r || r.statusCode !== 200) { mem = { world: null, etag: null, at: Date.now() }; return { world: null, etag: null }; }
      const text = await new Response(r.stream).text();
      const world = JSON.parse(text);
      mem = { world, etag: r.blob.etag, at: Date.now() };
      return { world: JSON.parse(text), etag: r.blob.etag };
    } catch (e) { lastErr = e; if (!/access|private|public/i.test(String(e && e.message))) throw e; }
  }
  throw lastErr;
}
async function writeWorld(world, etag) {
  const { put } = blobLib();
  const body = JSON.stringify(world);
  const opts = { access: ACCESS || 'private', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 };
  if (etag) opts.ifMatch = etag;
  try {
    const r = await put(PATH, body, opts);
    mem = { world, etag: r.etag, at: Date.now() };
  } catch (e) {
    if (!ACCESS && /access|private|public/i.test(String(e && e.message))) { ACCESS = 'public'; return writeWorld(world, etag); }
    throw e;
  }
}
// O'qish → o'zgartirish → shartli yozish (ifMatch). Bir vaqtdagi yozuvlar ustma-ust tushmaydi.
async function mutate(fn) {
  for (let i = 0; i < 4; i++) {
    const { world: w0, etag } = await readWorld(i > 0);
    const world = w0 || { v: 1, w: weekNo(), users: {}, last: null };
    const changed = fn(world);
    if (!changed) return world;
    try { await writeWorld(world, etag); return world; }
    catch (e) { if (e && (e.name === 'BlobPreconditionFailedError' || /precondition|412/i.test(String(e.message)))) { mem = null; continue; } throw e; }
  }
  throw new Error('busy');
}
function rollWeek(world) {
  const cur = weekNo();
  if (world.w === cur) return false;
  const top = Object.entries(world.users).filter(([, u]) => u.w === world.w && u.wk > 0).sort((a, b) => b[1].wk - a[1].wk).slice(0, 3).map(([c, u]) => ({ c, n: u.n, pn: u.pn, sp: u.sp, pts: u.wk }));
  world.last = { w: world.w, top }; world.w = cur;
  // eski, faolsiz foydalanuvchilarni tozalash
  const ids = Object.keys(world.users);
  if (ids.length > MAX_USERS * 0.9) ids.sort((a, b) => (world.users[a].t || 0) - (world.users[b].t || 0)).slice(0, ids.length - Math.floor(MAX_USERS * 0.8)).forEach(c => delete world.users[c]);
  return true;
}
const pub = (c, u) => u && { c, n: u.n, pn: u.pn, sp: u.sp, lv: u.lv, acc: u.acc || null, wk: u.w === weekNo() ? u.wk : 0, t: u.t };
function board(world, me) {
  const cur = weekNo();
  const all = Object.entries(world.users).filter(([, u]) => u.w === cur && u.wk > 0).sort((a, b) => b[1].wk - a[1].wk);
  const rank = all.findIndex(([c]) => c === me);
  return { top: all.slice(0, 20).map(([c, u]) => pub(c, u)), rank: rank >= 0 ? rank + 1 : null, total: all.length };
}
function reply(world, me, friends) {
  const u = world.users[me];
  return {
    ok: true, code: me, week: weekNo(), board: board(world, me), last: world.last || null,
    inbox: (u && u.inbox) || [],
    friends: (Array.isArray(friends) ? friends : []).filter(isCode).slice(0, 50).map(c => pub(c, world.users[c])).filter(Boolean),
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST' });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !process.env.BLOB_STORE_ID && !process.env.BLOB_READ_WRITE_TOKEN) return res.status(503).json({ error: 'Server sozlanmagan' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'Bad request' });
  const user = verifyInitData(body.initData, token);
  if (!user) return res.status(401).json({ error: 'Telegram orqali kiring' });
  const me = codeOf(user.id, token);
  const fn = clean(user.first_name, 24) || 'Do‘st';
  try {
    if (body.action === 'get') {
      const { world } = await readWorld(false);
      const w = world || { v: 1, w: weekNo(), users: {}, last: null };
      return res.status(200).json(reply(w, me, body.friends));
    }
    if (body.action === 'find') {
      const c = String(body.code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
      if (!isCode(c)) return res.status(400).json({ error: 'Kod 7 belgidan iborat' });
      if (c === me) return res.status(400).json({ error: 'Bu sizning kodingiz 🙂' });
      const { world } = await readWorld(false);
      const p = world && pub(c, world.users[c]);
      if (!p) return res.status(404).json({ error: 'Bunday kod topilmadi' });
      return res.status(200).json({ ok: true, friend: p });
    }
    if (body.action === 'sync') {
      const p = body.profile || {};
      const claim = Array.isArray(body.claim) ? body.claim.slice(0, 30).map(String) : [];
      const cur = weekNo();
      const world = await mutate(w => {
        let changed = rollWeek(w);
        const old = w.users[me] || {};
        const next = {
          ...old, n: fn, pn: clean(p.pn, 16) || 'Pet', sp: SPECIES.includes(p.sp) ? p.sp : 'cat', lv: int(p.lv, 1, 99),
          acc: ACCS.includes(p.acc) ? p.acc : null, w: cur, wk: int(p.w === cur ? p.wk : 0, 0, 50000),
        };
        if (old.w === cur) next.wk = Math.max(old.wk || 0, next.wk);
        const before = JSON.stringify([old.n, old.pn, old.sp, old.lv, old.acc, old.w, old.wk]);
        const after = JSON.stringify([next.n, next.pn, next.sp, next.lv, next.acc, next.w, next.wk]);
        const inbox = (old.inbox || []).filter(g => !claim.includes(g.id));
        if (inbox.length !== (old.inbox || []).length) changed = true;
        next.inbox = inbox;
        // profil o'zgarmagan bo'lsa yoki juda tez-tez bo'lsa — yozmaymiz (Blob limitini tejash)
        const recent = old.t && Date.now() - old.t < 4 * 60 * 1000;
        if (before !== after && (!recent || !old.n)) changed = true;
        if (changed) { next.t = Date.now(); w.users[me] = next; }
        return changed;
      });
      return res.status(200).json(reply(world, me, body.friends));
    }
    if (body.action === 'gift') {
      const to = String(body.to || ''), g = String(body.gift || '');
      if (!isCode(to) || to === me || !GIFTS[g]) return res.status(400).json({ error: 'Noto‘g‘ri sovg‘a' });
      let err = null;
      const world = await mutate(w => {
        rollWeek(w);
        const target = w.users[to]; if (!target) { err = [404, 'Do‘st topilmadi']; return false; }
        const mine = w.users[me] || (w.users[me] = { n: fn, pn: 'Pet', sp: 'cat', lv: 1, w: weekNo(), wk: 0, t: Date.now(), inbox: [] });
        const d = dayNo();
        if (!mine.gd || mine.gd.d !== d) mine.gd = { d, n: 0 };
        if (mine.gd.n >= 10) { err = [429, 'Bugun 10 ta sovg‘a yubordingiz — ertaga yana']; return false; }
        mine.gd.n++;
        target.inbox = (target.inbox || []).slice(-19);
        target.inbox.push({ id: crypto.randomBytes(5).toString('hex'), g, from: fn, fc: me, t: Date.now() });
        return true;
      });
      if (err) return res.status(err[0]).json({ error: err[1] });
      return res.status(200).json({ ok: true, ...reply(world, me, body.friends) });
    }
    return res.status(400).json({ error: 'Noma’lum amal' });
  } catch (e) {
    console.error('pet-social', e && e.name, e && e.message);
    return res.status(503).json({ error: 'Ijtimoiy server vaqtincha band' });
  }
};
module.exports.verifyInitData = verifyInitData;
module.exports.codeOf = codeOf;

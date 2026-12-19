// ONE · Sovg‘a ruletkasi — server (Cloudflare Worker + Durable Object SQLite).
// Marshrutlar (playrell-mars worker):
//   /rul/api/<op>  → ilova (Telegram initData server tomonda tekshiriladi)
//   /rul/bot       → bot.js dan imzoli so‘rov (X-Sig = HMAC-SHA256(token, body)): do‘st taklifi
//   /rul/health    → holat
// Qoidalar: coin sotilmaydi (faqat faollik uchun beriladi) → pul tikish yo‘q. Natijani faqat server tanlaydi
// (crypto.getRandomValues). Ehtimollar ochiq. Telegram sovg‘alari bot Stars balansidan sendGift bilan yuboriladi;
// haftalik limit / balans yetmasa sovg‘a qatori ochiq "tugadi" bo‘ladi va uning foizi coinga o‘tadi.

const TZ = 5 * 3600e3; // Toshkent
const NEWS = '@onegame_news';
const OWNER_USERNAME = 'by_timur';
const DAILY = 5,
  REF_COINS = 30,
  REF_DAYS = 3,
  REF_PER_DAY = 5,
  GAME_COINS = 2,
  GAME_DAY_CAP = 20;

// Telegram sovg‘alari (🍾 yo‘q). emoji — getAvailableGifts dagi sticker.emoji bo‘yicha moslash uchun.
export const GIFTS = {
  heart: { stars: 15, emoji: ['💝', '❤'], price: 1500 },
  teddy: { stars: 15, emoji: ['🧸'], price: 1500 },
  box: { stars: 25, emoji: ['🎁'], price: 2500 },
  rose: { stars: 25, emoji: ['🌹'], price: 2500 },
  cake: { stars: 50, emoji: ['🎂'], price: 5000 },
  bouquet: { stars: 50, emoji: ['💐'], price: 5000 },
  rocket: { stars: 50, emoji: ['🚀'], price: 5000 },
  trophy: { stars: 100, emoji: ['🏆'] },
  ring: { stars: 100, emoji: ['💍'] },
  diamond: { stars: 100, emoji: ['💎'] },
  // Telegram Premium: bot giftPremiumSubscription bilan faqat 3/6/12 oy (1000/1500/2500⭐). 1 oy — admin qo‘lda beradi.
  p1: { stars: 0, months: 1, price: 20000, manual: true },
  p3: { stars: 1000, months: 3, price: 60000 },
  p6: { stars: 1500, months: 6, price: 100000 },
  p12: { stars: 2500, months: 12, price: 180000 }
};
export const PREM = ['p1', 'p3', 'p6', 'p12'];
export const SHOP = ['heart', 'teddy', 'box', 'rose', 'cake', 'bouquet', 'rocket', ...PREM];
// Baraban: vazn 10 000 dan (0,01%). c = coin, g = Telegram sovg‘a.
export const TIERS = {
  free: {
    cost: 0,
    items: [
      { c: 5, w: 4000 },
      { c: 10, w: 3000 },
      { c: 20, w: 1800 },
      { c: 50, w: 800 },
      { c: 100, w: 350 },
      { c: 500, w: 50 }
    ]
  },
  t10: {
    cost: 10,
    items: [
      { c: 5, w: 4800 },
      { c: 10, w: 3000 },
      { c: 15, w: 1400 },
      { c: 20, w: 650 },
      { c: 50, w: 150 }
    ]
  },
  t50: {
    cost: 50,
    items: [
      { c: 20, w: 4500 },
      { c: 40, w: 2800 },
      { c: 60, w: 1500 },
      { c: 100, w: 870 },
      { c: 200, w: 300 },
      { g: 'trophy', w: 10 },
      { g: 'ring', w: 10 },
      { g: 'diamond', w: 10 }
    ]
  },
  t100: {
    cost: 100,
    items: [
      { c: 40, w: 4600 },
      { c: 70, w: 2800 },
      { c: 120, w: 1400 },
      { c: 200, w: 750 },
      { c: 400, w: 300 },
      { c: 1000, w: 50 },
      { g: 'trophy', w: 34 },
      { g: 'ring', w: 33 },
      { g: 'diamond', w: 33 }
    ]
  }
};
const DEF_CFG = { drumWeek: 3, shopStock: 10, premStock: 2, userShopWeek: 1, userDrumWeek: 1, giftsOn: true, shopOn: true };

// ---------- yordamchilar
const enc = s => new TextEncoder().encode(s);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign'
  ]);
  return crypto.subtle.sign('HMAC', k, enc(data));
}
const same = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return !d;
};
async function verifyTelegram(initData, token) {
  if (!token || typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  try {
    const p = new URLSearchParams(initData);
    const hash = p.get('hash');
    if (!/^[0-9a-f]{64}$/.test(hash || '')) return null;
    p.delete('hash');
    const check = [...p.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secret = await hmac('WebAppData', token);
    if (!same(hex(await hmac(new Uint8Array(secret), check)), hash)) return null;
    const auth = Number(p.get('auth_date')),
      now = Date.now() / 1000;
    if (!Number.isFinite(auth) || auth > now + 60 || now - auth > 7 * 86400) return null;
    const u = JSON.parse(p.get('user') || 'null');
    if (!u || !Number.isSafeInteger(u.id) || u.id <= 0) return null;
    return {
      id: String(u.id),
      name: String(u.first_name || '').slice(0, 40),
      uname: String(u.username || '').slice(0, 40)
    };
  } catch {
    return null;
  }
}
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Init-Data',
  'Access-Control-Max-Age': '86400'
};
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS }
  });
class E extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const bad = (code, m = code) => new E(400, code, m);
const dayIdx = ms => Math.floor((ms + TZ) / 86400e3); // Toshkent kuni
const weekIdx = ms => Math.floor((dayIdx(ms) + 3) / 7); // dushanbadan boshlanadi (1970-01-01 payshanba)
const weekEnd = ms => (weekIdx(ms) + 1) * 7 * 86400e3 - 3 * 86400e3 - TZ;
const dayEnd = ms => (dayIdx(ms) + 1) * 86400e3 - TZ;
function rnd(n) {
  // xolis tasodif [0, n)
  const lim = Math.floor(0x100000000 / n) * n;
  const a = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(a);
    if (a[0] < lim) return a[0] % n;
  }
}
const rid = () => {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return [...a].map(b => '23456789abcdefghjkmnpqrstuvwxyz'[b % 31]).join('');
};
const itemKey = it => (it.g ? 'g_' + it.g : 'c' + it.c);

// =====================================================================================
export async function handleRul(req, env) {
  const url = new URL(req.url),
    p = url.pathname;
  if (!p.startsWith('/rul/')) return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (p === '/rul/health') return json({ service: 'one-ruletka', ok: true, tg: !!env.TELEGRAM_BOT_TOKEN });
  if (!env.RUL) return json({ error: 'cfg', message: 'Server sozlanmagan' }, 503);
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return json({ error: 'cfg' }, 503);
  const stub = env.RUL.get(env.RUL.idFromName('one-rul-1'));
  if (p === '/rul/bot') {
    if (req.method !== 'POST') return json({ ok: false }, 405);
    const body = await req.text();
    if (body.length > 8000) return json({ ok: false }, 413);
    if (!same(String(req.headers.get('X-Sig') || ''), hex(await hmac(token, body)))) return json({ ok: false, error: 'sig' }, 401);
    return stub.fetch('https://rul/bot', { method: 'POST', body });
  }
  if (!p.startsWith('/rul/api/')) return json({ error: 'nf' }, 404);
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const user = await verifyTelegram(req.headers.get('X-Init-Data') || '', token);
  if (!user) return json({ error: 'auth', message: 'Telegram orqali oching' }, 401);
  const body = await req.text();
  if (body.length > 4000) return json({ error: 'big' }, 413);
  return stub.fetch('https://rul/api/' + p.slice(9), {
    method: 'POST',
    headers: { 'X-User': encodeURIComponent(JSON.stringify(user)) },
    body
  });
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS rul_users(uid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', uname TEXT NOT NULL DEFAULT '',
    coins INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0, spins INTEGER NOT NULL DEFAULT 0,
    bonus_day INTEGER NOT NULL DEFAULT 0, free_day INTEGER NOT NULL DEFAULT 0, last_day INTEGER NOT NULL DEFAULT 0,
    frozen INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rul_week(uid TEXT NOT NULL, week INTEGER NOT NULL, earned INTEGER NOT NULL DEFAULT 0,
    drum_gifts INTEGER NOT NULL DEFAULT 0, buys INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(uid, week))`,
  'CREATE INDEX IF NOT EXISTS rw_top ON rul_week(week, earned)',
  `CREATE TABLE IF NOT EXISTS rul_spins(id TEXT PRIMARY KEY, uid TEXT NOT NULL, tier TEXT NOT NULL, cost INTEGER NOT NULL,
    item TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 0, gift_id TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS rs_uid ON rul_spins(uid, created)',
  'CREATE INDEX IF NOT EXISTS rs_time ON rul_spins(created)',
  `CREATE TABLE IF NOT EXISTS rul_log(id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, delta INTEGER NOT NULL,
    reason TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', bal INTEGER NOT NULL, created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS rl_uid ON rul_log(uid, id)',
  `CREATE TABLE IF NOT EXISTS rul_gifts(id TEXT PRIMARY KEY, uid TEXT NOT NULL, gift TEXT NOT NULL, stars INTEGER NOT NULL,
    source TEXT NOT NULL, coins INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
    err TEXT NOT NULL DEFAULT '', week INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS rg_uid ON rul_gifts(uid, created)',
  'CREATE INDEX IF NOT EXISTS rg_status ON rul_gifts(status)',
  `CREATE TABLE IF NOT EXISTS rul_ref(uid TEXT PRIMARY KEY, inviter TEXT NOT NULL, state TEXT NOT NULL, days INTEGER NOT NULL DEFAULT 0,
    last_day INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS rr_inv ON rul_ref(inviter, created)',
  `CREATE TABLE IF NOT EXISTS rul_kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)`
];

export class OneRuletka {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.ready = false;
    this.rl = new Map();
    this.starCache = null; // {amount, at}
  }
  rows(q, ...a) {
    return this.sql.exec(q, ...a).toArray();
  }
  row(q, ...a) {
    return this.rows(q, ...a)[0] || null;
  }
  run(q, ...a) {
    this.sql.exec(q, ...a);
  }
  kv(k, v) {
    if (v === undefined) {
      const r = this.row('SELECT v FROM rul_kv WHERE k=?', k);
      return r ? JSON.parse(r.v) : null;
    }
    this.run('INSERT INTO rul_kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v));
    return v;
  }
  init() {
    if (this.ready) return;
    for (const q of SCHEMA) this.sql.exec(q);
    this.ready = true;
  }
  cfg() {
    return { ...DEF_CFG, ...(this.kv('cfg') || {}) };
  }
  now() {
    return Date.now() + (this.testOffset || 0); // testOffset faqat lokal sinovda (RUL_TEST=1)
  }
  async tg(method, body) {
    const base = this.env.TG_API || 'https://api.telegram.org';
    try {
      const r = await fetch(`${base}/bot${this.env.TELEGRAM_BOT_TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal: AbortSignal.timeout(8000)
      });
      return await r.json().catch(() => ({ ok: false, error_code: r.status }));
    } catch (e) {
      return { ok: false, error_code: 0, description: String(e).slice(0, 120) };
    }
  }

  // ---------- Telegram: balans, katalog
  async stars(force = false) {
    const t = Date.now();
    if (!force && this.starCache && t - this.starCache.at < 90e3) return this.starCache.amount;
    const r = await this.tg('getMyStarBalance');
    const amount = r.ok && Number.isFinite(Number(r.result?.amount)) ? Number(r.result.amount) : null;
    if (amount === null && this.starCache && t - this.starCache.at < 600e3) return this.starCache.amount;
    this.starCache = { amount, at: t };
    return amount;
  }
  reserved() {
    return Number(this.row("SELECT COALESCE(SUM(stars),0) s FROM rul_gifts WHERE status IN ('pending','sending')").s) || 0;
  }
  async starsFree(force) {
    const b = await this.stars(force);
    return b === null ? null : b - this.reserved();
  }
  async catalog(force = false) {
    const c = this.kv('catalog');
    if (!force && c && Date.now() - c.at < 6 * 3600e3) return c.map;
    const r = await this.tg('getAvailableGifts');
    if (!r.ok || !Array.isArray(r.result?.gifts)) return c ? c.map : {};
    const map = {};
    for (const [k, g] of Object.entries(GIFTS)) {
      if (!g.emoji) continue; // Premium katalogda emas
      const m = r.result.gifts.find(
        x =>
          Number(x.star_count) === g.stars &&
          g.emoji.some(e => String(x.sticker?.emoji || '').startsWith(e)) &&
          (x.remaining_count === undefined || x.remaining_count > 0)
      );
      if (m) map[k] = String(m.id);
    }
    this.kv('catalog', { at: Date.now(), map });
    return map;
  }

  // ---------- hisob
  isAdmin(u) {
    const list = String(this.env.ADMIN_IDS || '')
      .split(/[\s,]+/)
      .filter(x => /^\d{3,16}$/.test(x));
    if (list.length) return list.includes(u.id);
    const locked = this.kv('admin_id');
    if (locked) return locked === u.id;
    if (u.uname.toLowerCase() === OWNER_USERNAME) {
      this.kv('admin_id', u.id);
      return true;
    }
    return false;
  }
  user(uid) {
    return this.row('SELECT * FROM rul_users WHERE uid=?', uid);
  }
  credit(uid, delta, reason, ref = '') {
    // faqat transaction ichida chaqiriladi
    const u = this.user(uid);
    const bal = u.coins + delta;
    if (bal < 0) throw bad('coins', 'Coin yetarli emas');
    const t = this.now();
    this.run(
      'UPDATE rul_users SET coins=?, earned=earned+?, updated=? WHERE uid=?',
      bal,
      delta > 0 && reason !== 'refund' ? delta : 0,
      t,
      uid
    );
    this.run('INSERT INTO rul_log(uid, delta, reason, ref, bal, created) VALUES(?,?,?,?,?,?)', uid, delta, reason, ref, bal, t);
    if (delta > 0 && reason !== 'refund') {
      const w = weekIdx(t);
      this.run(
        'INSERT INTO rul_week(uid, week, earned) VALUES(?,?,?) ON CONFLICT(uid, week) DO UPDATE SET earned=earned+excluded.earned',
        uid,
        w,
        delta
      );
    }
    return bal;
  }
  wk(uid, w) {
    return this.row('SELECT * FROM rul_week WHERE uid=? AND week=?', uid, w) || { earned: 0, drum_gifts: 0, buys: 0 };
  }
  // Kirish: hisob yaratish, kunlik bonus, taklif faolligi
  touch(u) {
    const t = this.now(),
      d = dayIdx(t);
    let me = this.user(u.id);
    const out = { bonus: 0 };
    this.ctx.storage.transactionSync(() => {
      if (!me) {
        this.run('INSERT INTO rul_users(uid, name, uname, created, updated) VALUES(?,?,?,?,?)', u.id, u.name, u.uname, t, t);
        me = this.user(u.id);
      } else if (me.name !== u.name || me.uname !== u.uname)
        this.run('UPDATE rul_users SET name=?, uname=? WHERE uid=?', u.name, u.uname, u.id);
      if (!me.frozen && me.bonus_day !== d) {
        this.run('UPDATE rul_users SET bonus_day=? WHERE uid=?', d, u.id);
        this.credit(u.id, DAILY, 'daily');
        out.bonus = DAILY;
      }
      if (me.last_day !== d) {
        this.run('UPDATE rul_users SET last_day=? WHERE uid=?', d, u.id);
        const rf = this.row("SELECT * FROM rul_ref WHERE uid=? AND state='pending'", u.id);
        if (rf && rf.last_day !== d) this.run('UPDATE rul_ref SET days=days+1, last_day=?, updated=? WHERE uid=?', d, t, u.id);
      }
    });
    return out;
  }
  async refCheck(uid) {
    const rf = this.row("SELECT * FROM rul_ref WHERE uid=? AND state='pending'", uid);
    if (!rf || rf.days < REF_DAYS) return;
    const inv = this.user(rf.inviter);
    if (!inv || inv.frozen) {
      this.run("UPDATE rul_ref SET state='void', updated=? WHERE uid=?", this.now(), uid);
      return;
    }
    const m = await this.tg('getChatMember', { chat_id: NEWS, user_id: Number(uid) });
    if (!m.ok) return; // keyinroq qayta tekshiriladi
    const st = m.result?.status;
    const ok = ['creator', 'administrator', 'member'].includes(st) || (st === 'restricted' && m.result.is_member);
    if (!ok) return;
    this.ctx.storage.transactionSync(() => {
      const again = this.row("SELECT state FROM rul_ref WHERE uid=? AND state='pending'", uid);
      if (!again) return;
      this.run("UPDATE rul_ref SET state='paid', updated=? WHERE uid=?", this.now(), uid);
      this.credit(rf.inviter, REF_COINS, 'ref', uid);
    });
  }

  // ---------- baraban
  async tierView(uid, force = false) {
    const t = this.now(),
      w = weekIdx(t),
      cfg = this.cfg();
    const drumUsed = Number(this.row("SELECT COUNT(*) n FROM rul_gifts WHERE source='drum' AND week=? AND status!='refunded'", w).n);
    const mine = this.wk(uid, w);
    let why = '';
    if (!cfg.giftsOn) why = 'off';
    else if (drumUsed >= cfg.drumWeek) why = 'week';
    else if (mine.drum_gifts >= cfg.userDrumWeek) why = 'mine';
    let free = null,
      cat = {};
    if (!why) {
      free = await this.starsFree(force);
      cat = await this.catalog();
    }
    const out = {};
    for (const [k, tier] of Object.entries(TIERS)) {
      let moved = 0;
      const items = tier.items.map(it => {
        const o = { k: itemKey(it), w: it.w };
        if (it.c) o.c = it.c;
        if (it.g) {
          o.g = it.g;
          o.stars = GIFTS[it.g].stars;
          let w2 = why;
          if (!w2 && !cat[it.g]) w2 = 'catalog';
          if (!w2 && (free === null || free < GIFTS[it.g].stars)) w2 = 'stars';
          if (w2) {
            o.off = w2;
            moved += it.w;
            o.w = 0;
          }
        }
        return o;
      });
      if (moved) items[0].w += moved; // o‘chgan sovg‘a foizi eng ko‘p chiqadigan coin qatoriga o‘tadi
      out[k] = { cost: tier.cost, items };
    }
    return out;
  }
  async spin(u, body) {
    const tier = String(body.tier || '');
    if (!TIERS[tier]) throw bad('tier');
    const me = this.user(u.id);
    if (me.frozen) throw new E(403, 'frozen', 'Hisob vaqtincha to‘xtatilgan');
    const t = this.now(),
      d = dayIdx(t),
      w = weekIdx(t);
    if (tier === 'free' && me.free_day === d) throw bad('free_used', 'Bugungi bepul aylantirish ishlatilgan');
    if (me.coins < TIERS[tier].cost) throw bad('coins', 'Coin yetarli emas');
    const view = (await this.tierView(u.id))[tier];
    const total = view.items.reduce((s, x) => s + x.w, 0);
    let r = rnd(total),
      idx = 0;
    while (r >= view.items[idx].w) r -= view.items[idx++].w;
    const it = view.items[idx];
    const id = rid();
    let gift = null;
    this.ctx.storage.transactionSync(() => {
      const cur = this.user(u.id); // qayta tekshiruv (bir vaqtda 2 so‘rov)
      if (tier === 'free' && cur.free_day === d) throw bad('free_used', 'Bugungi bepul aylantirish ishlatilgan');
      if (cur.coins < TIERS[tier].cost) throw bad('coins', 'Coin yetarli emas');
      if (tier === 'free') this.run('UPDATE rul_users SET free_day=? WHERE uid=?', d, u.id);
      else this.credit(u.id, -TIERS[tier].cost, 'spin', id);
      this.run('UPDATE rul_users SET spins=spins+1 WHERE uid=?', u.id);
      if (it.c) this.credit(u.id, it.c, 'win', id);
      if (it.g) {
        gift = { id: rid(), gift: it.g, stars: GIFTS[it.g].stars };
        this.run(
          "INSERT INTO rul_gifts(id, uid, gift, stars, source, status, week, created, updated) VALUES(?,?,?,?,'drum','pending',?,?,?)",
          gift.id,
          u.id,
          it.g,
          gift.stars,
          w,
          t,
          t
        );
        this.run(
          'INSERT INTO rul_week(uid, week, drum_gifts) VALUES(?,?,1) ON CONFLICT(uid, week) DO UPDATE SET drum_gifts=drum_gifts+1',
          u.id,
          w
        );
      }
      this.run(
        'INSERT INTO rul_spins(id, uid, tier, cost, item, coins, gift_id, created) VALUES(?,?,?,?,?,?,?,?)',
        id,
        u.id,
        tier,
        TIERS[tier].cost,
        it.k,
        it.c || 0,
        gift?.id || '',
        t
      );
    });
    let giftStatus = null;
    if (gift) giftStatus = await this.deliver(gift.id);
    return { idx, item: { k: it.k, c: it.c || 0, g: it.g || '' }, gift: gift ? { id: gift.id, status: giftStatus } : null, me: await this.meView(u) };
  }
  // Sovg‘ani yuborish: drum — muvaffaqiyatsiz bo‘lsa navbatda qoladi (alarm qayta urinadi); shop — darhol coin qaytariladi
  async deliver(id) {
    const g = this.row('SELECT * FROM rul_gifts WHERE id=?', id);
    if (!g || !['pending', 'failed'].includes(g.status)) return g?.status || 'none';
    const t = this.now();
    const G = GIFTS[g.gift] || {};
    if (G.manual) {
      // 1 oylik Premium: admin o‘zi beradi — navbatga qo‘yiladi va adminga xabar ketadi
      this.run("UPDATE rul_gifts SET status='manual', updated=? WHERE id=?", t, id);
      await this.notifyAdmin(g);
      return 'manual';
    }
    this.run("UPDATE rul_gifts SET status='sending', tries=tries+1, updated=? WHERE id=?", t, id);
    let r;
    if (G.months) r = await this.tg('giftPremiumSubscription', { user_id: Number(g.uid), month_count: G.months, star_count: G.stars, text: 'ONE · Sovg‘a ruletkasi 🎡' });
    else {
      const cat = await this.catalog();
      if (!cat[g.gift]) r = { ok: false, description: 'catalog' };
      else r = await this.tg('sendGift', { user_id: Number(g.uid), gift_id: cat[g.gift], text: 'ONE · Sovg‘a ruletkasi 🎡' });
    }
    if (r.ok) {
      this.run("UPDATE rul_gifts SET status='sent', err='', updated=? WHERE id=?", this.now(), id);
      this.starCache = null;
      return 'sent';
    }
    const err = String(r.description || r.error_code || 'err').slice(0, 160);
    this.starCache = null; // balans qayta so‘raladi
    if (g.source === 'shop') {
      this.ctx.storage.transactionSync(() => {
        this.run("UPDATE rul_gifts SET status='refunded', err=?, updated=? WHERE id=?", err, this.now(), id);
        this.credit(g.uid, g.coins, 'refund', id);
        this.run('UPDATE rul_week SET buys=MAX(0,buys-1) WHERE uid=? AND week=?', g.uid, g.week);
      });
      return 'refunded';
    }
    const st = g.tries + 1 >= 24 ? 'failed' : 'pending';
    this.run('UPDATE rul_gifts SET status=?, err=?, updated=? WHERE id=?', st, err, this.now(), id);
    if (st === 'pending') await this.ctx.storage.setAlarm(Date.now() + 10 * 60e3);
    return st;
  }
  adminId() {
    const list = String(this.env.ADMIN_IDS || '').split(/[\s,]+/).filter(x => /^\d{3,16}$/.test(x));
    return list[0] || this.kv('admin_id') || null;
  }
  async notifyAdmin(g) {
    const a = this.adminId();
    if (!a) return;
    const u = this.user(g.uid) || {};
    const who = `${String(u.name || 'ONE').slice(0, 40)}${u.uname ? ' @' + u.uname : ''}`;
    await this.tg('sendMessage', {
      chat_id: Number(a),
      text: `⭐ Telegram Premium · ${GIFTS[g.gift].months} oy\n👤 ${who}\n🆔 ${g.uid}\n🪙 ${g.coins} coin yechildi\n\nPremium’ni sovg‘a qilgach: 🎡 Ruletka boshqaruvi → ✓`,
      reply_markup: { inline_keyboard: [[{ text: '👤 Profil', url: 'tg://user?id=' + g.uid }]] }
    });
  }
  async alarm() {
    this.init();
    const list = this.rows("SELECT id FROM rul_gifts WHERE status='pending' AND source='drum' ORDER BY created LIMIT 20");
    for (const g of list) await this.deliver(g.id);
    if (this.row("SELECT 1 FROM rul_gifts WHERE status='pending' LIMIT 1")) await this.ctx.storage.setAlarm(Date.now() + 10 * 60e3);
  }

  // ---------- do‘kon
  async shopView(uid) {
    const t = this.now(),
      w = weekIdx(t),
      cfg = this.cfg();
    const sold = Object.fromEntries(
      this.rows("SELECT gift, COUNT(*) n FROM rul_gifts WHERE source='shop' AND week=? AND status!='refunded' GROUP BY gift", w).map(r => [
        r.gift,
        Number(r.n)
      ])
    );
    const free = cfg.shopOn ? await this.starsFree() : null;
    const cat = cfg.shopOn ? await this.catalog() : {};
    const mine = this.wk(uid, w);
    return {
      on: cfg.shopOn,
      mineLeft: Math.max(0, cfg.userShopWeek - mine.buys),
      perUser: cfg.userShopWeek,
      reset: weekEnd(t),
      items: SHOP.map(k => {
        const G = GIFTS[k],
          stock = G.months ? cfg.premStock : cfg.shopStock;
        const left = Math.max(0, stock - (sold[k] || 0));
        let off = '';
        if (!cfg.shopOn) off = 'off';
        else if (!left) off = 'sold';
        else if (!G.months && !cat[k]) off = 'catalog';
        else if (!G.manual && (free === null || free < G.stars)) off = 'stars';
        return { k, stars: G.stars, months: G.months || 0, price: G.price, left, stock, off };
      })
    };
  }
  async buy(u, body) {
    const k = String(body.gift || '');
    if (!SHOP.includes(k)) throw bad('gift');
    const me = this.user(u.id);
    if (me.frozen) throw new E(403, 'frozen', 'Hisob vaqtincha to‘xtatilgan');
    const view = await this.shopView(u.id);
    const it = view.items.find(x => x.k === k);
    if (it.off) throw bad(it.off, 'Hozir almashtirib bo‘lmaydi');
    if (view.mineLeft <= 0) throw bad('limit', 'Bu hafta almashtirish limiti tugagan');
    const t = this.now(),
      w = weekIdx(t),
      id = rid();
    this.ctx.storage.transactionSync(() => {
      this.credit(u.id, -it.price, 'shop', id);
      this.run(
        "INSERT INTO rul_gifts(id, uid, gift, stars, source, coins, status, week, created, updated) VALUES(?,?,?,?,'shop',?,'pending',?,?,?)",
        id,
        u.id,
        k,
        it.stars,
        it.price,
        w,
        t,
        t
      );
      this.run('INSERT INTO rul_week(uid, week, buys) VALUES(?,?,1) ON CONFLICT(uid, week) DO UPDATE SET buys=buys+1', u.id, w);
    });
    const status = await this.deliver(id);
    return { status, me: await this.meView(u), shop: await this.shopView(u.id) };
  }

  // ---------- ko‘rinishlar
  async meView(u) {
    const me = this.user(u.id),
      t = this.now();
    const refs = this.rows('SELECT state, COUNT(*) n FROM rul_ref WHERE inviter=? GROUP BY state', u.id);
    const rc = Object.fromEntries(refs.map(r => [r.state, Number(r.n)]));
    return {
      coins: me.coins,
      earned: me.earned,
      week: this.wk(u.id, weekIdx(t)).earned,
      spins: me.spins,
      freeOk: me.free_day !== dayIdx(t) && !me.frozen,
      nextFree: dayEnd(t),
      frozen: !!me.frozen,
      refs: { pending: rc.pending || 0, paid: rc.paid || 0 },
      now: t
    };
  }
  top(uid) {
    const t = this.now(),
      w = weekIdx(t);
    const list = this.rows(
      'SELECT w.uid, w.earned, u.name FROM rul_week w JOIN rul_users u ON u.uid=w.uid WHERE w.week=? AND w.earned>0 AND u.frozen=0 ORDER BY w.earned DESC, w.uid LIMIT 50',
      w
    );
    const mine = this.wk(uid, w).earned;
    const rank = mine ? Number(this.row('SELECT COUNT(*) n FROM rul_week WHERE week=? AND earned>?', w, mine).n) + 1 : 0;
    return {
      list: list.map((r, i) => ({ n: i + 1, name: r.name || 'ONE', earned: r.earned, me: r.uid === uid })),
      mine,
      rank,
      reset: weekEnd(t)
    };
  }
  history(uid) {
    return {
      spins: this.rows('SELECT tier, cost, item, coins, created FROM rul_spins WHERE uid=? ORDER BY created DESC LIMIT 30', uid),
      log: this.rows('SELECT delta, reason, bal, created FROM rul_log WHERE uid=? ORDER BY id DESC LIMIT 40', uid),
      gifts: this.rows('SELECT id, gift, stars, source, status, created FROM rul_gifts WHERE uid=? ORDER BY created DESC LIMIT 30', uid)
    };
  }

  // ---------- admin
  async admState(force = true) {
    const t = this.now(),
      w = weekIdx(t),
      d0 = dayIdx(t) * 86400e3 - TZ;
    const balance = await this.stars(force);
    const q = (s, ...a) => Number(this.row(s, ...a)?.n || 0);
    return {
      cfg: this.cfg(),
      balance,
      reserved: this.reserved(),
      catalog: await this.catalog(force),
      users: q('SELECT COUNT(*) n FROM rul_users'),
      today: {
        spins: q('SELECT COUNT(*) n FROM rul_spins WHERE created>=?', d0),
        active: q('SELECT COUNT(*) n FROM rul_users WHERE last_day=?', dayIdx(t))
      },
      week: {
        spins: q('SELECT COUNT(*) n FROM rul_spins WHERE created>=?', weekEnd(t) - 7 * 86400e3),
        coinsIn: q('SELECT COALESCE(SUM(earned),0) n FROM rul_week WHERE week=?', w),
        sent: q("SELECT COUNT(*) n FROM rul_gifts WHERE week=? AND status='sent'", w),
        starsSent: q("SELECT COALESCE(SUM(stars),0) n FROM rul_gifts WHERE week=? AND status='sent'", w)
      },
      coinsTotal: q('SELECT COALESCE(SUM(coins),0) n FROM rul_users'),
      gifts: this.rows(
        "SELECT g.id, g.uid, u.name, g.gift, g.stars, g.source, g.status, g.tries, g.err, g.created FROM rul_gifts g LEFT JOIN rul_users u ON u.uid=g.uid WHERE g.status IN ('pending','failed','sending','manual') OR g.created>? ORDER BY g.created DESC LIMIT 40",
        t - 7 * 86400e3
      )
    };
  }
  async admin(op, body) {
    if (op === 'adm_state') return this.admState(true);
    if (op === 'adm_cfg') {
      const c = this.cfg(),
        n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v))));
      if (body.drumWeek !== undefined) c.drumWeek = n(body.drumWeek, 0, 100);
      if (body.shopStock !== undefined) c.shopStock = n(body.shopStock, 0, 500);
      if (body.premStock !== undefined) c.premStock = n(body.premStock, 0, 100);
      if (body.userShopWeek !== undefined) c.userShopWeek = n(body.userShopWeek, 0, 10);
      if (body.userDrumWeek !== undefined) c.userDrumWeek = n(body.userDrumWeek, 0, 10);
      if (body.giftsOn !== undefined) c.giftsOn = !!body.giftsOn;
      if (body.shopOn !== undefined) c.shopOn = !!body.shopOn;
      for (const k of ['drumWeek', 'shopStock', 'premStock', 'userShopWeek', 'userDrumWeek']) if (!Number.isFinite(c[k])) c[k] = DEF_CFG[k];
      this.kv('cfg', c);
      return this.admState(false);
    }
    if (op === 'adm_retry') {
      const g = this.row("SELECT * FROM rul_gifts WHERE id=? AND source='drum' AND status IN ('pending','failed')", String(body.id || ''));
      if (!g) throw bad('nf', 'Topilmadi');
      if (g.status === 'failed') this.run("UPDATE rul_gifts SET status='pending', tries=0 WHERE id=?", g.id);
      await this.deliver(g.id);
      return this.admState(true);
    }
    if (op === 'adm_done') {
      // qo‘lda berilgan Premium: admin bergach belgilaydi
      const g = this.row("SELECT * FROM rul_gifts WHERE id=? AND status='manual'", String(body.id || ''));
      if (!g) throw bad('nf', 'Topilmadi');
      this.run("UPDATE rul_gifts SET status='sent', err='', updated=? WHERE id=?", this.now(), g.id);
      return this.admState(false);
    }
    if (op === 'adm_refund') {
      // qo‘lda berilmaydigan bo‘lsa: coin to‘liq qaytariladi
      const g = this.row("SELECT * FROM rul_gifts WHERE id=? AND status='manual'", String(body.id || ''));
      if (!g) throw bad('nf', 'Topilmadi');
      this.ctx.storage.transactionSync(() => {
        this.run("UPDATE rul_gifts SET status='refunded', err='admin', updated=? WHERE id=?", this.now(), g.id);
        this.credit(g.uid, g.coins, 'refund', g.id);
        this.run('UPDATE rul_week SET buys=MAX(0,buys-1) WHERE uid=? AND week=?', g.uid, g.week);
      });
      return this.admState(false);
    }
    if (op === 'adm_cancel') {
      // drum sovg‘asi yuborib bo‘lmasa: bekor qilinadi va o‘rniga coin beriladi (100⭐ ≈ 10 000 coin)
      const g = this.row("SELECT * FROM rul_gifts WHERE id=? AND source='drum' AND status IN ('pending','failed')", String(body.id || ''));
      if (!g) throw bad('nf', 'Topilmadi');
      this.ctx.storage.transactionSync(() => {
        this.run("UPDATE rul_gifts SET status='refunded', err='admin', updated=? WHERE id=?", this.now(), g.id);
        this.credit(g.uid, g.stars * 100, 'refund', g.id);
      });
      return this.admState(false);
    }
    if (op === 'adm_freeze') {
      const uid = String(body.uid || '');
      if (!this.user(uid)) throw bad('nf', 'Foydalanuvchi topilmadi');
      this.run('UPDATE rul_users SET frozen=? WHERE uid=?', body.on ? 1 : 0, uid);
      return { ok: true, uid, frozen: !!body.on };
    }
    if (op === 'adm_user') {
      const uid = String(body.uid || '');
      const me = this.user(uid);
      if (!me) throw bad('nf', 'Foydalanuvchi topilmadi');
      return { user: me, ...this.history(uid), refs: this.rows('SELECT uid, state, days, created FROM rul_ref WHERE inviter=? ORDER BY created DESC LIMIT 30', uid) };
    }
    throw bad('op');
  }

  // ---------- kirish
  async fetch(req) {
    this.init();
    const url = new URL(req.url);
    try {
      if (url.pathname === '/bot') return json(await this.botMsg(await req.json()));
      // faqat ichki chaqiruv (boshqa DO dan env.RUL orqali; tashqi marshrut bu yo‘lga olib kelmaydi)
      if (url.pathname === '/game') return json(this.gameDone(await req.json()));
      const u = JSON.parse(decodeURIComponent(req.headers.get('X-User') || '%7B%7D'));
      if (!u.id) throw new E(401, 'auth', 'auth');
      const op = url.pathname.slice(5);
      let body = {};
      try {
        body = JSON.parse((await req.text()) || '{}');
      } catch {}
      if (!body || typeof body !== 'object' || Array.isArray(body)) body = {};
      // tezlik cheklovi: daqiqada 60 so‘rov
      const k = u.id,
        t = Date.now(),
        b = this.rl.get(k) || [];
      const fresh = b.filter(x => t - x < 60e3);
      if (fresh.length >= 60 && (this.env.RUL_TEST !== '1' || body.rl)) throw new E(429, 'rate', 'Juda tez. Birozdan keyin urinib ko‘ring');
      fresh.push(t);
      this.rl.set(k, fresh);
      if (op === 'test_time' && this.env.RUL_TEST === '1') {
        this.testOffset = Number(body.ms) || 0;
        this.starCache = null;
        return json({ ok: true });
      }
      if (op === 'test_coins' && this.env.RUL_TEST === '1') {
        this.touch(u);
        this.ctx.storage.transactionSync(() => this.credit(u.id, Number(body.n) || 0, 'test'));
        return json({ ok: true, me: await this.meView(u) });
      }
      if (op === 'test_game' && this.env.RUL_TEST === '1') return json(this.gameDone(body));
      if (op === 'state') {
        const tt = this.touch(u);
        await this.refCheck(u.id);
        return json({
          ok: true,
          bonus: tt.bonus,
          me: await this.meView(u),
          tiers: await this.tierView(u.id),
          admin: this.isAdmin(u),
          ref: 'r_' + u.id,
          rules: { daily: DAILY, ref: REF_COINS, refDays: REF_DAYS, refPerDay: REF_PER_DAY, game: GAME_COINS, gameCap: GAME_DAY_CAP }
        });
      }
      if (!this.user(u.id)) this.touch(u);
      if (op === 'spin') return json({ ok: true, ...(await this.spin(u, body)) });
      if (op === 'shop') return json({ ok: true, me: await this.meView(u), shop: await this.shopView(u.id) });
      if (op === 'buy') return json({ ok: true, ...(await this.buy(u, body)) });
      if (op === 'top') return json({ ok: true, ...this.top(u.id) });
      if (op === 'history') return json({ ok: true, ...this.history(u.id) });
      if (op.startsWith('adm_')) {
        if (!this.isAdmin(u)) throw new E(403, 'admin', 'Ruxsat yo‘q');
        return json({ ok: true, ...(await this.admin(op, body)) });
      }
      throw new E(404, 'op', 'Noma’lum amal');
    } catch (e) {
      if (e instanceof E) return json({ error: e.code, message: e.message }, e.status);
      console.error('rul', e && e.stack);
      return json({ error: 'server', message: 'Server xatosi' }, 500);
    }
  }
  // Server o‘yini tugadi (ONE TERRITORY, guruh Mafia): har ishtirokchiga +2, kuniga 20 tagacha; bir o‘yin uchun bir marta.
  gameDone(b) {
    const src = String(b.src || '').slice(0, 8),
      gid = String(b.gid || '').slice(0, 60);
    if (!/^(terr|gm)$/.test(src) || !gid || !Array.isArray(b.users)) return { ok: false };
    const t = this.now(),
      d0 = dayIdx(t) * 86400e3 - TZ;
    const out = {};
    for (const x of b.users.slice(0, 20)) {
      const uid = String(x?.id || '');
      if (!/^\d{3,16}$/.test(uid)) continue;
      const ref = `${src}:${gid}`;
      this.ctx.storage.transactionSync(() => {
        let me = this.user(uid);
        if (!me) {
          this.run('INSERT INTO rul_users(uid, name, created, updated) VALUES(?,?,?,?)', uid, String(x.name || '').slice(0, 40), t, t);
          me = this.user(uid);
        }
        if (me.frozen) return;
        if (this.row("SELECT 1 FROM rul_log WHERE uid=? AND reason='game' AND ref=?", uid, ref)) return;
        const got = Number(this.row("SELECT COALESCE(SUM(delta),0) s FROM rul_log WHERE uid=? AND reason='game' AND created>=?", uid, d0).s);
        const amt = Math.min(GAME_COINS, GAME_DAY_CAP - got);
        if (amt <= 0) return;
        this.credit(uid, amt, 'game', ref);
        out[uid] = amt;
      });
    }
    return { ok: true, got: out };
  }
  // bot.js: /start r_<inviter> — taklif qayd etiladi (faqat yangi foydalanuvchi uchun)
  async botMsg(b) {
    if (b.kind !== 'ref') return { ok: false };
    const uid = String(b.user?.id || ''),
      inv = String(b.ref || '');
    if (!/^\d{3,16}$/.test(uid) || !/^\d{3,16}$/.test(inv)) return { ok: false, why: 'bad' };
    if (uid === inv) return { ok: false, why: 'self' };
    if (this.user(uid) || this.row('SELECT 1 FROM rul_ref WHERE uid=?', uid)) return { ok: false, why: 'old' };
    const iu = this.user(inv);
    if (!iu || iu.frozen) return { ok: false, why: 'inviter' };
    const t = this.now(),
      d0 = dayIdx(t) * 86400e3 - TZ;
    const today = Number(this.row('SELECT COUNT(*) n FROM rul_ref WHERE inviter=? AND created>=?', inv, d0).n);
    if (today >= REF_PER_DAY) return { ok: false, why: 'limit' };
    this.run("INSERT INTO rul_ref(uid, inviter, state, created, updated) VALUES(?,?,'pending',?,?)", uid, inv, t, t);
    return { ok: true };
  }
}

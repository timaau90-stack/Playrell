// ONE FINANCE — server qismi (Cloudflare Worker + Durable Object SQLite).
// Marshrutlar (playrell-mars worker domenida):
//   /fin/api/*        → shaxsiy moliya (Telegram initData server tomonda tekshiriladi)
//   /fin/f/<tok>/<n>  → vaqtinchalik PDF/Excel fayl (Telegram downloadFile uchun, 15 daqiqa)
//   /fin/health       → holat
// Xavfsizlik: har bir foydalanuvchi uchun ALOHIDA Durable Object (idFromName('u:'+telegramId)).
// Ya'ni bir foydalanuvchining SQLite bazasiga boshqa foydalanuvchi so‘rovi umuman yetib bormaydi
// (Supabase RLS o‘rnini bosadi va undan ham qat'iy). Har bir jadvalda uid ustuni ham bor va har so‘rov uid bo‘yicha filtrlanadi.
// Pul: barcha summalar BUTUN SON — valyutaning 1/100 ulushida (tiyin, sent, kopeyka). Kurslar: 1e-6 aniqlikdagi butun son.
// Konvertatsiya BigInt bilan; kurs bo‘lmasa summalar qo‘shilmaydi.

const SITE_API = 'https://playrell-mars.timaau90.workers.dev';
const CURS = ['UZS', 'USD', 'EUR', 'RUB'];
const ACC_TYPES = ['cash', 'card', 'savings', 'other'];
const METHODS = ['cash', 'card', 'transfer', 'other'];
const FREQS = ['day', 'week', 'month', 'year'];
const MAXAMT = 1e14; // 1 000 000 000 000.00 — bitta yozuv uchun yuqori chegara
const MAXRATE = 1e15; // 1 000 000 000.000000
const FILE_MAX = 4.5e6,
  FILE_TTL = 900e3;
const ABC = '23456789abcdefghijkmnpqrstuvwxyz';
const ID = /^[a-z0-9]{8,24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const DEFAULT_CATS = {
  expense: [
    ['food', 'Oziq-ovqat', 'cart', '#F59E0B'],
    ['transport', 'Transport', 'car', '#3B82F6'],
    ['home', 'Uy-joy', 'home', '#8B5CF6'],
    ['clothes', 'Kiyim-kechak', 'shirt', '#EC4899'],
    ['health', 'Salomatlik', 'heart', '#EF4444'],
    ['edu', 'Ta’lim', 'book', '#06B6D4'],
    ['fun', 'Ko‘ngilochar', 'film', '#F97316'],
    ['net', 'Aloqa va internet', 'wifi', '#14B8A6'],
    ['shop', 'Xaridlar', 'bag', '#A855F7'],
    ['travel', 'Sayohat', 'plane', '#0EA5E9'],
    ['other', 'Boshqa', 'dots', '#9CA3AF']
  ],
  income: [
    ['salary', 'Maosh', 'wallet', '#22C55E'],
    ['biz', 'Biznes', 'briefcase', '#10B981'],
    ['freelance', 'Freelance', 'laptop', '#84CC16'],
    ['invest', 'Investitsiya', 'trend', '#A98BFF'],
    ['gift', 'Sovg‘a', 'gift', '#F472B6'],
    ['other', 'Boshqa', 'dots', '#9CA3AF']
  ]
};

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const enc = s => new TextEncoder().encode(s);
async function hmac(key, data) {
  const k = await crypto.subtle.importKey(
    'raw',
    typeof key === 'string' ? enc(key) : key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', k, enc(data));
}
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc(s)));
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
    return { id: String(u.id), name: String(u.first_name || '').slice(0, 40) };
  } catch {
    return null;
  }
}
const rand = n => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map(b => ABC[b % ABC.length]).join('');
};
const clean = (s, n) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, n);
const fname = (s, ext) =>
  (
    clean(s, 80)
      .normalize('NFKD')
      .replace(/[^\w.\-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '') || 'ONE_Finance'
  ).replace(/\.(pdf|xlsx)$/i, '') + ext;
const b64u = buf =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Init-Data, X-Pin',
  'Access-Control-Max-Age': '86400'
};
const json = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS }
  });
class E extends Error {
  constructor(status, code, message, extra) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
const bad = (m, code = 'bad', extra) => new E(400, code, m, extra);

// ---------- sana yordamchilari (hammasi 'YYYY-MM-DD' satrlari, UTC asosida — vaqt zonasi xatosiz)
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parseD = s => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
function okDate(s) {
  if (typeof s !== 'string' || !DATE.test(s)) return false;
  const d = parseD(s);
  return ymd(d) === s && d.getUTCFullYear() >= 1990 && d.getUTCFullYear() <= 2100;
}
const dim = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // m: 0..11
function addDays(s, n) {
  const d = parseD(s);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
}
function addMonths(s, n, anchor) {
  const d = parseD(s);
  const y = d.getUTCFullYear(),
    m = d.getUTCMonth() + n;
  const ny = y + Math.floor(m / 12),
    nm = ((m % 12) + 12) % 12;
  return ymd(new Date(Date.UTC(ny, nm, Math.min(anchor || d.getUTCDate(), dim(ny, nm)))));
}
function nextOcc(s, freq, every, anchor) {
  if (freq === 'day') return addDays(s, every);
  if (freq === 'week') return addDays(s, 7 * every);
  if (freq === 'month') return addMonths(s, every, anchor);
  return addMonths(s, 12 * every, anchor);
}
// Moliyaviy oy: 'YYYY-MM' davri oy boshlanish kunidan (1..28) boshlanadi.
function periodRange(period, start) {
  const [y, m] = period.split('-').map(Number);
  const from = ymd(new Date(Date.UTC(y, m - 1, Math.min(start, dim(y, m - 1)))));
  const ny = m === 12 ? y + 1 : y,
    nm = m === 12 ? 0 : m;
  const to = ymd(new Date(Date.UTC(ny, nm, Math.min(start, dim(ny, nm)))));
  return [from, to];
}
function periodOf(date, start) {
  const d = parseD(date);
  let y = d.getUTCFullYear(),
    m = d.getUTCMonth();
  if (d.getUTCDate() < Math.min(start, dim(y, m))) {
    m -= 1;
    if (m < 0) {
      m = 11;
      y -= 1;
    }
  }
  return `${y}-${pad(m + 1)}`;
}
const okPeriod = p => typeof p === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
const prevPeriod = p => {
  let [y, m] = p.split('-').map(Number);
  m -= 1;
  if (!m) {
    m = 12;
    y -= 1;
  }
  return `${y}-${pad(m)}`;
};

// ---------- pul
const isAmt = x => Number.isSafeInteger(x) && x > 0 && x <= MAXAMT;
const isAmt0 = x => Number.isSafeInteger(x) && Math.abs(x) <= MAXAMT;
function parseRate(s) {
  // "12650.5" → 12650500000 (1e-6 aniqlik), float ishlatilmaydi
  s = String(s ?? '')
    .trim()
    .replace(/\s/g, '')
    .replace(',', '.');
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(s)) return null;
  const [i, f = ''] = s.split('.');
  const v = Number(i) * 1e6 + Number((f + '000000').slice(0, 6));
  return v > 0 && v <= MAXRATE ? v : null;
}
const div = (a, b) => {
  const q = a / b,
    r = a % b;
  return r * 2n >= b ? q + 1n : r * 2n <= -b ? q - 1n : q;
}; // yaxlitlash: yarmidan yuqori
const fmtMinor = (v, cur) => {
  const s = v < 0 ? '-' : '',
    a = Math.abs(v);
  const i = Math.floor(a / 100),
    f = a % 100;
  return (
    s +
    String(i).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') +
    (f ? '.' + pad(f) : '') +
    ' ' +
    (cur === 'UZS' ? 'so‘m' : cur)
  );
};

export async function handleFin(req, env) {
  const url = new URL(req.url),
    p = url.pathname;
  const isApi = p.startsWith('/fin/api/'),
    isFile = p.startsWith('/fin/f/');
  if (!isApi && !isFile && p !== '/fin/health') return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const files = () => env.FIN.get(env.FIN.idFromName('one-fin-files'));
  if (isFile) return files().fetch('https://fin/__file/' + p.slice(7));
  if (!isApi) return json({ service: 'one-finance', ok: true, tg: !!env.TELEGRAM_BOT_TOKEN });
  const user = await verifyTelegram(req.headers.get('X-Init-Data') || '', env.TELEGRAM_BOT_TOKEN);
  if (!user) return json({ error: 'auth', message: 'Telegram orqali kiring' }, 401);
  const op = p.slice(9);
  let body = '';
  if (req.method === 'POST') {
    body = await req.text();
    if (body.length > 7e6) return json({ error: 'big', message: 'Ma’lumot juda katta' }, 413);
  }
  const h = new Headers({
    'X-Uid': user.id,
    'X-Name': encodeURIComponent(user.name),
    'X-Pin': req.headers.get('X-Pin') || ''
  });
  if (op === 'file' || op === 'send')
    return files().fetch('https://fin/__' + op, { method: 'POST', headers: h, body });
  const stub = env.FIN.get(env.FIN.idFromName('u:' + user.id));
  return stub.fetch('https://fin/' + op + url.search, {
    method: req.method,
    headers: h,
    body: req.method === 'POST' ? body : undefined
  });
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS finance_profiles(uid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT 'uz',
    base_cur TEXT NOT NULL DEFAULT 'UZS', month_start INTEGER NOT NULL DEFAULT 1, theme TEXT NOT NULL DEFAULT 'dark', tz INTEGER NOT NULL DEFAULT 300,
    tg_notify INTEGER NOT NULL DEFAULT 1, pin_hash TEXT NOT NULL DEFAULT '', pin_salt TEXT NOT NULL DEFAULT '', pin_fail INTEGER NOT NULL DEFAULT 0,
    pin_until INTEGER NOT NULL DEFAULT 0, reset_code TEXT NOT NULL DEFAULT '', reset_exp INTEGER NOT NULL DEFAULT 0, reset_try INTEGER NOT NULL DEFAULT 0,
    created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS finance_accounts(id TEXT PRIMARY KEY, uid TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, currency TEXT NOT NULL,
    initial INTEGER NOT NULL DEFAULT 0, color TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS fa_uid ON finance_accounts(uid)',
  `CREATE TABLE IF NOT EXISTS finance_categories(id TEXT PRIMARY KEY, uid TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL,
    color TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS fc_uid ON finance_categories(uid, kind)',
  `CREATE TABLE IF NOT EXISTS finance_transactions(id TEXT PRIMARY KEY, uid TEXT NOT NULL, type TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL,
    account_id TEXT NOT NULL, acc_amount INTEGER NOT NULL, to_account_id TEXT, to_amount INTEGER, category_id TEXT, date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', method TEXT NOT NULL DEFAULT 'cash', rec_id TEXT, rec_date TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS ft_date ON finance_transactions(uid, date, created)',
  'CREATE INDEX IF NOT EXISTS ft_acc ON finance_transactions(uid, account_id)',
  'CREATE INDEX IF NOT EXISTS ft_to ON finance_transactions(uid, to_account_id)',
  'CREATE INDEX IF NOT EXISTS ft_cat ON finance_transactions(uid, category_id, date)',
  'CREATE UNIQUE INDEX IF NOT EXISTS ft_rec ON finance_transactions(rec_id, rec_date) WHERE rec_id IS NOT NULL',
  `CREATE TABLE IF NOT EXISTS finance_rates(id TEXT PRIMARY KEY, uid TEXT NOT NULL, from_cur TEXT NOT NULL, to_cur TEXT NOT NULL, rate INTEGER NOT NULL,
    date TEXT NOT NULL, created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS fr_pair ON finance_rates(uid, from_cur, to_cur, date, created)',
  `CREATE TABLE IF NOT EXISTS finance_budgets(id TEXT PRIMARY KEY, uid TEXT NOT NULL, period TEXT NOT NULL, category_id TEXT NOT NULL DEFAULT '',
    amount INTEGER NOT NULL, currency TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE UNIQUE INDEX IF NOT EXISTS fb_u ON finance_budgets(uid, period, category_id)',
  `CREATE TABLE IF NOT EXISTS finance_savings_goals(id TEXT PRIMARY KEY, uid TEXT NOT NULL, name TEXT NOT NULL, target INTEGER NOT NULL, currency TEXT NOT NULL,
    deadline TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'target', color TEXT NOT NULL DEFAULT '#A98BFF',
    created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS fg_uid ON finance_savings_goals(uid)',
  `CREATE TABLE IF NOT EXISTS finance_savings_entries(id TEXT PRIMARY KEY, uid TEXT NOT NULL, goal_id TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL,
    account_id TEXT NOT NULL, acc_amount INTEGER NOT NULL, date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS fse_goal ON finance_savings_entries(uid, goal_id, date)',
  'CREATE INDEX IF NOT EXISTS fse_acc ON finance_savings_entries(uid, account_id)',
  `CREATE TABLE IF NOT EXISTS finance_debts(id TEXT PRIMARY KEY, uid TEXT NOT NULL, dir TEXT NOT NULL, person TEXT NOT NULL, amount INTEGER NOT NULL,
    currency TEXT NOT NULL, date TEXT NOT NULL, due TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', account_id TEXT NOT NULL DEFAULT '',
    acc_amount INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'open', closed_at INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS fd_uid ON finance_debts(uid, status, due)',
  `CREATE TABLE IF NOT EXISTS finance_debt_payments(id TEXT PRIMARY KEY, uid TEXT NOT NULL, debt_id TEXT NOT NULL, amount INTEGER NOT NULL,
    account_id TEXT NOT NULL DEFAULT '', acc_amount INTEGER NOT NULL DEFAULT 0, date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS fdp_debt ON finance_debt_payments(uid, debt_id, date)',
  `CREATE TABLE IF NOT EXISTS finance_recurring(id TEXT PRIMARY KEY, uid TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, amount INTEGER NOT NULL,
    currency TEXT NOT NULL, account_id TEXT NOT NULL, category_id TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', method TEXT NOT NULL DEFAULT 'cash',
    freq TEXT NOT NULL, every INTEGER NOT NULL DEFAULT 1, start TEXT NOT NULL, stop TEXT NOT NULL DEFAULT '', next TEXT NOT NULL, anchor INTEGER NOT NULL,
    auto INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS frc_next ON finance_recurring(uid, active, next)',
  `CREATE TABLE IF NOT EXISTS finance_notifications(id TEXT PRIMARY KEY, uid TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL,
    body TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL DEFAULT 0)`,
  'CREATE UNIQUE INDEX IF NOT EXISTS fn_key ON finance_notifications(uid, key)',
  'CREATE INDEX IF NOT EXISTS fn_new ON finance_notifications(uid, read, created)'
];
const TABLES = [
  'finance_transactions',
  'finance_rates',
  'finance_budgets',
  'finance_savings_entries',
  'finance_savings_goals',
  'finance_debt_payments',
  'finance_debts',
  'finance_recurring',
  'finance_notifications',
  'finance_categories',
  'finance_accounts',
  'finance_profiles'
];

export class OneFin {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.ready = false;
  }
  init() {
    if (!this.ready) {
      for (const q of SCHEMA) this.sql.exec(q);
      this.ready = true;
    }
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
  tx(fn) {
    return this.ctx.storage.transactionSync(fn);
  }

  async fetch(req) {
    const url = new URL(req.url),
      op = url.pathname.slice(1);
    try {
      if (op.startsWith('__file/')) return this.fileGet(op.slice(7));
      const uid = req.headers.get('X-Uid');
      if (!uid || !/^[0-9]{1,16}$/.test(uid)) return json({ error: 'auth' }, 401);
      let body = {};
      if (req.method === 'POST') {
        try {
          body = JSON.parse((await req.text()) || '{}');
        } catch {
          return json({ error: 'bad', message: 'So‘rov noto‘g‘ri' }, 400);
        }
        if (!body || typeof body !== 'object') body = {};
      }
      if (op === '__file') return this.fileAdd(uid, body);
      if (op === '__send') return await this.send(uid, body);
      this.init();
      this.uid = uid;
      this.rc = new Map();
      const q = Object.fromEntries(url.searchParams);
      const prof = this.prof();
      // Ochiq amallar (PIN talab qilinmaydi)
      if (op === 'state' && (!prof || !prof.pin_hash)) return json(await this.state(q, req));
      if (op === 'state') {
        const ok = await this.pinOk(req.headers.get('X-Pin'));
        return json(ok ? await this.state(q, req) : { profile: this.pubProf(prof), locked: true });
      }
      if (op === 'setup') return json(this.setup(body, decodeURIComponent(req.headers.get('X-Name') || '')));
      if (op === 'unlock') return json(await this.unlock(body));
      if (op === 'pin/forgot') return json(await this.pinForgot());
      if (op === 'pin/reset') return json(await this.pinReset(body));
      if (!prof) throw new E(409, 'setup', 'Avval ONE Finance’ni sozlang');
      if (prof.pin_hash && !(await this.pinOk(req.headers.get('X-Pin'))))
        throw new E(423, 'locked', 'PIN-kod bilan oching');
      const r = await this.dispatch(op, q, body, req);
      if (r === undefined) return json({ error: 'op', message: 'Noma’lum amal' }, 404);
      return json(r);
    } catch (e) {
      if (e instanceof E) return json({ error: e.code, message: e.message, ...(e.extra || {}) }, e.status);
      console.log('fin', e?.stack || e);
      return json({ error: 'server', message: 'Serverda xatolik. Qaytadan urinib ko‘ring.' }, 500);
    }
  }

  async dispatch(op, q, b) {
    switch (op) {
      case 'profile/save':
        return this.profileSave(b);
      case 'acc/save':
        return this.accSave(b);
      case 'acc/del':
        return this.accDel(b);
      case 'acc/archive':
        return this.accArchive(b);
      case 'acc/history':
        return this.accHistory(q);
      case 'cat/save':
        return this.catSave(b);
      case 'cat/del':
        return this.catDel(b);
      case 'tx/save':
        return this.txSave(b);
      case 'tx/del':
        return this.txDel(b);
      case 'tx/get':
        return this.txGet(q.id);
      case 'tx/list':
        return this.txList(q);
      case 'rate/save':
        return this.rateSave(b);
      case 'rate/del':
        return this.rateDel(b);
      case 'rates':
        return this.ratesList();
      case 'budgets':
        return this.budgets(q.period);
      case 'budget/save':
        return this.budgetSave(b);
      case 'budget/del':
        return this.budgetDel(b);
      case 'budget/copy':
        return this.budgetCopy(b);
      case 'budget/history':
        return this.budgetHistory(q);
      case 'goal/save':
        return this.goalSave(b);
      case 'goal/del':
        return this.goalDel(b);
      case 'goal/get':
        return this.goalGet(q.id);
      case 'goal/entry':
        return this.goalEntry(b);
      case 'goal/entry-del':
        return this.goalEntryDel(b);
      case 'debt/save':
        return this.debtSave(b);
      case 'debt/del':
        return this.debtDel(b);
      case 'debt/get':
        return this.debtGet(q.id);
      case 'debt/pay':
        return this.debtPay(b);
      case 'debt/pay-del':
        return this.debtPayDel(b);
      case 'rec/save':
        return this.recSave(b);
      case 'rec/del':
        return this.recDel(b);
      case 'rec/confirm':
        return this.recConfirm(b);
      case 'rec/skip':
        return this.recSkip(b);
      case 'notifs':
        return this.notifs();
      case 'notif/read':
        return this.notifRead(b);
      case 'stats':
        return this.stats(q);
      case 'export':
        return this.exportAll();
      case 'wipe':
        return this.wipe(b);
      case 'pin/set':
        return this.pinSet(b);
      case 'pin/off':
        return this.pinOff(b);
    }
    return undefined;
  }

  // ---------- profil
  prof() {
    return this.row('SELECT * FROM finance_profiles WHERE uid=?', this.uid);
  }
  pubProf(p) {
    return (
      p && {
        name: p.name,
        lang: p.lang,
        base_cur: p.base_cur,
        month_start: p.month_start,
        theme: p.theme,
        tz: p.tz,
        tg_notify: !!p.tg_notify,
        pin: !!p.pin_hash
      }
    );
  }
  today(p) {
    const tz = (p || this.prof())?.tz ?? 300;
    return ymd(new Date(Date.now() + tz * 60000));
  }
  setup(b, tgName) {
    if (this.prof()) throw new E(409, 'exists', 'ONE Finance allaqachon sozlangan');
    const base = CURS.includes(b.base_cur) ? b.base_cur : 'UZS';
    const ms =
      Number.isInteger(b.month_start) && b.month_start >= 1 && b.month_start <= 28 ? b.month_start : 1;
    const tz = Number.isInteger(b.tz) && Math.abs(b.tz) <= 840 ? b.tz : 300;
    const a = b.account || {};
    const name = clean(a.name, 40) || 'Naqd pul';
    const type = ACC_TYPES.includes(a.type) ? a.type : 'cash';
    const cur = CURS.includes(a.currency) ? a.currency : base;
    const initial = a.initial == null ? 0 : a.initial;
    if (!isAmt0(initial)) throw bad('Boshlang‘ich balans noto‘g‘ri');
    const now = Date.now();
    this.tx(() => {
      this.run(
        'INSERT INTO finance_profiles(uid, name, base_cur, month_start, tz, theme, created, updated) VALUES(?,?,?,?,?,?,?,?)',
        this.uid,
        clean(b.name, 40) || clean(tgName, 40),
        base,
        ms,
        tz,
        b.theme === 'light' ? 'light' : 'dark',
        now,
        now
      );
      let i = 0;
      for (const kind of ['expense', 'income'])
        for (const [code, n, icon, color] of DEFAULT_CATS[kind])
          this.run(
            'INSERT INTO finance_categories(id, uid, kind, name, icon, color, code, sort, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?)',
            rand(12),
            this.uid,
            kind,
            n,
            icon,
            color,
            code,
            i++,
            now,
            now
          );
      this.run(
        'INSERT INTO finance_accounts(id, uid, name, type, currency, initial, color, icon, sort, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        rand(12),
        this.uid,
        name,
        type,
        cur,
        initial,
        '#A98BFF',
        type,
        0,
        now,
        now
      );
    });
    return { ok: true };
  }
  profileSave(b) {
    const p = this.prof(),
      f = {};
    if (b.name != null) f.name = clean(b.name, 40);
    if (b.lang != null) {
      if (!['uz', 'ru', 'en'].includes(b.lang)) throw bad('Til noto‘g‘ri');
      f.lang = b.lang;
    }
    if (b.base_cur != null) {
      if (!CURS.includes(b.base_cur)) throw bad('Valyuta noto‘g‘ri');
      f.base_cur = b.base_cur;
    }
    if (b.month_start != null) {
      if (!(Number.isInteger(b.month_start) && b.month_start >= 1 && b.month_start <= 28))
        throw bad('Oy boshlanish kuni 1–28 oralig‘ida bo‘lsin');
      f.month_start = b.month_start;
    }
    if (b.theme != null) {
      if (!['dark', 'light', 'auto'].includes(b.theme)) throw bad('Rejim noto‘g‘ri');
      f.theme = b.theme;
    }
    if (b.tz != null) {
      if (!(Number.isInteger(b.tz) && Math.abs(b.tz) <= 840)) throw bad('Vaqt zonasi noto‘g‘ri');
      f.tz = b.tz;
    }
    if (b.tg_notify != null) f.tg_notify = b.tg_notify ? 1 : 0;
    const keys = Object.keys(f);
    if (keys.length)
      this.run(
        `UPDATE finance_profiles SET ${keys.map(k => k + '=?').join(', ')}, updated=? WHERE uid=?`,
        ...keys.map(k => f[k]),
        Date.now(),
        this.uid
      );
    return { ok: true, profile: this.pubProf({ ...p, ...f }) };
  }

  // ---------- PIN (server tomonda: xesh + tuz, urinishlar cheklangan, ochish tokeni HMAC bilan imzolangan)
  async pinKey() {
    return new Uint8Array(
      await crypto.subtle.digest('SHA-256', enc('one-fin-pin:' + (this.env.TELEGRAM_BOT_TOKEN || 'dev')))
    );
  }
  async pinToken(p, exp) {
    return exp + '.' + b64u(await hmac(await this.pinKey(), `${this.uid}|${exp}|${p.pin_salt}`));
  }
  async pinOk(tok) {
    const p = this.prof();
    if (!p || !p.pin_hash) return true;
    const [e] = String(tok || '').split('.');
    const exp = Number(e);
    if (!Number.isFinite(exp) || exp < Date.now()) return false;
    return same(await this.pinToken(p, exp), String(tok));
  }
  checkPinFormat(pin) {
    if (typeof pin !== 'string' || !/^\d{4,6}$/.test(pin)) throw bad('PIN-kod 4–6 ta raqam bo‘lsin');
  }
  async verifyPin(p, pin) {
    const now = Date.now();
    if (p.pin_until > now)
      throw new E(
        429,
        'wait',
        `Ko‘p xato urinish. ${Math.ceil((p.pin_until - now) / 60000)} daqiqadan so‘ng qayta urinib ko‘ring.`
      );
    if (same(await sha(p.pin_salt + ':' + String(pin)), p.pin_hash)) {
      this.run('UPDATE finance_profiles SET pin_fail=0, pin_until=0 WHERE uid=?', this.uid);
      return true;
    }
    const fail = p.pin_fail + 1,
      lock = fail >= 5 ? now + Math.min(60, 5 * 2 ** (Math.floor(fail / 5) - 1)) * 60000 : 0;
    this.run('UPDATE finance_profiles SET pin_fail=?, pin_until=? WHERE uid=?', fail, lock, this.uid);
    throw new E(
      403,
      'pin',
      fail >= 5
        ? 'PIN noto‘g‘ri. Kirish vaqtincha bloklandi.'
        : `PIN noto‘g‘ri. Yana ${5 - (fail % 5)} ta urinish.`
    );
  }
  async unlock(b) {
    const p = this.prof();
    if (!p || !p.pin_hash) return { ok: true, token: '' };
    await this.verifyPin(p, b.pin);
    const exp = Date.now() + 12 * 3600e3;
    return { ok: true, token: await this.pinToken(p, exp), exp };
  }
  async pinSet(b) {
    const p = this.prof();
    this.checkPinFormat(b.pin);
    if (p.pin_hash) await this.verifyPin(p, b.old);
    const salt = rand(16),
      hash = await sha(salt + ':' + b.pin);
    this.run(
      'UPDATE finance_profiles SET pin_hash=?, pin_salt=?, pin_fail=0, pin_until=0, updated=? WHERE uid=?',
      hash,
      salt,
      Date.now(),
      this.uid
    );
    const exp = Date.now() + 12 * 3600e3;
    return { ok: true, token: await this.pinToken({ pin_salt: salt }, exp), exp };
  }
  async pinOff(b) {
    const p = this.prof();
    if (!p.pin_hash) return { ok: true };
    await this.verifyPin(p, b.pin);
    this.run(
      "UPDATE finance_profiles SET pin_hash='', pin_salt='', pin_fail=0, pin_until=0, updated=? WHERE uid=?",
      Date.now(),
      this.uid
    );
    return { ok: true };
  }
  async pinForgot() {
    const p = this.prof();
    if (!p || !p.pin_hash) return { ok: true };
    if (p.reset_exp > Date.now() + 9 * 60000)
      throw new E(429, 'wait', 'Kod yaqinda yuborildi. Telegram xabarlarini tekshiring.');
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    const code = String(100000 + (a[0] % 900000));
    const sent = await this.tgSend(
      `🔐 ONE Finance PIN-kodni tiklash kodi: ${code}\n\nKod 10 daqiqa amal qiladi. Agar siz so‘ramagan bo‘lsangiz, bu xabarga e'tibor bermang.`
    );
    if (!sent)
      throw new E(
        502,
        'tg',
        'Kodni Telegram’ga yuborib bo‘lmadi. @Onegameapp botini ishga tushiring (Start) va qayta urinib ko‘ring.'
      );
    this.run(
      'UPDATE finance_profiles SET reset_code=?, reset_exp=?, reset_try=0 WHERE uid=?',
      await sha(p.pin_salt + ':reset:' + code),
      Date.now() + 600e3,
      this.uid
    );
    return { ok: true };
  }
  async pinReset(b) {
    const p = this.prof();
    if (!p || !p.pin_hash) return { ok: true };
    if (!p.reset_code || p.reset_exp < Date.now())
      throw bad('Kod muddati tugagan. Yangi kod so‘rang.', 'expired');
    if (p.reset_try >= 5) throw new E(429, 'wait', 'Ko‘p xato urinish. Yangi kod so‘rang.');
    if (!same(await sha(p.pin_salt + ':reset:' + String(b.code || '').trim()), p.reset_code)) {
      this.run('UPDATE finance_profiles SET reset_try=reset_try+1 WHERE uid=?', this.uid);
      throw new E(403, 'code', 'Kod noto‘g‘ri');
    }
    this.run(
      "UPDATE finance_profiles SET pin_hash='', pin_salt='', pin_fail=0, pin_until=0, reset_code='', reset_exp=0, reset_try=0, updated=? WHERE uid=?",
      Date.now(),
      this.uid
    );
    return { ok: true };
  }

  // ---------- kurslar va konvertatsiya
  rate(from, to) {
    if (from === to) return 1000000n;
    const k = from + to;
    if (this.rc.has(k)) return this.rc.get(k);
    let r = null;
    const d = this.row(
      'SELECT rate FROM finance_rates WHERE uid=? AND from_cur=? AND to_cur=? ORDER BY date DESC, created DESC LIMIT 1',
      this.uid,
      from,
      to
    );
    if (d) r = BigInt(d.rate);
    else {
      const i = this.row(
        'SELECT rate FROM finance_rates WHERE uid=? AND from_cur=? AND to_cur=? ORDER BY date DESC, created DESC LIMIT 1',
        this.uid,
        to,
        from
      );
      if (i) r = div(1000000000000n, BigInt(i.rate));
    }
    this.rc.set(k, r);
    return r;
  }
  conv(amount, from, to) {
    const r = this.rate(from, to);
    if (r == null || r === 0n) return null;
    return Number(div(BigInt(amount) * r, 1000000n));
  }
  mustConv(amount, from, to) {
    const v = this.conv(amount, from, to);
    if (v == null)
      throw bad(
        `${from} → ${to} kursi kiritilmagan. Sozlamalar → Valyuta kurslari bo‘limida kursni kiriting.`,
        'no_rate',
        { from, to }
      );
    return v;
  }
  rateSave(b) {
    if (!CURS.includes(b.from) || !CURS.includes(b.to) || b.from === b.to)
      throw bad('Valyuta juftligi noto‘g‘ri');
    const r = parseRate(b.rate);
    if (!r) throw bad('Kurs noto‘g‘ri (masalan: 12650 yoki 0.0079)');
    const date = okDate(b.date) ? b.date : this.today();
    this.run(
      'INSERT INTO finance_rates(id, uid, from_cur, to_cur, rate, date, created) VALUES(?,?,?,?,?,?,?)',
      rand(12),
      this.uid,
      b.from,
      b.to,
      r,
      date,
      Date.now()
    );
    return { ok: true, rates: this.latestRates() };
  }
  rateDel(b) {
    this.run('DELETE FROM finance_rates WHERE id=? AND uid=?', String(b.id || ''), this.uid);
    return { ok: true, rates: this.latestRates() };
  }
  ratesList() {
    return {
      history: this.rows(
        'SELECT id, from_cur, to_cur, rate, date, created FROM finance_rates WHERE uid=? ORDER BY date DESC, created DESC LIMIT 300',
        this.uid
      ),
      rates: this.latestRates()
    };
  }
  latestRates() {
    return this.rows(
      `SELECT r.from_cur, r.to_cur, r.rate, r.date FROM finance_rates r WHERE r.uid=? AND r.id = (SELECT id FROM finance_rates x WHERE x.uid=r.uid AND x.from_cur=r.from_cur AND x.to_cur=r.to_cur ORDER BY date DESC, created DESC LIMIT 1) ORDER BY r.from_cur, r.to_cur`,
      this.uid
    );
  }

  // ---------- hisoblar
  acc(id, need = true) {
    const a = this.row('SELECT * FROM finance_accounts WHERE id=? AND uid=?', String(id || ''), this.uid);
    if (!a && need) throw bad('Hisob topilmadi', 'nf');
    return a;
  }
  balances() {
    const m = new Map();
    const add = (id, v) => {
      if (id) m.set(id, (m.get(id) || 0) + v);
    };
    for (const a of this.rows('SELECT id, initial FROM finance_accounts WHERE uid=?', this.uid))
      add(a.id, a.initial);
    for (const r of this.rows(
      'SELECT account_id, type, SUM(acc_amount) s FROM finance_transactions WHERE uid=? GROUP BY account_id, type',
      this.uid
    ))
      add(r.account_id, r.type === 'income' ? r.s : -r.s);
    for (const r of this.rows(
      "SELECT to_account_id, SUM(to_amount) s FROM finance_transactions WHERE uid=? AND type='transfer' GROUP BY to_account_id",
      this.uid
    ))
      add(r.to_account_id, r.s);
    for (const r of this.rows(
      'SELECT account_id, kind, SUM(acc_amount) s FROM finance_savings_entries WHERE uid=? GROUP BY account_id, kind',
      this.uid
    ))
      add(r.account_id, r.kind === 'wd' ? r.s : -r.s);
    for (const r of this.rows(
      "SELECT account_id, dir, SUM(acc_amount) s FROM finance_debts WHERE uid=? AND account_id<>'' GROUP BY account_id, dir",
      this.uid
    ))
      add(r.account_id, r.dir === 'borrowed' ? r.s : -r.s);
    for (const r of this.rows(
      "SELECT p.account_id, d.dir, SUM(p.acc_amount) s FROM finance_debt_payments p JOIN finance_debts d ON d.id=p.debt_id WHERE p.uid=? AND p.account_id<>'' GROUP BY p.account_id, d.dir",
      this.uid
    ))
      add(r.account_id, r.dir === 'lent' ? r.s : -r.s);
    return m;
  }
  accounts() {
    const bal = this.balances();
    return this.rows(
      'SELECT * FROM finance_accounts WHERE uid=? ORDER BY archived, sort, created',
      this.uid
    ).map(a => ({
      id: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      initial: a.initial,
      color: a.color,
      icon: a.icon,
      archived: !!a.archived,
      balance: bal.get(a.id) || 0,
      created: a.created
    }));
  }
  accRefs(id) {
    return this.row(
      `SELECT (SELECT COUNT(*) FROM finance_transactions WHERE uid=?1 AND (account_id=?2 OR to_account_id=?2)) + (SELECT COUNT(*) FROM finance_savings_entries WHERE uid=?1 AND account_id=?2)
      + (SELECT COUNT(*) FROM finance_debts WHERE uid=?1 AND account_id=?2) + (SELECT COUNT(*) FROM finance_debt_payments WHERE uid=?1 AND account_id=?2) + (SELECT COUNT(*) FROM finance_recurring WHERE uid=?1 AND account_id=?2) AS n`,
      this.uid,
      id
    ).n;
  }
  accSave(b) {
    const name = clean(b.name, 40);
    if (!name) throw bad('Hisob nomini kiriting');
    if (!ACC_TYPES.includes(b.type)) throw bad('Hisob turi noto‘g‘ri');
    if (!CURS.includes(b.currency)) throw bad('Valyuta noto‘g‘ri');
    const initial = b.initial == null ? 0 : b.initial;
    if (!isAmt0(initial)) throw bad('Boshlang‘ich balans noto‘g‘ri');
    const color = /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#A98BFF',
      now = Date.now();
    if (b.id) {
      const a = this.acc(b.id);
      if (a.currency !== b.currency && this.accRefs(a.id))
        throw bad('Operatsiyalari bor hisobning valyutasini o‘zgartirib bo‘lmaydi. Yangi hisob oching.');
      this.run(
        'UPDATE finance_accounts SET name=?, type=?, currency=?, initial=?, color=?, icon=?, updated=? WHERE id=? AND uid=?',
        name,
        b.type,
        b.currency,
        initial,
        color,
        b.type,
        now,
        a.id,
        this.uid
      );
      return { ok: true, id: a.id, accounts: this.accounts() };
    }
    if (this.row('SELECT COUNT(*) n FROM finance_accounts WHERE uid=?', this.uid).n >= 50)
      throw bad('Ko‘pi bilan 50 ta hisob');
    const id = rand(12),
      sort = this.row('SELECT COALESCE(MAX(sort),0)+1 s FROM finance_accounts WHERE uid=?', this.uid).s;
    this.run(
      'INSERT INTO finance_accounts(id, uid, name, type, currency, initial, color, icon, sort, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id,
      this.uid,
      name,
      b.type,
      b.currency,
      initial,
      color,
      b.type,
      sort,
      now,
      now
    );
    return { ok: true, id, accounts: this.accounts() };
  }
  accDel(b) {
    const a = this.acc(b.id);
    if (this.accRefs(a.id))
      throw bad(
        'Bu hisobda operatsiyalar bor. Tarix saqlanishi uchun uni o‘chirish o‘rniga arxivlang.',
        'used'
      );
    if (
      this.row('SELECT COUNT(*) n FROM finance_accounts WHERE uid=? AND archived=0', this.uid).n <= 1 &&
      !a.archived
    )
      throw bad('Kamida bitta faol hisob qolishi kerak');
    this.run('DELETE FROM finance_accounts WHERE id=? AND uid=?', a.id, this.uid);
    return { ok: true, accounts: this.accounts() };
  }
  accArchive(b) {
    const a = this.acc(b.id);
    if (
      b.archived &&
      this.row('SELECT COUNT(*) n FROM finance_accounts WHERE uid=? AND archived=0', this.uid).n <= 1
    )
      throw bad('Kamida bitta faol hisob qolishi kerak');
    this.run(
      'UPDATE finance_accounts SET archived=?, updated=? WHERE id=? AND uid=?',
      b.archived ? 1 : 0,
      Date.now(),
      a.id,
      this.uid
    );
    return { ok: true, accounts: this.accounts() };
  }
  accHistory(q) {
    // hisob tarixi: shu hisobga ta'sir qilgan barcha harakatlar (tranzaksiya, o‘tkazma, jamg‘arma, qarz)
    const a = this.acc(q.id),
      lim = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
    const items = this.rows(
      `SELECT * FROM (
      SELECT id, 'tx' src, type kind, date, created, CASE WHEN type='income' THEN acc_amount WHEN type='transfer' AND to_account_id=?2 AND account_id<>?2 THEN to_amount ELSE -acc_amount END delta, note, category_id ref FROM finance_transactions WHERE uid=?1 AND (account_id=?2 OR to_account_id=?2)
      UNION ALL SELECT id, 'goal', kind, date, created, CASE WHEN kind='wd' THEN acc_amount ELSE -acc_amount END, note, goal_id FROM finance_savings_entries WHERE uid=?1 AND account_id=?2
      UNION ALL SELECT id, 'debt', dir, date, created, CASE WHEN dir='borrowed' THEN acc_amount ELSE -acc_amount END, person, id FROM finance_debts WHERE uid=?1 AND account_id=?2
      UNION ALL SELECT p.id, 'pay', d.dir, p.date, p.created, CASE WHEN d.dir='lent' THEN p.acc_amount ELSE -p.acc_amount END, d.person, p.debt_id FROM finance_debt_payments p JOIN finance_debts d ON d.id=p.debt_id WHERE p.uid=?1 AND p.account_id=?2
    ) ORDER BY date DESC, created DESC LIMIT ?3`,
      this.uid,
      a.id,
      lim
    );
    return { account: this.accounts().find(x => x.id === a.id), items };
  }

  // ---------- kategoriyalar
  cats() {
    return this.rows(
      'SELECT id, kind, name, icon, color, code, sort FROM finance_categories WHERE uid=? ORDER BY kind, sort, created',
      this.uid
    );
  }
  cat(id, kind) {
    const c = this.row('SELECT * FROM finance_categories WHERE id=? AND uid=?', String(id || ''), this.uid);
    if (!c || (kind && c.kind !== kind)) throw bad('Kategoriya topilmadi', 'nf');
    return c;
  }
  otherCat(kind) {
    let c = this.row(
      "SELECT id FROM finance_categories WHERE uid=? AND kind=? AND code='other'",
      this.uid,
      kind
    );
    if (!c) {
      const id = rand(12),
        now = Date.now();
      this.run(
        "INSERT INTO finance_categories(id, uid, kind, name, icon, color, code, sort, created, updated) VALUES(?,?,?,'Boshqa','dots','#9CA3AF','other',999,?,?)",
        id,
        this.uid,
        kind,
        now,
        now
      );
      c = { id };
    }
    return c.id;
  }
  catSave(b) {
    const name = clean(b.name, 32);
    if (!name) throw bad('Kategoriya nomini kiriting');
    const icon = /^[a-z]{2,16}$/.test(b.icon || '') ? b.icon : 'dots',
      color = /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#A98BFF',
      now = Date.now();
    if (b.id) {
      const c = this.cat(b.id);
      this.run(
        'UPDATE finance_categories SET name=?, icon=?, color=?, updated=? WHERE id=? AND uid=?',
        name,
        icon,
        color,
        now,
        c.id,
        this.uid
      );
      return { ok: true, id: c.id, categories: this.cats() };
    }
    if (!['income', 'expense'].includes(b.kind)) throw bad('Kategoriya turi noto‘g‘ri');
    if (this.row('SELECT COUNT(*) n FROM finance_categories WHERE uid=?', this.uid).n >= 120)
      throw bad('Kategoriyalar soni chegaraga yetdi');
    const id = rand(12),
      sort = this.row(
        'SELECT COALESCE(MAX(sort),0)+1 s FROM finance_categories WHERE uid=? AND kind=? AND code<>?',
        this.uid,
        b.kind,
        'other'
      ).s;
    this.run(
      'INSERT INTO finance_categories(id, uid, kind, name, icon, color, sort, created, updated) VALUES(?,?,?,?,?,?,?,?,?)',
      id,
      this.uid,
      b.kind,
      name,
      icon,
      color,
      sort,
      now,
      now
    );
    return { ok: true, id, categories: this.cats() };
  }
  catDel(b) {
    const c = this.cat(b.id);
    if (c.code === 'other') throw bad('“Boshqa” kategoriyasi o‘chirilmaydi');
    const n = this.row(
      'SELECT COUNT(*) n FROM finance_transactions WHERE uid=? AND category_id=?',
      this.uid,
      c.id
    ).n;
    this.tx(() => {
      const other = this.otherCat(c.kind);
      this.run(
        'UPDATE finance_transactions SET category_id=? WHERE uid=? AND category_id=?',
        other,
        this.uid,
        c.id
      );
      this.run(
        'UPDATE finance_recurring SET category_id=? WHERE uid=? AND category_id=?',
        other,
        this.uid,
        c.id
      );
      this.run('DELETE FROM finance_budgets WHERE uid=? AND category_id=?', this.uid, c.id);
      this.run('DELETE FROM finance_categories WHERE id=? AND uid=?', c.id, this.uid);
    });
    return { ok: true, moved: n, categories: this.cats() };
  }

  // ---------- tranzaksiyalar
  normTx(b) {
    const type = b.type;
    if (!['income', 'expense', 'transfer'].includes(type)) throw bad('Operatsiya turi noto‘g‘ri');
    if (!isAmt(b.amount)) throw bad('Summani to‘g‘ri kiriting');
    if (!okDate(b.date)) throw bad('Sana noto‘g‘ri');
    const acc = this.acc(b.account_id);
    const currency = CURS.includes(b.currency) ? b.currency : acc.currency;
    const t = {
      type,
      amount: b.amount,
      currency,
      account_id: acc.id,
      date: b.date,
      note: clean(b.note, 300),
      method: METHODS.includes(b.method) ? b.method : 'cash',
      to_account_id: null,
      to_amount: null,
      category_id: null
    };
    if (type === 'transfer') {
      const to = this.acc(b.to_account_id);
      if (to.id === acc.id) throw bad('Bir hisobdan o‘ziga o‘tkazib bo‘lmaydi');
      if (currency !== acc.currency) throw bad('O‘tkazma summasi jo‘natuvchi hisob valyutasida bo‘lsin');
      t.acc_amount = b.amount;
      t.to_account_id = to.id;
      if (to.currency === acc.currency) t.to_amount = b.amount;
      else if (b.to_amount != null) {
        if (!isAmt(b.to_amount)) throw bad('Qabul qilinadigan summa noto‘g‘ri');
        t.to_amount = b.to_amount;
      } else t.to_amount = this.mustConv(b.amount, acc.currency, to.currency);
      if (t.to_amount <= 0) throw bad('Qabul qilinadigan summa juda kichik');
    } else {
      t.category_id = this.cat(b.category_id, type).id;
      t.acc_amount = currency === acc.currency ? b.amount : this.mustConv(b.amount, currency, acc.currency);
      if (t.acc_amount <= 0) throw bad('Summa juda kichik');
    }
    return t;
  }
  txSave(b) {
    const t = this.normTx(b),
      now = Date.now();
    let id = b.id,
      old = null;
    if (id) {
      old = this.row('SELECT * FROM finance_transactions WHERE id=? AND uid=?', String(id), this.uid);
      if (!old) throw bad('Operatsiya topilmadi', 'nf');
      this.run(
        'UPDATE finance_transactions SET type=?, amount=?, currency=?, account_id=?, acc_amount=?, to_account_id=?, to_amount=?, category_id=?, date=?, note=?, method=?, updated=? WHERE id=? AND uid=?',
        t.type,
        t.amount,
        t.currency,
        t.account_id,
        t.acc_amount,
        t.to_account_id,
        t.to_amount,
        t.category_id,
        t.date,
        t.note,
        t.method,
        now,
        id,
        this.uid
      );
    } else {
      if (this.row('SELECT COUNT(*) n FROM finance_transactions WHERE uid=?', this.uid).n >= 200000)
        throw bad('Operatsiyalar soni chegaraga yetdi');
      id = rand(14);
      this.insTx(id, t, now, null, null);
    }
    const alerts = t.type === 'expense' ? this.budgetAlerts(t.date) : [];
    this.flush();
    return {
      ok: true,
      id,
      tx: this.txOut(this.row('SELECT * FROM finance_transactions WHERE id=?', id)),
      accounts: this.accounts(),
      alerts
    };
  }
  insTx(id, t, now, recId, recDate) {
    this.run(
      'INSERT INTO finance_transactions(id, uid, type, amount, currency, account_id, acc_amount, to_account_id, to_amount, category_id, date, note, method, rec_id, rec_date, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      this.uid,
      t.type,
      t.amount,
      t.currency,
      t.account_id,
      t.acc_amount,
      t.to_account_id,
      t.to_amount,
      t.category_id,
      t.date,
      t.note,
      t.method,
      recId,
      recDate,
      now,
      now
    );
  }
  txDel(b) {
    const r = this.row(
      'SELECT id FROM finance_transactions WHERE id=? AND uid=?',
      String(b.id || ''),
      this.uid
    );
    if (!r) throw bad('Operatsiya topilmadi', 'nf');
    this.run('DELETE FROM finance_transactions WHERE id=? AND uid=?', r.id, this.uid);
    return { ok: true, accounts: this.accounts() };
  }
  txOut(r) {
    return (
      r && {
        id: r.id,
        type: r.type,
        amount: r.amount,
        currency: r.currency,
        account_id: r.account_id,
        acc_amount: r.acc_amount,
        to_account_id: r.to_account_id,
        to_amount: r.to_amount,
        category_id: r.category_id,
        date: r.date,
        note: r.note,
        method: r.method,
        rec_id: r.rec_id,
        created: r.created,
        updated: r.updated
      }
    );
  }
  txGet(id) {
    const r = this.row('SELECT * FROM finance_transactions WHERE id=? AND uid=?', String(id || ''), this.uid);
    if (!r) throw bad('Operatsiya topilmadi', 'nf');
    return { tx: this.txOut(r) };
  }
  txWhere(q) {
    const w = ['t.uid=?'],
      a = [this.uid];
    if (okDate(q.from)) {
      w.push('t.date>=?');
      a.push(q.from);
    }
    if (okDate(q.to)) {
      w.push('t.date<=?');
      a.push(q.to);
    }
    if (['income', 'expense', 'transfer'].includes(q.type)) {
      w.push('t.type=?');
      a.push(q.type);
    }
    if (q.cat && ID.test(q.cat)) {
      w.push('t.category_id=?');
      a.push(q.cat);
    }
    if (q.acc && ID.test(q.acc)) {
      w.push('(t.account_id=? OR t.to_account_id=?)');
      a.push(q.acc, q.acc);
    }
    if (q.cur && CURS.includes(q.cur)) {
      w.push('t.currency=?');
      a.push(q.cur);
    }
    const s = clean(q.q, 60).toLowerCase();
    if (s) {
      w.push("(lower(t.note) LIKE ? ESCAPE '\\' OR lower(COALESCE(c.name,'')) LIKE ? ESCAPE '\\')");
      const like = '%' + s.replace(/[\\%_]/g, m => '\\' + m) + '%';
      a.push(like, like);
    }
    return { w: w.join(' AND '), a };
  }
  txList(q) {
    const { w, a } = this.txWhere(q);
    const lim = Math.min(Math.max(Number(q.limit) || 50, 1), q.all ? 20000 : 200),
      off = Math.max(Number(q.offset) || 0, 0);
    const order =
      q.sort === 'old'
        ? 't.date ASC, t.created ASC'
        : q.sort === 'big'
          ? 't.amount DESC'
          : 't.date DESC, t.created DESC';
    const from =
      'FROM finance_transactions t LEFT JOIN finance_categories c ON c.id=t.category_id AND c.uid=t.uid';
    const items = this.rows(
      `SELECT t.* ${from} WHERE ${w} ORDER BY ${order} LIMIT ? OFFSET ?`,
      ...a,
      lim,
      off
    ).map(r => this.txOut(r));
    const total = this.row(`SELECT COUNT(*) n ${from} WHERE ${w}`, ...a).n;
    const sums = this.rows(
      `SELECT t.type, t.currency, SUM(t.amount) s ${from} WHERE ${w} AND t.type<>'transfer' GROUP BY t.type, t.currency`,
      ...a
    );
    return { items, total, sums, offset: off, more: off + items.length < total };
  }

  // ---------- budjet
  budgetSpent(period, catId, cur, p) {
    const [from, to] = periodRange(period, p.month_start);
    const rows = this.rows(
      `SELECT currency, SUM(amount) s FROM finance_transactions WHERE uid=? AND type='expense' AND date>=? AND date<? ${catId ? 'AND category_id=?' : ''} GROUP BY currency`,
      this.uid,
      from,
      to,
      ...(catId ? [catId] : [])
    );
    let spent = 0;
    const missing = [];
    for (const r of rows) {
      const v = this.conv(r.s, r.currency, cur);
      if (v == null) missing.push({ currency: r.currency, amount: r.s });
      else spent += v;
    }
    return { spent, missing, from, to };
  }
  budgets(period) {
    const p = this.prof();
    if (!okPeriod(period)) period = periodOf(this.today(p), p.month_start);
    const list = this.rows(
      'SELECT * FROM finance_budgets WHERE uid=? AND period=? ORDER BY category_id',
      this.uid,
      period
    ).map(b => {
      const s = this.budgetSpent(period, b.category_id, b.currency, p);
      return {
        id: b.id,
        period,
        category_id: b.category_id,
        amount: b.amount,
        currency: b.currency,
        spent: s.spent,
        left: b.amount - s.spent,
        pct: b.amount ? Math.round((s.spent * 1000) / b.amount) / 10 : 0,
        missing: s.missing
      };
    });
    const [from, to] = periodRange(period, p.month_start);
    return { period, from, to: addDays(to, -1), list, prev: prevPeriod(period) };
  }
  budgetSave(b) {
    const p = this.prof();
    const period = okPeriod(b.period) ? b.period : periodOf(this.today(p), p.month_start);
    if (!isAmt(b.amount)) throw bad('Limit summasini kiriting');
    const catId = b.category_id ? this.cat(b.category_id, 'expense').id : '';
    const cur = CURS.includes(b.currency) ? b.currency : p.base_cur,
      now = Date.now();
    const ex = this.row(
      'SELECT id FROM finance_budgets WHERE uid=? AND period=? AND category_id=?',
      this.uid,
      period,
      catId
    );
    if (b.id && ex && ex.id !== b.id) throw bad('Bu kategoriya uchun shu oyda budjet allaqachon bor');
    const id = b.id || ex?.id;
    if (id) {
      if (!this.row('SELECT 1 x FROM finance_budgets WHERE id=? AND uid=?', id, this.uid))
        throw bad('Budjet topilmadi', 'nf');
      this.run(
        'UPDATE finance_budgets SET period=?, category_id=?, amount=?, currency=?, updated=? WHERE id=? AND uid=?',
        period,
        catId,
        b.amount,
        cur,
        now,
        id,
        this.uid
      );
      this.run(
        'DELETE FROM finance_notifications WHERE uid=? AND key IN (?, ?)',
        this.uid,
        'b80:' + id,
        'b100:' + id
      ); // limit o‘zgardi — ogohlantirish qayta tekshiriladi
    } else
      this.run(
        'INSERT INTO finance_budgets(id, uid, period, category_id, amount, currency, created, updated) VALUES(?,?,?,?,?,?,?,?)',
        rand(12),
        this.uid,
        period,
        catId,
        b.amount,
        cur,
        now,
        now
      );
    this.budgetAlerts(periodRange(period, p.month_start)[0]);
    this.flush();
    return { ok: true, ...this.budgets(period) };
  }
  budgetDel(b) {
    const r = this.row(
      'SELECT period FROM finance_budgets WHERE id=? AND uid=?',
      String(b.id || ''),
      this.uid
    );
    if (!r) throw bad('Budjet topilmadi', 'nf');
    this.run('DELETE FROM finance_budgets WHERE id=? AND uid=?', b.id, this.uid);
    return { ok: true, ...this.budgets(r.period) };
  }
  budgetCopy(b) {
    if (!okPeriod(b.from) || !okPeriod(b.to) || b.from === b.to) throw bad('Davr noto‘g‘ri');
    const src = this.rows('SELECT * FROM finance_budgets WHERE uid=? AND period=?', this.uid, b.from);
    if (!src.length) throw bad('Tanlangan oyda budjet yo‘q');
    const now = Date.now();
    let n = 0;
    this.tx(() => {
      for (const s of src) {
        if (
          this.row(
            'SELECT 1 x FROM finance_budgets WHERE uid=? AND period=? AND category_id=?',
            this.uid,
            b.to,
            s.category_id
          )
        )
          continue;
        this.run(
          'INSERT INTO finance_budgets(id, uid, period, category_id, amount, currency, created, updated) VALUES(?,?,?,?,?,?,?,?)',
          rand(12),
          this.uid,
          b.to,
          s.category_id,
          s.amount,
          s.currency,
          now,
          now
        );
        n++;
      }
    });
    return { ok: true, copied: n, ...this.budgets(b.to) };
  }
  budgetHistory(q) {
    const p = this.prof();
    const n = Math.min(Math.max(Number(q.n) || 6, 1), 24);
    let per = okPeriod(q.period) ? q.period : periodOf(this.today(p), p.month_start);
    const out = [];
    for (let i = 0; i < n; i++) {
      const bs = this.rows('SELECT * FROM finance_budgets WHERE uid=? AND period=?', this.uid, per);
      const total = bs.find(x => !x.category_id);
      let limit = 0,
        spent = 0,
        cur = total ? total.currency : p.base_cur,
        over = 0;
      const missing = [];
      for (const b of bs) {
        const s = this.budgetSpent(per, b.category_id, b.currency, p);
        if (b.category_id && s.spent > b.amount) over++;
        if (total ? b === total : b.currency === cur) {
          limit += b.amount;
          spent += s.spent;
          if (b === total || !missing.length) missing.push(...s.missing);
        }
      }
      out.push({
        period: per,
        count: bs.length,
        limit,
        spent,
        currency: cur,
        over,
        missing,
        overall: !!total
      });
      per = prevPeriod(per);
    }
    return { history: out };
  }
  budgetAlerts(date) {
    const p = this.prof(),
      period = periodOf(date, p.month_start),
      out = [];
    const cats = new Map(this.cats().map(c => [c.id, c.name]));
    for (const b of this.rows('SELECT * FROM finance_budgets WHERE uid=? AND period=?', this.uid, period)) {
      const s = this.budgetSpent(period, b.category_id, b.currency, p);
      const pct = b.amount ? (s.spent * 100) / b.amount : 0;
      const what = b.category_id
        ? `“${cats.get(b.category_id) || 'Kategoriya'}” budjeti`
        : 'Oylik umumiy budjet';
      if (
        pct >= 100 &&
        this.notify(
          'budget',
          'b100:' + b.id,
          `${what} oshib ketdi`,
          `${fmtMinor(s.spent, b.currency)} sarflandi, limit ${fmtMinor(b.amount, b.currency)} (${Math.round(pct)}%).`,
          b.id
        )
      )
        out.push({ id: b.id, level: 100 });
      else if (
        pct >= 80 &&
        pct < 100 &&
        this.notify(
          'budget',
          'b80:' + b.id,
          `${what} 80% dan oshdi`,
          `${fmtMinor(s.spent, b.currency)} / ${fmtMinor(b.amount, b.currency)} — qolgan ${fmtMinor(b.amount - s.spent, b.currency)}.`,
          b.id
        )
      )
        out.push({ id: b.id, level: 80 });
    }
    return out;
  }

  // ---------- jamg‘arma
  goal(id) {
    const g = this.row(
      'SELECT * FROM finance_savings_goals WHERE id=? AND uid=?',
      String(id || ''),
      this.uid
    );
    if (!g) throw bad('Maqsad topilmadi', 'nf');
    return g;
  }
  saved(goalId) {
    return this.row(
      "SELECT COALESCE(SUM(CASE WHEN kind='dep' THEN amount ELSE -amount END),0) s FROM finance_savings_entries WHERE uid=? AND goal_id=?",
      this.uid,
      goalId
    ).s;
  }
  goals() {
    const sv = new Map(
      this.rows(
        "SELECT goal_id, SUM(CASE WHEN kind='dep' THEN amount ELSE -amount END) s FROM finance_savings_entries WHERE uid=? GROUP BY goal_id",
        this.uid
      ).map(r => [r.goal_id, r.s])
    );
    return this.rows('SELECT * FROM finance_savings_goals WHERE uid=? ORDER BY created', this.uid).map(g => {
      const s = sv.get(g.id) || 0;
      return {
        id: g.id,
        name: g.name,
        target: g.target,
        currency: g.currency,
        deadline: g.deadline,
        note: g.note,
        icon: g.icon,
        color: g.color,
        saved: s,
        pct: g.target ? Math.min(100, Math.round((s * 1000) / g.target) / 10) : 0,
        done: s >= g.target,
        created: g.created
      };
    });
  }
  goalSave(b) {
    const name = clean(b.name, 48);
    if (!name) throw bad('Maqsad nomini kiriting');
    if (!isAmt(b.target)) throw bad('Maqsad summasini kiriting');
    if (!CURS.includes(b.currency)) throw bad('Valyuta noto‘g‘ri');
    if (b.deadline && !okDate(b.deadline)) throw bad('Yakuniy sana noto‘g‘ri');
    const icon = /^[a-z]{2,16}$/.test(b.icon || '') ? b.icon : 'target',
      color = /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : '#A98BFF',
      now = Date.now();
    if (b.id) {
      const g = this.goal(b.id);
      if (
        g.currency !== b.currency &&
        this.row('SELECT COUNT(*) n FROM finance_savings_entries WHERE uid=? AND goal_id=?', this.uid, g.id).n
      )
        throw bad('Mablag‘ bor maqsadning valyutasini o‘zgartirib bo‘lmaydi');
      this.run(
        'UPDATE finance_savings_goals SET name=?, target=?, currency=?, deadline=?, note=?, icon=?, color=?, updated=? WHERE id=? AND uid=?',
        name,
        b.target,
        b.currency,
        b.deadline || '',
        clean(b.note, 300),
        icon,
        color,
        now,
        g.id,
        this.uid
      );
      this.run('DELETE FROM finance_notifications WHERE uid=? AND key=?', this.uid, 'goal:' + g.id + ':done');
      return { ok: true, id: g.id, goals: this.goals() };
    }
    if (this.row('SELECT COUNT(*) n FROM finance_savings_goals WHERE uid=?', this.uid).n >= 100)
      throw bad('Maqsadlar soni chegaraga yetdi');
    const id = rand(12);
    this.run(
      'INSERT INTO finance_savings_goals(id, uid, name, target, currency, deadline, note, icon, color, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id,
      this.uid,
      name,
      b.target,
      b.currency,
      b.deadline || '',
      clean(b.note, 300),
      icon,
      color,
      now,
      now
    );
    return { ok: true, id, goals: this.goals() };
  }
  goalDel(b) {
    const g = this.goal(b.id);
    if (this.saved(g.id) > 0)
      throw bad(
        'Maqsadda mablag‘ bor. Avval uni hisobga qaytarib oling — shunda pul yo‘qolmaydi.',
        'has_funds'
      );
    this.tx(() => {
      this.run('DELETE FROM finance_savings_entries WHERE uid=? AND goal_id=?', this.uid, g.id);
      this.run('DELETE FROM finance_savings_goals WHERE id=? AND uid=?', g.id, this.uid);
    });
    return { ok: true, goals: this.goals(), accounts: this.accounts() };
  }
  goalGet(id) {
    const g = this.goal(id);
    return {
      goal: this.goals().find(x => x.id === g.id),
      entries: this.rows(
        'SELECT id, kind, amount, account_id, acc_amount, date, note, created FROM finance_savings_entries WHERE uid=? AND goal_id=? ORDER BY date DESC, created DESC LIMIT 500',
        this.uid,
        g.id
      )
    };
  }
  goalEntry(b) {
    const g = this.goal(b.goal_id);
    if (!['dep', 'wd'].includes(b.kind)) throw bad('Amal noto‘g‘ri');
    if (!isAmt(b.amount)) throw bad('Summani kiriting');
    const acc = this.acc(b.account_id),
      date = okDate(b.date) ? b.date : this.today();
    const accAmt = acc.currency === g.currency ? b.amount : this.mustConv(b.amount, g.currency, acc.currency);
    if (b.kind === 'dep') {
      const bal = this.balances().get(acc.id) || 0;
      if (accAmt > bal)
        throw bad(`“${acc.name}” hisobida mablag‘ yetarli emas (${fmtMinor(bal, acc.currency)}).`, 'funds');
    } else {
      const s = this.saved(g.id);
      if (b.amount > s) throw bad(`Maqsadda faqat ${fmtMinor(s, g.currency)} bor`, 'funds');
    }
    this.run(
      'INSERT INTO finance_savings_entries(id, uid, goal_id, kind, amount, account_id, acc_amount, date, note, created) VALUES(?,?,?,?,?,?,?,?,?,?)',
      rand(12),
      this.uid,
      g.id,
      b.kind,
      b.amount,
      acc.id,
      accAmt,
      date,
      clean(b.note, 200),
      Date.now()
    );
    const s = this.saved(g.id);
    if (b.kind === 'dep' && s >= g.target)
      this.notify(
        'goal',
        'goal:' + g.id + ':done',
        `🎉 “${g.name}” maqsadiga erishildi`,
        `${fmtMinor(s, g.currency)} yig‘ildi (maqsad ${fmtMinor(g.target, g.currency)}).`,
        g.id
      );
    this.flush();
    return { ok: true, ...this.goalGet(g.id), goals: this.goals(), accounts: this.accounts() };
  }
  goalEntryDel(b) {
    const e = this.row(
      'SELECT * FROM finance_savings_entries WHERE id=? AND uid=?',
      String(b.id || ''),
      this.uid
    );
    if (!e) throw bad('Yozuv topilmadi', 'nf');
    if (e.kind === 'dep' && this.saved(e.goal_id) - e.amount < 0)
      throw bad(
        'Bu yozuvni o‘chirib bo‘lmaydi: undan keyin mablag‘ qaytarib olingan. Avval qaytarib olish yozuvini o‘chiring.'
      );
    if (e.kind === 'wd') {
      const bal = this.balances().get(e.account_id) || 0;
      if (bal - e.acc_amount < 0)
        throw bad('Hisobda mablag‘ yetarli emas — bu yozuvni o‘chirish hisobni manfiyga tushiradi.');
    }
    this.run('DELETE FROM finance_savings_entries WHERE id=? AND uid=?', e.id, this.uid);
    return { ok: true, ...this.goalGet(e.goal_id), goals: this.goals(), accounts: this.accounts() };
  }

  // ---------- qarzlar
  debt(id) {
    const d = this.row('SELECT * FROM finance_debts WHERE id=? AND uid=?', String(id || ''), this.uid);
    if (!d) throw bad('Qarz topilmadi', 'nf');
    return d;
  }
  paid(id) {
    return this.row(
      'SELECT COALESCE(SUM(amount),0) s FROM finance_debt_payments WHERE uid=? AND debt_id=?',
      this.uid,
      id
    ).s;
  }
  debts() {
    const pd = new Map(
      this.rows(
        'SELECT debt_id, SUM(amount) s, COUNT(*) n FROM finance_debt_payments WHERE uid=? GROUP BY debt_id',
        this.uid
      ).map(r => [r.debt_id, r])
    );
    return this.rows(
      "SELECT * FROM finance_debts WHERE uid=? ORDER BY status DESC, CASE WHEN due='' THEN '9999' ELSE due END, created DESC",
      this.uid
    ).map(d => {
      const p = pd.get(d.id);
      const paid = p?.s || 0;
      return {
        id: d.id,
        dir: d.dir,
        person: d.person,
        amount: d.amount,
        currency: d.currency,
        date: d.date,
        due: d.due,
        note: d.note,
        account_id: d.account_id,
        status: d.status,
        paid,
        left: d.amount - paid,
        payments: p?.n || 0,
        closed_at: d.closed_at,
        created: d.created
      };
    });
  }
  syncDebt(id) {
    const d = this.debt(id),
      left = d.amount - this.paid(id);
    const st = left <= 0 ? 'closed' : 'open';
    if (st !== d.status)
      this.run(
        'UPDATE finance_debts SET status=?, closed_at=?, updated=? WHERE id=? AND uid=?',
        st,
        st === 'closed' ? Date.now() : 0,
        Date.now(),
        id,
        this.uid
      );
  }
  debtSave(b) {
    if (!['lent', 'borrowed'].includes(b.dir)) throw bad('Qarz turi noto‘g‘ri');
    const person = clean(b.person, 60);
    if (!person) throw bad('Shaxs ismini kiriting');
    if (!isAmt(b.amount)) throw bad('Summani kiriting');
    if (!CURS.includes(b.currency)) throw bad('Valyuta noto‘g‘ri');
    if (!okDate(b.date)) throw bad('Sana noto‘g‘ri');
    if (b.due && (!okDate(b.due) || b.due < b.date)) throw bad('Qaytarish muddati noto‘g‘ri');
    let accId = '',
      accAmt = 0;
    if (b.account_id) {
      const a = this.acc(b.account_id);
      accId = a.id;
      accAmt = a.currency === b.currency ? b.amount : this.mustConv(b.amount, b.currency, a.currency);
    }
    const now = Date.now();
    if (b.id) {
      const d = this.debt(b.id),
        paid = this.paid(d.id);
      if (b.amount < paid)
        throw bad(`Summa allaqachon to‘langan ${fmtMinor(paid, d.currency)} dan kam bo‘lmasin`);
      if (d.currency !== b.currency && paid)
        throw bad('To‘lovlari bor qarzning valyutasini o‘zgartirib bo‘lmaydi');
      this.run(
        'UPDATE finance_debts SET dir=?, person=?, amount=?, currency=?, date=?, due=?, note=?, account_id=?, acc_amount=?, updated=? WHERE id=? AND uid=?',
        b.dir,
        person,
        b.amount,
        b.currency,
        b.date,
        b.due || '',
        clean(b.note, 300),
        accId,
        accAmt,
        now,
        d.id,
        this.uid
      );
      this.syncDebt(d.id);
      return { ok: true, id: d.id, debts: this.debts(), accounts: this.accounts() };
    }
    const id = rand(12);
    this.run(
      'INSERT INTO finance_debts(id, uid, dir, person, amount, currency, date, due, note, account_id, acc_amount, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      this.uid,
      b.dir,
      person,
      b.amount,
      b.currency,
      b.date,
      b.due || '',
      clean(b.note, 300),
      accId,
      accAmt,
      now,
      now
    );
    return { ok: true, id, debts: this.debts(), accounts: this.accounts() };
  }
  debtDel(b) {
    const d = this.debt(b.id);
    this.tx(() => {
      this.run('DELETE FROM finance_debt_payments WHERE uid=? AND debt_id=?', this.uid, d.id);
      this.run('DELETE FROM finance_debts WHERE id=? AND uid=?', d.id, this.uid);
      this.run("DELETE FROM finance_notifications WHERE uid=? AND ref=? AND kind='debt'", this.uid, d.id);
    });
    return { ok: true, debts: this.debts(), accounts: this.accounts() };
  }
  debtGet(id) {
    const d = this.debt(id);
    return {
      debt: this.debts().find(x => x.id === d.id),
      payments: this.rows(
        'SELECT id, amount, account_id, acc_amount, date, note, created FROM finance_debt_payments WHERE uid=? AND debt_id=? ORDER BY date DESC, created DESC',
        this.uid,
        d.id
      )
    };
  }
  debtPay(b) {
    const d = this.debt(b.debt_id);
    if (!isAmt(b.amount)) throw bad('To‘lov summasini kiriting');
    const left = d.amount - this.paid(d.id);
    if (left <= 0) throw bad('Bu qarz allaqachon to‘liq yopilgan');
    if (b.amount > left)
      throw bad(`Qolgan qarz ${fmtMinor(left, d.currency)}. Ko‘proq summa kiritib bo‘lmaydi.`);
    let accId = '',
      accAmt = 0;
    if (b.account_id) {
      const a = this.acc(b.account_id);
      accId = a.id;
      accAmt = a.currency === d.currency ? b.amount : this.mustConv(b.amount, d.currency, a.currency);
    }
    this.run(
      'INSERT INTO finance_debt_payments(id, uid, debt_id, amount, account_id, acc_amount, date, note, created) VALUES(?,?,?,?,?,?,?,?,?)',
      rand(12),
      this.uid,
      d.id,
      b.amount,
      accId,
      accAmt,
      okDate(b.date) ? b.date : this.today(),
      clean(b.note, 200),
      Date.now()
    );
    this.syncDebt(d.id);
    return { ok: true, ...this.debtGet(d.id), debts: this.debts(), accounts: this.accounts() };
  }
  debtPayDel(b) {
    const p = this.row(
      'SELECT * FROM finance_debt_payments WHERE id=? AND uid=?',
      String(b.id || ''),
      this.uid
    );
    if (!p) throw bad('To‘lov topilmadi', 'nf');
    this.run('DELETE FROM finance_debt_payments WHERE id=? AND uid=?', p.id, this.uid);
    this.syncDebt(p.debt_id);
    return { ok: true, ...this.debtGet(p.debt_id), debts: this.debts(), accounts: this.accounts() };
  }

  // ---------- takrorlanuvchi operatsiyalar (tasdiqlash yoki avtomatik rejim; (rec_id, rec_date) noyob — ikki marta yozilmaydi)
  recs() {
    const t = this.today();
    return this.rows('SELECT * FROM finance_recurring WHERE uid=? ORDER BY active DESC, next', this.uid).map(
      r => ({
        id: r.id,
        type: r.type,
        title: r.title,
        amount: r.amount,
        currency: r.currency,
        account_id: r.account_id,
        category_id: r.category_id,
        note: r.note,
        method: r.method,
        freq: r.freq,
        every: r.every,
        start: r.start,
        end: r.stop,
        next: r.next,
        auto: !!r.auto,
        active: !!r.active,
        due: !!r.active && r.next <= t && (!r.stop || r.next <= r.stop),
        ended: !!r.stop && r.next > r.stop
      })
    );
  }
  rec(id) {
    const r = this.row('SELECT * FROM finance_recurring WHERE id=? AND uid=?', String(id || ''), this.uid);
    if (!r) throw bad('Takrorlanuvchi operatsiya topilmadi', 'nf');
    return r;
  }
  recSave(b) {
    if (!['income', 'expense'].includes(b.type)) throw bad('Turi noto‘g‘ri');
    const title = clean(b.title, 48);
    if (!title) throw bad('Nomini kiriting (masalan: Ijara)');
    if (!isAmt(b.amount)) throw bad('Summani kiriting');
    const acc = this.acc(b.account_id),
      cat = this.cat(b.category_id, b.type);
    const cur = CURS.includes(b.currency) ? b.currency : acc.currency;
    if (cur !== acc.currency) this.mustConv(b.amount, cur, acc.currency);
    if (!FREQS.includes(b.freq)) throw bad('Takrorlanish davri noto‘g‘ri');
    const every = Number.isInteger(b.every) && b.every >= 1 && b.every <= 12 ? b.every : 1;
    if (!okDate(b.start)) throw bad('Boshlanish sanasi noto‘g‘ri');
    if (b.end && (!okDate(b.end) || b.end < b.start)) throw bad('Tugash sanasi noto‘g‘ri');
    const now = Date.now(),
      anchor = parseD(b.start).getUTCDate();
    const f = [
      b.type,
      title,
      b.amount,
      cur,
      acc.id,
      cat.id,
      clean(b.note, 200),
      METHODS.includes(b.method) ? b.method : 'cash',
      b.freq,
      every,
      b.start,
      b.end || '',
      anchor,
      b.auto ? 1 : 0,
      b.active === false ? 0 : 1
    ];
    let id = b.id;
    if (id) {
      const r = this.rec(id);
      // Jadval o‘zgarsa keyingi sana boshlanishdan qayta hisoblanadi, lekin allaqachon yozilganlar takrorlanmaydi.
      let next = r.next;
      if (r.start !== b.start || r.freq !== b.freq || r.every !== every) {
        next = b.start;
        const last = this.row(
          'SELECT MAX(rec_date) d FROM finance_transactions WHERE uid=? AND rec_id=?',
          this.uid,
          r.id
        ).d;
        let g = 0;
        while (last && next <= last && g++ < 2000) next = nextOcc(next, b.freq, every, anchor);
      }
      this.run(
        'UPDATE finance_recurring SET type=?, title=?, amount=?, currency=?, account_id=?, category_id=?, note=?, method=?, freq=?, every=?, start=?, stop=?, anchor=?, auto=?, active=?, next=?, updated=? WHERE id=? AND uid=?',
        ...f,
        next,
        now,
        r.id,
        this.uid
      );
    } else {
      if (this.row('SELECT COUNT(*) n FROM finance_recurring WHERE uid=?', this.uid).n >= 100)
        throw bad('Takrorlanuvchi operatsiyalar soni chegaraga yetdi');
      id = rand(12);
      this.run(
        'INSERT INTO finance_recurring(type, title, amount, currency, account_id, category_id, note, method, freq, every, start, stop, anchor, auto, active, next, id, uid, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ...f,
        b.start,
        id,
        this.uid,
        now,
        now
      );
    }
    const made = this.runAuto();
    this.flush();
    return { ok: true, id, made, recurring: this.recs(), accounts: this.accounts() };
  }
  recDel(b) {
    const r = this.rec(b.id);
    this.run('DELETE FROM finance_recurring WHERE id=? AND uid=?', r.id, this.uid);
    return { ok: true, recurring: this.recs() };
  }
  recOne(r, now) {
    // r.next sanasidagi bitta operatsiyani yozadi va keyingi sanaga o‘tadi
    const acc = this.acc(r.account_id, false),
      cat = this.row('SELECT id FROM finance_categories WHERE id=? AND uid=?', r.category_id, this.uid);
    if (!acc || !cat) throw bad('Hisob yoki kategoriya o‘chirilgan — takrorlanuvchi operatsiyani tahrirlang');
    const accAmt = r.currency === acc.currency ? r.amount : this.mustConv(r.amount, r.currency, acc.currency);
    let created = null;
    if (!this.row('SELECT 1 x FROM finance_transactions WHERE rec_id=? AND rec_date=?', r.id, r.next)) {
      created = rand(14);
      this.insTx(
        created,
        {
          type: r.type,
          amount: r.amount,
          currency: r.currency,
          account_id: acc.id,
          acc_amount: accAmt,
          to_account_id: null,
          to_amount: null,
          category_id: cat.id,
          date: r.next,
          note: r.note || r.title,
          method: r.method
        },
        now,
        r.id,
        r.next
      );
    }
    const next = nextOcc(r.next, r.freq, r.every, r.anchor);
    this.run(
      'UPDATE finance_recurring SET next=?, active=?, updated=? WHERE id=? AND uid=?',
      next,
      r.stop && next > r.stop ? 0 : 1,
      now,
      r.id,
      this.uid
    );
    this.run(
      'DELETE FROM finance_notifications WHERE uid=? AND key=? AND read=0',
      this.uid,
      `rec:${r.id}:${r.next}`
    );
    return created;
  }
  recConfirm(b) {
    const r = this.rec(b.id),
      t = this.today();
    if (!r.active || r.next > t || (r.stop && r.next > r.stop))
      throw bad('Bu operatsiyaning hozir tasdiqlanadigan sanasi yo‘q');
    let id;
    this.tx(() => {
      id = this.recOne(r, Date.now());
    });
    const alerts = r.type === 'expense' ? this.budgetAlerts(r.next) : [];
    this.flush();
    return { ok: true, tx_id: id, recurring: this.recs(), accounts: this.accounts(), alerts };
  }
  recSkip(b) {
    const r = this.rec(b.id);
    const next = nextOcc(r.next, r.freq, r.every, r.anchor);
    this.run(
      'UPDATE finance_recurring SET next=?, active=?, updated=? WHERE id=? AND uid=?',
      next,
      r.stop && next > r.stop ? 0 : 1,
      Date.now(),
      r.id,
      this.uid
    );
    this.run(
      'DELETE FROM finance_notifications WHERE uid=? AND key=? AND read=0',
      this.uid,
      `rec:${r.id}:${r.next}`
    );
    return { ok: true, recurring: this.recs() };
  }
  runAuto() {
    const t = this.today();
    let made = 0;
    for (const r0 of this.rows(
      'SELECT * FROM finance_recurring WHERE uid=? AND active=1 AND auto=1 AND next<=?',
      this.uid,
      t
    )) {
      let r = r0,
        g = 0;
      while (r && r.active && r.next <= t && (!r.stop || r.next <= r.stop) && g++ < 400) {
        try {
          let id;
          this.tx(() => {
            id = this.recOne(r, Date.now());
          });
          if (id) {
            made++;
            if (r.type === 'expense') this.budgetAlerts(r.next);
          }
        } catch (e) {
          if (e instanceof E) {
            this.notify(
              'rec',
              `recerr:${r.id}:${r.next}`,
              `“${r.title}” avtomatik yozilmadi`,
              e.message,
              r.id
            );
            break;
          }
          throw e;
        }
        r = this.row('SELECT * FROM finance_recurring WHERE id=?', r.id);
      }
    }
    return made;
  }

  // ---------- bildirishnomalar (ilova ichida saqlanadi; Telegram yoqilgan bo‘lsa bot orqali ham yuboriladi)
  notify(kind, key, title, body, ref = '') {
    try {
      this.run(
        'INSERT INTO finance_notifications(id, uid, kind, key, title, body, ref, created) VALUES(?,?,?,?,?,?,?,?)',
        rand(12),
        this.uid,
        kind,
        key,
        clean(title, 120),
        clean(body, 400),
        ref,
        Date.now()
      );
      return true;
    } catch (e) {
      if (String(e?.message || e).includes('UNIQUE')) return false;
      throw e;
    }
  }
  flush() {
    this.ctx.waitUntil(this.sendPending());
  }
  async tgSend(text) {
    const token = this.env.TELEGRAM_BOT_TOKEN;
    if (!token || !this.uid) return false;
    if (/TESTTOKEN$/.test(token)) {
      console.log('fin tg (dev):', this.uid, text.slice(0, 80));
      return true;
    }
    try {
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.uid,
          text,
          disable_web_page_preview: true,
          reply_markup: {
            inline_keyboard: [
              [{ text: '💳 ONE Finance’ni ochish', web_app: { url: 'https://playrell.vercel.app/fin/' } }]
            ]
          }
        })
      });
      const j = await r.json().catch(() => ({}));
      return !!j.ok;
    } catch {
      return false;
    }
  }
  async sendPending() {
    const p = this.prof();
    if (!p || !p.tg_notify) return;
    const list = this.rows(
      'SELECT id, title, body FROM finance_notifications WHERE uid=? AND sent=0 AND read=0 AND created>? ORDER BY created LIMIT 5',
      this.uid,
      Date.now() - 3 * 86400e3
    );
    for (const n of list) {
      const ok = await this.tgSend(`💳 ONE Finance\n\n${n.title}\n${n.body}`);
      this.run('UPDATE finance_notifications SET sent=? WHERE id=?', ok ? 1 : 2, n.id);
      if (!ok) break;
    }
  }
  checkDue() {
    // muddati yaqin qarzlar, kutilayotgan takroriy to‘lovlar, jamg‘arma muddati
    const t = this.today(),
      soon = addDays(t, 1),
      wk = addDays(t, 7);
    for (const d of this.rows(
      "SELECT * FROM finance_debts WHERE uid=? AND status='open' AND due<>'' AND due<=?",
      this.uid,
      soon
    )) {
      const left = d.amount - this.paid(d.id),
        who = d.dir === 'lent' ? `${d.person} sizga` : `Siz ${d.person}ga`;
      if (d.due < t)
        this.notify(
          'debt',
          `debt:${d.id}:late:${d.due}`,
          `Qarz muddati o‘tdi: ${d.person}`,
          `${who} ${fmtMinor(left, d.currency)} qaytarishi kerak edi (${d.due}).`,
          d.id
        );
      else
        this.notify(
          'debt',
          `debt:${d.id}:due:${d.due}`,
          `Qarz muddati: ${d.due === t ? 'bugun' : 'ertaga'}`,
          `${who} ${fmtMinor(left, d.currency)} qaytarishi kerak.`,
          d.id
        );
    }
    for (const r of this.rows(
      'SELECT * FROM finance_recurring WHERE uid=? AND active=1 AND auto=0 AND next<=?',
      this.uid,
      soon
    )) {
      if (r.stop && r.next > r.stop) continue;
      this.notify(
        'rec',
        `rec:${r.id}:${r.next}`,
        `${r.type === 'income' ? 'Kutilayotgan tushum' : 'To‘lov vaqti'}: ${r.title}`,
        `${fmtMinor(r.amount, r.currency)} — ${r.next <= t ? 'tasdiqlashni kutmoqda' : 'ertaga'}.`,
        r.id
      );
    }
    for (const g of this.goals())
      if (g.deadline && !g.done && g.deadline <= wk && g.deadline >= t)
        this.notify(
          'goal',
          `goal:${g.id}:dl`,
          `“${g.name}” muddati yaqin`,
          `${g.deadline} gacha yana ${fmtMinor(g.target - g.saved, g.currency)} kerak.`,
          g.id
        );
  }
  notifs() {
    return {
      list: this.rows(
        'SELECT id, kind, title, body, ref, created, read FROM finance_notifications WHERE uid=? ORDER BY created DESC LIMIT 100',
        this.uid
      ),
      unread: this.unread()
    };
  }
  unread() {
    return this.row('SELECT COUNT(*) n FROM finance_notifications WHERE uid=? AND read=0', this.uid).n;
  }
  notifRead(b) {
    if (b.all) this.run('UPDATE finance_notifications SET read=1 WHERE uid=?', this.uid);
    else
      this.run('UPDATE finance_notifications SET read=1 WHERE id=? AND uid=?', String(b.id || ''), this.uid);
    return { ok: true, unread: this.unread() };
  }
  async schedule(p) {
    // har kuni foydalanuvchi vaqti bilan 09:00 da tekshiruv
    const cur = await this.ctx.storage.getAlarm();
    if (cur && cur > Date.now()) return;
    const tz = (p?.tz ?? 300) * 60000,
      local = Date.now() + tz,
      day = 86400e3;
    let at = Math.floor(local / day) * day + 9 * 3600e3 - tz;
    if (at <= Date.now() + 60e3) at += day;
    await this.ctx.storage.setAlarm(at);
  }
  async alarm() {
    this.init();
    const p = this.rows('SELECT * FROM finance_profiles LIMIT 1')[0];
    if (!p) return;
    this.uid = p.uid;
    this.rc = new Map();
    try {
      this.runAuto();
      this.checkDue();
      await this.sendPending();
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + 86400e3);
    }
  }

  // ---------- holat (bosh sahifa uchun hammasi bitta so‘rovda)
  async state(q) {
    const p = this.prof();
    if (!p) return { profile: null };
    if (
      q.tz != null &&
      Number.isInteger(Number(q.tz)) &&
      Math.abs(Number(q.tz)) <= 840 &&
      Number(q.tz) !== p.tz
    ) {
      this.run('UPDATE finance_profiles SET tz=? WHERE uid=?', Number(q.tz), this.uid);
      p.tz = Number(q.tz);
    }
    const made = this.runAuto();
    this.checkDue();
    this.flush();
    await this.schedule(p);
    const period = periodOf(this.today(p), p.month_start);
    return {
      profile: this.pubProf(p),
      today: this.today(p),
      period,
      made,
      accounts: this.accounts(),
      categories: this.cats(),
      rates: this.latestRates(),
      goals: this.goals(),
      debts: this.debts(),
      recurring: this.recs(),
      budgets: this.budgets(period),
      unread: this.unread(),
      recent: this.rows(
        'SELECT * FROM finance_transactions WHERE uid=? ORDER BY date DESC, created DESC LIMIT 8',
        this.uid
      ).map(r => this.txOut(r)),
      count: this.row('SELECT COUNT(*) n FROM finance_transactions WHERE uid=?', this.uid).n
    };
  }

  // ---------- statistika: davr bo‘yicha jami, guruhlangan qator, kategoriyalar, oldingi davr bilan taqqoslash
  stats(q) {
    const p = this.prof(),
      base = CURS.includes(q.cur) ? q.cur : p.base_cur;
    if (!okDate(q.from) || !okDate(q.to) || q.to < q.from) throw bad('Davr noto‘g‘ri');
    const days = Math.round((parseD(q.to) - parseD(q.from)) / 86400e3) + 1;
    if (days > 3700) throw bad('Davr juda uzun');
    const group = ['day', 'week', 'month'].includes(q.group)
      ? q.group
      : days <= 31
        ? 'day'
        : days <= 120
          ? 'week'
          : 'month';
    const extra = [],
      ea = [];
    if (q.acc && ID.test(q.acc)) {
      extra.push('account_id=?');
      ea.push(q.acc);
    }
    if (q.cat && ID.test(q.cat)) {
      extra.push('category_id=?');
      ea.push(q.cat);
    }
    const W = `uid=? AND type<>'transfer' AND date>=? AND date<=?${extra.length ? ' AND ' + extra.join(' AND ') : ''}`;
    const rows = this.rows(
      `SELECT type, currency, date, category_id, SUM(amount) s, COUNT(*) n FROM finance_transactions WHERE ${W} GROUP BY type, currency, date, category_id`,
      this.uid,
      q.from,
      q.to,
      ...ea
    );
    const bk = d =>
      group === 'day'
        ? d
        : group === 'month'
          ? d.slice(0, 7)
          : (() => {
              const x = parseD(d);
              const wd = (x.getUTCDay() + 6) % 7;
              return addDays(d, -wd);
            })();
    const buckets = new Map();
    {
      let d = q.from,
        g = 0;
      while (d <= q.to && g++ < 4000) {
        const k = bk(d);
        if (!buckets.has(k)) buckets.set(k, { k, inc: 0, exp: 0 });
        d =
          group === 'month'
            ? addMonths(d.slice(0, 8) + '01', 1)
            : addDays(d, group === 'week' ? 7 - ((parseD(d).getUTCDay() + 6) % 7) : 1);
      }
    }
    const tot = { income: 0, expense: 0 },
      unconv = {},
      byCat = new Map();
    let count = 0;
    for (const r of rows) {
      count += r.n;
      const v = this.conv(r.s, r.currency, base);
      if (v == null) {
        const u = (unconv[r.currency] ||= { income: 0, expense: 0 });
        u[r.type] += r.s;
        continue;
      }
      tot[r.type] += v;
      const b = buckets.get(bk(r.date));
      if (b) b[r.type === 'income' ? 'inc' : 'exp'] += v;
      const c = byCat.get(r.category_id) || { category_id: r.category_id, type: r.type, sum: 0, n: 0 };
      c.sum += v;
      c.n += r.n;
      byCat.set(r.category_id, c);
    }
    const prevTo = addDays(q.from, -1),
      prevFrom = addDays(q.from, -days);
    const prev = { income: 0, expense: 0, unconv: false };
    for (const r of this.rows(
      `SELECT type, currency, SUM(amount) s FROM finance_transactions WHERE ${W} GROUP BY type, currency`,
      this.uid,
      prevFrom,
      prevTo,
      ...ea
    )) {
      const v = this.conv(r.s, r.currency, base);
      if (v == null) prev.unconv = true;
      else prev[r.type] += v;
    }
    const cats = [...byCat.values()].sort((a, b) => b.sum - a.sum);
    const avgDiv = Math.max(1, days);
    return {
      from: q.from,
      to: q.to,
      days,
      group,
      base,
      count,
      income: tot.income,
      expense: tot.expense,
      net: tot.income - tot.expense,
      unconv,
      avg_day_expense: Math.round(tot.expense / avgDiv),
      series: [...buckets.values()],
      categories: cats,
      top: cats.filter(c => c.type === 'expense').slice(0, 5),
      prev: { from: prevFrom, to: prevTo, ...prev, net: prev.income - prev.expense }
    };
  }

  exportAll() {
    const out = { exported: Date.now(), profile: this.pubProf(this.prof()) };
    for (const t of TABLES)
      if (t !== 'finance_profiles')
        out[t.replace('finance_', '')] = this.rows(`SELECT * FROM ${t} WHERE uid=?`, this.uid).map(r => {
          const { uid, ...rest } = r;
          return rest;
        });
    out.accounts_balances = this.accounts().map(a => ({ id: a.id, balance: a.balance }));
    return out;
  }
  async wipe(b) {
    if (b.confirm !== 'O‘CHIRISH') throw bad('Tasdiqlash so‘zi noto‘g‘ri');
    this.tx(() => {
      for (const t of TABLES) this.run(`DELETE FROM ${t} WHERE uid=?`, this.uid);
    });
    await this.ctx.storage.deleteAlarm();
    return { ok: true };
  }

  // ---------- fayllar (alohida 'one-fin-files' obyektida; faqat egasi yuklagan fayl, 15 daqiqa, tasodifiy 24 belgili kalit)
  fileCheck(b) {
    const kind = b.kind === 'xlsx' ? 'xlsx' : 'pdf';
    if (typeof b.b64 !== 'string') throw bad('Fayl yo‘q');
    let bin;
    try {
      bin = Uint8Array.from(atob(b.b64), c => c.charCodeAt(0));
    } catch {
      throw bad('Fayl buzilgan');
    }
    if (!bin.length || bin.length > FILE_MAX)
      throw new E(413, 'big', 'Fayl juda katta. Davrni qisqartiring.');
    if (kind === 'pdf' && String.fromCharCode(...bin.slice(0, 5)) !== '%PDF-') throw bad('Bu PDF emas');
    if (kind === 'xlsx' && !(bin[0] === 0x50 && bin[1] === 0x4b && bin[2] === 3 && bin[3] === 4))
      throw bad('Bu Excel fayl emas');
    return {
      kind,
      bin,
      name: fname(b.name, kind === 'pdf' ? '.pdf' : '.xlsx'),
      type:
        kind === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    };
  }
  filesInit() {
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS files(tok TEXT PRIMARY KEY, uid TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, body BLOB NOT NULL, exp INTEGER NOT NULL)'
    );
  }
  fileAdd(uid, b) {
    try {
      const f = this.fileCheck(b);
      this.filesInit();
      const now = Date.now();
      this.sql.exec('DELETE FROM files WHERE exp<?', now);
      this.sql.exec(
        'DELETE FROM files WHERE uid=? AND tok NOT IN (SELECT tok FROM files WHERE uid=? ORDER BY exp DESC LIMIT 4)',
        uid,
        uid
      );
      const tok = rand(24);
      this.sql.exec(
        'INSERT INTO files(tok, uid, name, type, body, exp) VALUES(?,?,?,?,?,?)',
        tok,
        uid,
        f.name,
        f.type,
        f.bin,
        now + FILE_TTL
      );
      return json({ url: `${SITE_API}/fin/f/${tok}/${encodeURIComponent(f.name)}`, name: f.name });
    } catch (e) {
      if (e instanceof E) return json({ error: e.code, message: e.message }, e.status);
      throw e;
    }
  }
  async send(uid, b) {
    const token = this.env.TELEGRAM_BOT_TOKEN;
    if (!token) return json({ error: 'cfg', message: 'Bot sozlanmagan' }, 503);
    let f;
    try {
      f = this.fileCheck(b);
    } catch (e) {
      if (e instanceof E) return json({ error: e.code, message: e.message }, e.status);
      throw e;
    }
    if (/TESTTOKEN$/.test(token)) return json({ ok: true, dev: true, name: f.name, size: f.bin.length });
    const fd = new FormData();
    fd.append('chat_id', uid);
    fd.append('caption', clean(b.caption, 900) || '💳 ONE Finance hisoboti');
    fd.append('document', new Blob([f.bin], { type: f.type }), f.name);
    const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd });
    const j = await r.json().catch(() => ({}));
    if (!j.ok)
      return json(
        {
          error: 'tg',
          message:
            j.error_code === 403
              ? 'Avval @Onegameapp botini ishga tushiring (Start).'
              : 'Telegram faylni qabul qilmadi. Keyinroq urinib ko‘ring.'
        },
        502
      );
    return json({ ok: true });
  }
  fileGet(rest) {
    this.filesInit();
    const [tok] = rest.split('/');
    const r = this.row('SELECT name, type, body, exp FROM files WHERE tok=?', tok || '');
    if (!r || r.exp < Date.now())
      return new Response('Fayl muddati tugagan. ONE Finance’dan qayta yuklab oling.', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS }
      });
    return new Response(r.body, {
      headers: {
        'Content-Type': r.type,
        'Content-Disposition': `attachment; filename="${r.name}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...CORS
      }
    });
  }
}

// ONE JOBS — umumiy yordamchilar (jobs.js va jobs-ops.js uchun)
import {
  REGIONS,
  CATEGORIES,
  SCHEDULES,
  WORK,
  EXPERIENCE,
  START,
  APP_STATUS,
  PRODUCTS
} from './jobs-data.js';

export const SITE = 'https://playrell.vercel.app';
export const SITE_API = 'https://playrell-mars.timaau90.workers.dev';
export const FILE_MAX = 5 * 1024 * 1024,
  CHUNK = 1500000,
  USER_QUOTA = 60 * 1024 * 1024;
export const FREE_SLOTS = 5,
  PREMIUM_SLOTS = 30,
  INVITES_FREE = 10,
  INVITES_PRO = 100,
  SAVED_CAND_FREE = 30;
export const REPORT_HIDE = 3; // shuncha alohida foydalanuvchi shikoyat qilsa e’lon/sharh avtomatik yashiriladi
export const DAY = 86400e3;
export const MIMES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/plain': 'txt'
};
export const IMG = ['image/jpeg', 'image/png', 'image/webp'];

export const REG = new Map(REGIONS.map(([id, name, d]) => [id, { id, name, d: new Set(d) }]));
export const CAT = new Map(CATEGORIES.map(([id, name, ic]) => [id, { id, name, ic }]));
export const SCH = new Map(SCHEDULES),
  WRK = new Map(WORK),
  EXP = new Map(EXPERIENCE),
  STR = new Map(START),
  AST = new Map(APP_STATUS);
export const PROD = new Map(
  PRODUCTS.map(([id, name, desc, price, days]) => [id, { id, name, desc, price, days }])
);

// ---------- yordamchilar ----------
export const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const enc = s => new TextEncoder().encode(s);
export async function hmac(key, data) {
  const k = await crypto.subtle.importKey(
    'raw',
    typeof key === 'string' ? enc(key) : key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', k, enc(data));
}
export const b64u = buf =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
// Telegram imzosi: initData ham, requestContact javobi ham shu usulda tekshiriladi.
export async function tgSigned(raw, token, maxAge) {
  if (!token || typeof raw !== 'string' || !raw || raw.length > 8192) return null;
  try {
    const p = new URLSearchParams(raw);
    const hash = p.get('hash');
    if (!/^[0-9a-f]{64}$/.test(hash || '')) return null;
    p.delete('hash');
    const check = [...p.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secret = await hmac('WebAppData', token);
    if (hex(await hmac(new Uint8Array(secret), check)) !== hash) return null;
    const auth = Number(p.get('auth_date')),
      now = Date.now() / 1000;
    if (!Number.isFinite(auth) || auth > now + 60 || now - auth > maxAge) return null;
    return p;
  } catch {
    return null;
  }
}
export async function verifyTelegram(initData, token) {
  const p = await tgSigned(initData, token, 7 * 86400);
  if (!p) return null;
  try {
    const u = JSON.parse(p.get('user') || 'null');
    if (!u || !Number.isSafeInteger(u.id) || u.id <= 0) return null;
    return {
      id: String(u.id),
      name: clean([u.first_name, u.last_name].filter(Boolean).join(' '), 60),
      username: clean(u.username, 40)
    };
  } catch {
    return null;
  }
}
export async function verifyContact(raw, token, uid) {
  const p = await tgSigned(raw, token, 3600);
  if (!p) return null;
  try {
    const c = JSON.parse(p.get('contact') || 'null');
    if (!c || String(c.user_id) !== uid) return null;
    return normPhone(c.phone_number);
  } catch {
    return null;
  }
}
export function normPhone(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.length === 9) d = '998' + d;
  return /^\d{10,15}$/.test(d) ? '+' + d : '';
}
export const ABC = '23456789abcdefghijkmnpqrstuvwxyz';
export const rand = n => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map(b => ABC[b % ABC.length]).join('');
};
export const clean = (s, n) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, n);
export const text = (s, n) =>
  String(s ?? '')
    .replace(/\r/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, n);
export const int = (v, lo, hi) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo;
};
export const fold = s =>
  String(s || '')
    .toLowerCase()
    .replace(/[‘’ʻʼ`´']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
export const ID = /^[a-z0-9]{8,24}$/;
export const sid = v => (ID.test(String(v || '')) ? String(v) : '');
export const uidOk = v => (/^[0-9]{1,16}$/.test(String(v || '')) ? String(v) : '');
export const escH = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Init-Data, X-Contact',
  'Access-Control-Max-Age': '86400'
};
export const json = (o, status = 200) =>
  new Response(JSON.stringify(o), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS }
  });
export const fail = (status, error, message, extra) => json({ error, message, ...(extra || {}) }, status);

// Avtomatik moderatsiya: firibgarlik, taqiqlangan faoliyat va spam belgilari. Topilsa e’lon rad etiladi va sababi ko‘rsatiladi.
export const BAN = [
  [
    /oldindan\s+to.?lov|avans\s+to.?la|depozit\s+(to.?la|qo.?y)|ro.?yxatdan\s+o.?tish\s+pullik|kartaga\s+pul\s+(tashla|o.?tkaz)|предоплат/i,
    'Ishga kirish uchun pul so‘rash taqiqlangan (firibgarlik belgisi)'
  ],
  [
    /piramida|mlm\b|network\s*marketing|investitsiya\s+(qiling|kiriting)|kafolatlangan\s+daromad|kuniga\s+\d+\s*\$/i,
    'Moliyaviy piramida yoki kafolatlangan daromad va’dasi'
  ],
  [
    /zakladka|закладк|narkoti|spays|kazino|bukmeker|1xbet|stavka\s+qo.?yish|eskort|intim|18\+/i,
    'Noqonuniy yoki taqiqlangan faoliyat'
  ],
  [
    /alkogol|aroq|pivo\b|vino\b|konyak|viski|алкогол|водк|пиво/i,
    'ONE platformasida alkogol bilan bog‘liq e’lonlar joylashtirilmaydi'
  ],
  [/pasport(ingiz)?ni\s+(bering|topshiring|qoldiring)/i, 'Pasportni garovga so‘rash taqiqlangan']
];
export function moderate(v) {
  const all = [v.title, v.duties, v.reqs, v.benefits, v.address].join('\n');
  for (const [re, why] of BAN) if (re.test(all)) return why;
  if (/https?:\/\/|t\.me\/|@[a-z0-9_]{4,}/i.test(v.title))
    return 'Lavozim nomida havola yoki username bo‘lmasligi kerak';
  if (/(\+?998)?[\s-]?\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/.test(v.title))
    return 'Lavozim nomida telefon raqami bo‘lmasligi kerak';
  if (/(.)\1{7,}/.test(all)) return 'Matnda takrorlangan belgilar ko‘p (spam belgisi)';
  const letters = v.title.replace(/[^A-Za-zА-Яа-яЁё]/g, '');
  if (letters.length >= 8 && letters === letters.toUpperCase())
    return 'Lavozim nomini katta harflar bilan yozmang';
  if (v.salary_max && v.salary_min > v.salary_max) return 'Minimal maosh maksimaldan katta bo‘lmasligi kerak';
  if (v.salary_max > 500e6 || v.salary_min > 500e6) return 'Maosh qiymati real emas';
  if ((v.salary_min && v.salary_min < 100000) || (v.salary_max && v.salary_max < 100000))
    return 'Maosh so‘mda to‘liq yozilsin (masalan 4 000 000)';
  return '';
}

// ONE HALAL — server qismi (Cloudflare Worker + Durable Object SQLite).
// Marshrutlar (playrell-mars worker domenida):
//   /halal/api/*   → skaner, tahlil, boykot, tarix (Telegram initData server tomonda tekshiriladi)
//   /halal/health  → holat
// Ikki MUSTAQIL tekshiruv: halollik (ingredient bazasi + rasmiy qarorlar) va boykot (rasmiy tashkilot ro‘yxatlari).
// Hech qanday fatvo, sertifikat yoki boykot aloqasi o‘ylab topilmaydi. Manbasi yo‘q narsa "ma’lumot yetarli emas".
// Mahsulot ma’lumotlari: Open Food Facts / Open Beauty Facts / Open Products Facts (ODbL) + foydalanuvchi qo‘shgan
// (har doim "tekshirilmagan" belgisi bilan). Barcha so‘rovlar bitta "catalog" Durable Object’da (SQLite).

import * as D from './halal-data.js';

const ENGINE = 'h1';
const UA = 'ONE-Halal/1.0 (https://playrell.vercel.app)';
const PRODUCT_TTL = 7 * 86400e3,
  MISS_TTL = 86400e3,
  SEARCH_TTL = 86400e3,
  NEWS_TTL = 6 * 3600e3;
const PHOTO_MAX = 700e3;
const LANGS = ['uz', 'ru', 'en', 'ar'];

// ---------- umumiy yordamchilar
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
      lang: String(u.language_code || '')
    };
  } catch {
    return null;
  }
}
const ABC = '23456789abcdefghijkmnpqrstuvwxyz';
const rid = (n = 12) => {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return [...a].map(b => ABC[b % ABC.length]).join('');
};
const clean = (s, n) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, n);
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
const bad = (m, code = 'bad') => new E(400, code, m);

// Shtrix-kod: faqat raqamlar (EAN-8/13, UPC-A/E, ITF-14) yoki boshqa formatlar uchun xavfsiz qisqa satr
function normCode(c) {
  const s = String(c ?? '').trim();
  if (/^\d{6,14}$/.test(s)) return s;
  return null;
}
// GTIN nazorat raqami (EAN-8/12/13/14)
function gtinOk(s) {
  if (!/^\d{8}$|^\d{12,14}$/.test(s)) return false;
  const d = s.split('').map(Number);
  const chk = d.pop();
  let sum = 0;
  d.reverse().forEach((n, i) => (sum += n * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === chk;
}
// UPC-E → UPC-A (12) kengaytirish
function upcEtoA(s) {
  if (!/^[01]\d{7}$/.test(s)) return null;
  const ns = s[0],
    m = s.slice(1, 7),
    chk = s[7];
  const l = m[5];
  let body;
  if ('012'.includes(l)) body = m.slice(0, 2) + l + '0000' + m.slice(2, 5);
  else if (l === '3') body = m.slice(0, 3) + '00000' + m.slice(3, 5);
  else if (l === '4') body = m.slice(0, 4) + '00000' + m[4];
  else body = m.slice(0, 5) + '0000' + l;
  return ns + body + chk;
}
// Qidiruv variantlari: EAN-13 ↔ UPC-A (oldidan 0), UPC-E → UPC-A
function codeVariants(c) {
  const v = [c];
  if (c.length === 12) v.push('0' + c);
  if (c.length === 13 && c[0] === '0') v.push(c.slice(1));
  if (c.length === 8) {
    const a = upcEtoA(c);
    if (a && gtinOk(a)) v.push(a, '0' + a);
  }
  return [...new Set(v)];
}

// =====================================================================================
// TAHLIL MOTORI — ingredientlar bazasi bo‘yicha (sun’iy intellekt hukm chiqarmaydi)
// =====================================================================================
const STRIP = s => s.normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '');
const norm = s =>
  STRIP(String(s || '').toLowerCase())
    .replace(/[‘’ʻʼ`´]/g, "'")
    .replace(/[\u00a0\u2009]/g, ' ');
const words = s =>
  (
    norm(s)
      .replace(/[-–—_/]/g, ' ')
      .match(/[\p{L}\p{N}']+/gu) || []
  )
    .map(w => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
const tagOf = s =>
  STRIP(String(s || '').toLowerCase())
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u0400-\u04ff\u0600-\u06ff]+/g, '-')
    .replace(/^-+|-+$/g, '');

const FAT = Object.fromEntries(D.FATWAS.map(f => [f.id, f]));
const INST = Object.fromEntries(D.INSTITUTIONS.map(i => [i.id, i]));
const ASL = {
  src: 'iifa198',
  point: '1',
  verdict: 'allow',
  text: {
    uz: 'Asl qoida: narsa pok va ruxsat, taqiqqa dalil bo‘lmasa.',
    en: 'Principle: things are pure and permissible unless a proof of prohibition exists.'
  }
};
const ORIGIN_OF_E = code => {
  const n = parseInt(code.slice(1), 10);
  if (n >= 170 && n < 180) return 'mineral';
  if (n >= 500 && n < 600) return 'mineral';
  return 'synthetic';
};

const ENTRIES = new Map(); // id → entry
const TERMS = new Map(); // "so‘z so‘z" → entry | {neutral:true}
const PREFIX = []; // [stem, entry]
const CODES = new Map(); // E-kod → entry
const OFFID = new Map(); // en:xxx → entry
const STOP = new Set(
  'and or of with from the a in to contains contain may traces trace min max total minimum и или из с со в на для со следы содержит может va yoki bilan dan da uchun hamda ham de du des et la le les en y con del und mit von aus ve ile veya و من في مع او'.split(
    ' '
  )
);
const PLANT_MARK = new Set([
  'vegetable',
  'vegetal',
  'plant',
  'plants',
  'pflanzlich',
  'pflanzliche',
  'pflanzlichen',
  'pflanzlicher',
  "o'simlik",
  'osimlik',
  'bitkisel',
  'نباتي',
  'نباتيه',
  'palm',
  'soy',
  'soya',
  'sunflower',
  'rapeseed',
  'coconut',
  'olive',
  'vegan',
  'веган',
  'vegano'
]);
const PLANT_STEM = [
  'растительн',
  'vegetal',
  'vegetaux',
  'pflanzl',
  'пальмов',
  'соев',
  'подсолнечн',
  'рапсов'
];
const HALAL_MARK = new Set(['halal', 'halol', 'халяль', 'халал', 'حلال', 'helal']);
const ALCFREE = [
  'non alcoholic',
  'alcohol free',
  'alcoholfree',
  'без спирта',
  'безалкогольн',
  'alkogolsiz',
  'sans alcool',
  'sin alcohol',
  'alkoholfrei',
  'alkolsuz',
  'خالي من الكحول'
];

function addTerm(t, e) {
  const t2 = String(t).trim();
  if (!t2) return;
  if (t2.endsWith('*')) return void PREFIX.push([norm(t2.slice(0, -1)), e]);
  const k = words(t2).join(' ');
  if (!k) return;
  const cur = TERMS.get(k);
  if (!cur || cur.neutral) TERMS.set(k, e);
}
function buildIndex() {
  const NEU = { neutral: true };
  for (const t of D.NEUTRAL) addTerm(t, NEU);
  for (const [code, name] of D.E_PLAIN.split('|').map(x => x.split(':'))) {
    const e = {
      id: 'e_' + code.toLowerCase(),
      st: 'halal',
      origin: ORIGIN_OF_E(code),
      cat: 'additive',
      e: code,
      names: { en: name },
      plain: true,
      refs: [ASL],
      why: {
        uz: 'O‘simlik, mineral yoki sintetik usulda olinadigan qo‘shimcha. Taqiqqa dalil yo‘q.',
        en: 'Plant, mineral or synthetic additive. No proof of prohibition.'
      }
    };
    ENTRIES.set(e.id, e);
    CODES.set(code, e);
    addTerm(name, e);
    OFFID.set('en:' + code.toLowerCase(), e);
  }
  for (const [id, uz, ru, en, ar, alias, off] of D.PLAIN) {
    const e = {
      id,
      st: 'halal',
      origin: 'plant',
      cat: 'basic',
      names: { uz, ru, en, ar },
      plain: true,
      refs: [ASL],
      why: {
        uz: 'O‘simlik, mineral yoki sintetik manbali. Taqiqqa dalil yo‘q.',
        en: 'Plant, mineral or synthetic origin. No proof of prohibition.'
      }
    };
    ENTRIES.set(id, e);
    for (const t of [uz, ru, en, ar, ...alias]) addTerm(t, e);
    for (const o of off) OFFID.set(o, e);
  }
  for (const x of D.INGREDIENTS) {
    const e = { ...x };
    ENTRIES.set(e.id, e);
    for (const t of [...Object.values(e.names), ...(e.m || [])]) addTerm(t, e);
    for (const t of e.not || []) TERMS.set(words(t).join(' '), NEU);
    for (const c of [e.e, ...(e.codes || [])].filter(Boolean)) {
      CODES.set(c, e);
      OFFID.set('en:' + c.toLowerCase(), e);
    }
    for (const o of e.off || []) OFFID.set(o, e);
  }
}
buildIndex();

const ECODE = /(^|[^\p{L}\p{N}])[eе]\s?-?\s?(\d{3,4})\s?([a-j]|i{1,3}|iv|vi?)?(?![\p{L}\p{N}])/gu;
const INS = /(^|[^\p{L}\p{N}])(?:ins|ин)\s?(\d{3,4})(?![\p{N}])/gu;
function codeEntry(num, suf) {
  const base = 'E' + num;
  const s = suf && /^[a-j]$/.test(suf) ? suf.toUpperCase() : '';
  return CODES.get(base + s) || CODES.get(base) || null;
}
function codeOf(num, suf) {
  return 'E' + num + (suf && /^[a-j]$/.test(suf) ? suf : '');
}

// Bitta matn bo‘lagini moslash → { hits:[entry], left:[so‘zlar], quals }
function matchChunk(raw) {
  let t = norm(raw).replace(/\d+(?:[.,]\d+)?\s*%/g, ' ');
  const hits = [],
    unknownCodes = [];
  const onCode = (m, pre, num, suf) => {
    const e = codeEntry(num, suf);
    if (e) hits.push(e);
    else unknownCodes.push(codeOf(num, suf).toUpperCase());
    return pre + ' ';
  };
  t = t.replace(ECODE, onCode).replace(INS, onCode);
  const w = words(t);
  const used = new Array(w.length).fill(false);
  for (let n = Math.min(7, w.length); n >= 1; n--)
    for (let i = 0; i + n <= w.length; i++) {
      let free = true;
      for (let j = i; j < i + n; j++) if (used[j]) free = false;
      if (!free) continue;
      const e = TERMS.get(w.slice(i, i + n).join(' '));
      if (!e) continue;
      for (let j = i; j < i + n; j++) used[j] = true;
      if (!e.neutral) hits.push(e);
    }
  for (let i = 0; i < w.length; i++) {
    if (used[i]) continue;
    const p = PREFIX.find(([s]) => w[i].startsWith(s));
    if (p) {
      used[i] = true;
      hits.push(p[1]);
    }
  }
  const nt = ' ' + w.join(' ') + ' ';
  const quals = {
    plant: w.some(x => PLANT_MARK.has(x)) || w.some(x => PLANT_STEM.some(s => x.startsWith(s))),
    halal: w.some(x => HALAL_MARK.has(x)),
    alcfree: ALCFREE.some(a => nt.includes(' ' + a))
  };
  const left = w.filter(
    (x, i) => !used[i] && !STOP.has(x) && !/^\d/.test(x) && x.length > 2 && !PLANT_MARK.has(x)
  );
  return { hits, left, unknownCodes, quals };
}

// Matnni qismlarga bo‘lish (qavslar ichidagilar ota qismga bog‘lanadi)
function splitText(text) {
  const s = String(text || '')
    .replace(/\r/g, '\n')
    .replace(/_/g, ' ')
    .slice(0, 6000);
  const out = [];
  const stack = [];
  let cur = '';
  const push = () => {
    const c = cur.trim();
    if (c) out.push({ text: c, parent: stack.length ? stack[stack.length - 1] : -1 });
    cur = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      push();
      stack.push(out.length - 1);
    } else if (ch === ')' || ch === ']' || ch === '}') {
      push();
      stack.pop();
    } else if (
      ',;•·|\n'.includes(ch) ||
      (ch === '.' && !/\d/.test(s[i + 1] || '')) ||
      ch === ':' ||
      ch === '،' ||
      ch === '؛'
    ) {
      // ":" — "emulgator: E471" — sinf nomi va modda alohida
      push();
    } else cur += ch;
  }
  push();
  return out.slice(0, 200);
}

const SLAUGHTER_DEP = new Set([
  'meat',
  'gelatin',
  'beef_gelatin',
  'collagen',
  'bone_phosphate',
  'emulsifiers_fat',
  'glycerol',
  'stearate',
  'nucleotides',
  'rennet',
  'enzymes',
  'cysteine'
]);
function resolve(e, ctx, q, labels) {
  let st = e.st,
    refs = e.refs || [],
    note = null;
  if (e.id === 'ethanol' && ctx === 'cosmetic') {
    st = 'halal';
    refs = e.refs.filter(r => r.point === 'Q17' || r.point === 'Q15');
    note = 'cosmetic_alcohol';
  } else if (e.id === 'ethanol' && ctx === 'medicine') {
    refs = e.refs.filter(r => r.point === '§3' || r.point === 'Q15');
    note = 'medicine_alcohol';
  } else if (e.id === 'wine' && q.alcfree) {
    st = 'doubt';
    note = 'alcohol_free_claim';
  } else if (st !== 'haram' && e.origin === 'mixed' && (q.plant || labels.vegan)) {
    st = 'halal';
    note = q.plant ? 'plant_stated' : 'vegan_label';
  } else if (st !== 'haram' && e.origin === 'mixed' && labels.vegetarian && e.id !== 'enzymes') {
    st = 'halal';
    note = 'vegetarian_label';
  } else if (st === 'doubt' && q.halal && SLAUGHTER_DEP.has(e.id)) {
    st = 'halal';
    note = 'halal_stated';
  }
  return { st, refs, note };
}
const OFF_VEGAN = {
  id: 'off_vegan',
  st: 'halal',
  origin: 'plant',
  cat: 'basic',
  plain: true,
  names: {
    uz: 'Hayvon manbasiz modda (OFF taksonomiyasi)',
    ru: 'Вещество без животного происхождения (таксономия OFF)',
    en: 'Non-animal ingredient (OFF taxonomy)',
    ar: 'مكون غير حيواني (تصنيف OFF)'
  },
  refs: [ASL],
  why: {
    uz: 'Open Food Facts taksonomiyasi bu moddani hayvon manbasiz deb belgilagan; bizning bazada taqiqqa dalil yo‘q.',
    en: 'Open Food Facts taxonomy marks this as non-animal; no proof of prohibition in our database.'
  }
};
ENTRIES.set(OFF_VEGAN.id, OFF_VEGAN);
const RANK = { haram: 3, doubt: 2, unknown: 1, halal: 0 };

function ctxOf(p) {
  if (p.ptype === 'cosmetic' || p.ptype === 'hygiene') return 'cosmetic';
  if (p.ptype === 'medicine') return 'medicine';
  const c = p.categories || [];
  if (c.some(x => /medicine|medicament|dietary-supplement|food-supplement|vitamin/.test(x)))
    return 'medicine';
  return 'food';
}

// Asosiy tahlil. p: { ingredients (OFF massivi) | ingredients_text, labels[], categories[], ptype }
export function analyze(p) {
  const ctx = ctxOf(p);
  const labels = {
    vegan: (p.labels || []).some(l => /(^|:)vegan$/.test(l)),
    vegetarian: (p.labels || []).some(l => /(^|:)vegetarian$/.test(l)),
    halal: (p.labels || []).filter(l => /halal|حلال|halol|халял/.test(l))
  };
  const items = new Map();
  const unknown = [];
  const addHit = (e, text, q) => {
    const r = resolve(e, ctx, q, labels);
    const k = e.id + ':' + r.st;
    const it = items.get(k);
    if (it) {
      if (it.texts.length < 4 && !it.texts.includes(text)) it.texts.push(text);
      return;
    }
    items.set(k, { id: e.id, texts: [text], st: r.st, note: r.note, refs: r.refs, e: e.e || null });
  };
  const chunks = [];
  // 1) Open Food Facts tuzilgan ro‘yxati
  const walk = (arr, depth) => {
    for (const g of arr || []) {
      if (!g || depth > 4) continue;
      const id = String(g.id || '');
      const text = clean(g.text || id.replace(/^[a-z]{2}:/, ''), 200);
      const e = OFFID.get(id.toLowerCase()) || OFFID.get(id);
      const hasKids = Array.isArray(g.ingredients) && g.ingredients.length;
      if (e) addHit(e, text, { plant: false, halal: false, alcfree: false });
      else if (!hasKids) {
        // Open Food Facts taksonomiyasi bu moddani hayvonsiz (vegan: yes) deb belgilagan va bizning bazada qarshi dalil yo‘q
        const m = matchChunk(text);
        if (m.hits.length || m.unknownCodes.length) chunks.push({ text, parent: -1 });
        else if (g.vegan === 'yes' && /^en:[a-z0-9-]+$/.test(id)) addHit(OFF_VEGAN, text, {});
        else chunks.push({ text, parent: -1 });
      }
      if (hasKids) walk(g.ingredients, depth + 1);
    }
  };
  let src = 'none';
  if (Array.isArray(p.ingredients) && p.ingredients.length) {
    src = 'structured';
    walk(p.ingredients, 0);
  } else if (p.ingredients_text && String(p.ingredients_text).trim().length > 1) {
    src = 'text';
    chunks.push(...splitText(p.ingredients_text));
  }
  // 2) Matn bo‘laklari
  const res = chunks.map(c => ({ c, m: matchChunk(c.text) }));
  res.forEach(({ c, m }, i) => {
    // Qavs ichidagi "o‘simlik/halol" belgisi ota qismga ham ta’sir qiladi
    const kids = res.filter(r => r.c.parent === i);
    const q = { ...m.quals };
    for (const k of kids) {
      if (k.m.quals.plant && !k.m.hits.some(h => h.origin === 'animal')) q.plant = true;
      if (k.m.quals.halal) q.halal = true;
    }
    if (c.parent >= 0 && res[c.parent]) {
      const pq = res[c.parent].m.quals;
      if (pq.plant) q.plant = true;
      if (pq.halal) q.halal = true;
    }
    for (const h of m.hits) addHit(h, clean(c.text, 200), q);
    for (const uc of m.unknownCodes) unknown.push(uc);
    const kidsHit = kids.some(k => k.m.hits.length);
    if (
      !m.hits.length &&
      m.left.length &&
      !kidsHit &&
      !(c.parent >= 0 && res[c.parent].m.hits.length && m.left.length <= 2)
    )
      unknown.push(clean(c.text, 120));
  });
  // 3) Kategoriya bo‘yicha
  const cats = p.categories || [];
  const catFlags = [];
  if (
    cats.some(x =>
      /^en:(alcoholic-beverages|wines|beers|spirits|liqueurs|ciders|sparkling-wines|red-wines|white-wines)$/.test(
        x
      )
    ) &&
    !cats.some(x => /non-alcoholic|alcohol-free/.test(x))
  )
    catFlags.push('alcoholic_category');
  if (cats.some(x => /^en:(non-alcoholic-beers|alcohol-free-beers|non-alcoholic-wines)$/.test(x)))
    catFlags.push('alcohol_free_drink');
  const meatCat = cats.some(x =>
    /^en:(meats|poultries|meat-based-products|sausages|hams|chickens|beef|lamb|prepared-meats)$/.test(x)
  );
  // 4) Holat
  const list = [...items.values()]
    .map(it => {
      const e = ENTRIES.get(it.id);
      return {
        id: it.id,
        text: it.texts.join(' · '),
        st: it.st,
        e: e.e || null,
        names: e.names,
        origin: e.origin,
        cat: e.cat,
        use: e.use || null,
        why: e.why || null,
        note: it.note,
        plain: !!e.plain,
        refs: (it.refs || []).map(r => ({ src: r.src, point: r.point, verdict: r.verdict, text: r.text }))
      };
    })
    .sort((a, b) => RANK[b.st] - RANK[a.st]);
  const uniqUnknown = [...new Set(unknown)].slice(0, 40);
  let status,
    reason = [];
  const has = s => list.some(x => x.st === s);
  if (catFlags.includes('alcoholic_category')) {
    status = 'haram';
    reason.push('alcoholic_category');
  } else if (has('haram')) {
    status = 'haram';
    reason.push('haram_ingredient');
  } else if (src === 'none') {
    status = meatCat ? 'doubt' : 'unknown';
    reason.push(meatCat ? 'meat_no_cert' : 'no_ingredients');
  } else if (has('doubt') || catFlags.includes('alcohol_free_drink')) {
    status = 'doubt';
    reason.push(catFlags.includes('alcohol_free_drink') ? 'alcohol_free_drink' : 'doubt_ingredient');
  } else if (uniqUnknown.length || has('unknown')) {
    status = 'unknown';
    reason.push('unknown_ingredients');
  } else if (!list.length) {
    status = 'unknown';
    reason.push('no_ingredients');
  } else {
    status = 'halal';
    reason.push('all_known_permissible');
  }
  if (labels.halal.length) reason.push('halal_label');
  const srcIds = [...new Set(list.flatMap(x => x.refs.map(r => r.src)))];
  return {
    status,
    reason,
    ctx,
    source: src,
    items: list,
    unknown: uniqUnknown,
    halal_label: labels.halal,
    counts: {
      haram: list.filter(x => x.st === 'haram').length,
      doubt: list.filter(x => x.st === 'doubt').length,
      halal: list.filter(x => x.st === 'halal').length,
      unknown: uniqUnknown.length
    },
    fatwas: srcIds.map(fatwaOut).filter(Boolean),
    engine: ENGINE,
    checked: D.CHECKED
  };
}
function fatwaOut(id) {
  const f = FAT[id];
  if (!f) return null;
  const i = INST[f.inst];
  return {
    id: f.id,
    inst: f.inst,
    inst_name: i.name,
    inst_url: i.url,
    number: f.number,
    title: f.title,
    summary: f.summary || null,
    url: f.url,
    date: f.date,
    checked: D.CHECKED
  };
}

// =====================================================================================
// BOYKOT — faqat tashkilot hujjatida ko‘rsatilgan kompaniya/brendlar va hujjatlashtirilgan aloqalar
// =====================================================================================
const REC = Object.fromEntries(D.BOYCOTT.map(r => [r.id, r]));
const segHas = (tag, m) =>
  tag === m || tag.startsWith(m + '-') || tag.endsWith('-' + m) || tag.includes('-' + m + '-');
export function boycottCheck(names) {
  const tags = [...new Set((names || []).map(tagOf).filter(t => t && t.length > 1))];
  if (!tags.length) return { status: 'no_data', matches: [], checked: D.CHECKED };
  const found = new Map();
  for (const t of tags) {
    for (const r of D.BOYCOTT) {
      if (r.nomatch || !r.match.length) continue;
      if (r.match.some(m => (r.exact ? t === m : segHas(t, m))))
        found.set(r.id, { record: r.id, via: null, tag: t });
    }
    for (const rel of D.RELATIONS) {
      for (const [bname, ...ms] of rel.brands) {
        if (ms.some(m => t === m || t.startsWith(m + '-')) && !found.has(rel.record))
          found.set(rel.record, {
            record: rel.record,
            via: {
              relation: rel.id,
              brand: bname,
              parent: rel.parent,
              kind: rel.kind,
              url: rel.url,
              note: rel.note,
              checked: rel.checked
            },
            tag: t
          });
      }
    }
  }
  const matches = [...found.values()].map(f => ({ ...recordOut(REC[f.record]), via: f.via }));
  const status = matches.some(m => m.level === 'official')
    ? 'official'
    : matches.length
      ? 'recommendation'
      : 'not_found';
  return { status, matches, checked: D.CHECKED, scanned: tags.slice(0, 8) };
}
function recordOut(r) {
  const o = D.BOYCOTT_ORGS.find(x => x.id === r.org);
  return {
    id: r.id,
    level: r.level,
    grassroots: !!r.grassroots,
    company: r.company,
    brands: r.brands,
    products: r.products,
    reason: r.reason,
    url: r.url,
    org: { id: o.id, name: o.name, url: o.url, doc: o.doc, doc_url: o.doc_url, published: o.published },
    published: o.published,
    checked: o.checked,
    auto: !r.nomatch && r.match.length > 0
  };
}

// =====================================================================================
// Worker kirish nuqtasi
// =====================================================================================
export async function handleHalal(req, env) {
  const url = new URL(req.url),
    p = url.pathname;
  const isApi = p.startsWith('/halal/api/');
  if (!isApi && p !== '/halal/health') return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (!isApi)
    return json({
      service: 'one-halal',
      ok: true,
      tg: !!env.TELEGRAM_BOT_TOKEN,
      engine: ENGINE,
      seed: D.SEED_VERSION
    });
  if (!env.HALAL) return json({ error: 'cfg', message: 'Server sozlanmagan' }, 503);
  const user = await verifyTelegram(req.headers.get('X-Init-Data') || '', env.TELEGRAM_BOT_TOKEN);
  if (!user) return json({ error: 'auth', message: 'Telegram orqali kiring' }, 401);
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const body = await req.text();
  if (body.length > 1.2e6) return json({ error: 'big', message: 'Ma’lumot juda katta' }, 413);
  const stub = env.HALAL.get(env.HALAL.idFromName('catalog'));
  return stub.fetch('https://halal/' + p.slice(11), {
    method: 'POST',
    headers: { 'X-Uid': user.id, 'X-Name': encodeURIComponent(user.name), 'X-Lang': user.lang },
    body
  });
}

// =====================================================================================
// SQLite sxemasi (topshiriqdagi jadvallar)
// =====================================================================================
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS halal_products(id TEXT PRIMARY KEY, barcode TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '', brand_tags TEXT NOT NULL DEFAULT '[]', manufacturer TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
    sold_in TEXT NOT NULL DEFAULT '', ptype TEXT NOT NULL DEFAULT 'food', categories TEXT NOT NULL DEFAULT '[]', labels TEXT NOT NULL DEFAULT '[]',
    ingredients_text TEXT NOT NULL DEFAULT '', ingredients_json TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL, source_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL, updated INTEGER NOT NULL, fetched INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX IF NOT EXISTS hp_code ON halal_products(barcode)',
  'CREATE INDEX IF NOT EXISTS hp_name ON halal_products(name)',
  `CREATE TABLE IF NOT EXISTS product_barcodes(code TEXT PRIMARY KEY, product_id TEXT NOT NULL DEFAULT '', state TEXT NOT NULL,
    checked INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS product_brands(tag TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL DEFAULT '', relation_id TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS product_manufacturers(id TEXT PRIMARY KEY, name TEXT NOT NULL, country TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS product_ingredients(product_id TEXT NOT NULL, pos INTEGER NOT NULL, text TEXT NOT NULL, ingredient_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL, PRIMARY KEY(product_id, pos))`,
  `CREATE TABLE IF NOT EXISTS ingredients(id TEXT PRIMARY KEY, names TEXT NOT NULL, aliases TEXT NOT NULL DEFAULT '[]', e_code TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL, uses TEXT NOT NULL DEFAULT '{}', halal_aspect TEXT NOT NULL DEFAULT '{}',
    refs TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'seed', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS halal_assessments(product_id TEXT PRIMARY KEY, status TEXT NOT NULL, reasons TEXT NOT NULL, counts TEXT NOT NULL,
    engine TEXT NOT NULL, created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS fatwa_institutions(id TEXT PRIMARY KEY, type TEXT NOT NULL, names TEXT NOT NULL, url TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS fatwa_sources(id TEXT PRIMARY KEY, institution_id TEXT NOT NULL, number TEXT NOT NULL, title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '{}', url TEXT NOT NULL, published TEXT NOT NULL DEFAULT '', checked TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active',
    updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS halal_certifications(id TEXT PRIMARY KEY, product_id TEXT NOT NULL, body TEXT NOT NULL, cert_no TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '', valid_until TEXT NOT NULL DEFAULT '', verified INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS hc_prod ON halal_certifications(product_id)',
  `CREATE TABLE IF NOT EXISTS boycott_organizations(id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, doc TEXT NOT NULL DEFAULT '',
    doc_url TEXT NOT NULL DEFAULT '', published TEXT NOT NULL DEFAULT '', checked TEXT NOT NULL, about TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS boycott_records(id TEXT PRIMARY KEY, org_id TEXT NOT NULL, level TEXT NOT NULL, company TEXT NOT NULL,
    brands TEXT NOT NULL DEFAULT '[]', products TEXT NOT NULL DEFAULT '{}', reason TEXT NOT NULL DEFAULT '{}', url TEXT NOT NULL,
    published TEXT NOT NULL DEFAULT '', checked TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS company_relationships(id TEXT PRIMARY KEY, record_id TEXT NOT NULL, parent TEXT NOT NULL, kind TEXT NOT NULL,
    brands TEXT NOT NULL DEFAULT '[]', url TEXT NOT NULL, checked TEXT NOT NULL, note TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS product_alternatives(product_id TEXT NOT NULL, alt_code TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
    brand TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '', halal TEXT NOT NULL DEFAULT '', boycott TEXT NOT NULL DEFAULT '',
    created INTEGER NOT NULL, PRIMARY KEY(product_id, alt_code))`,
  `CREATE TABLE IF NOT EXISTS product_scans(id TEXT PRIMARY KEY, uid TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', product_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', image TEXT NOT NULL DEFAULT '', halal TEXT NOT NULL DEFAULT '',
    boycott TEXT NOT NULL DEFAULT '', method TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS ps_uid ON product_scans(uid, created)',
  `CREATE TABLE IF NOT EXISTS user_reports(id TEXT PRIMARY KEY, uid TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', ingredients TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
    ptype TEXT NOT NULL DEFAULT '', photo BLOB, photo_type TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'unverified', created INTEGER NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS ur_uid ON user_reports(uid, created)',
  `CREATE TABLE IF NOT EXISTS verification_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, action TEXT NOT NULL, ok INTEGER NOT NULL,
    detail TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS data_sources(id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL, type TEXT NOT NULL, freq TEXT NOT NULL DEFAULT '{}',
    last_success INTEGER NOT NULL DEFAULT 0, last_error TEXT NOT NULL DEFAULT '', last_error_at INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active',
    checked TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS halal_profiles(uid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT 'uz',
    scans INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS http_cache(k TEXT PRIMARY KEY, v TEXT NOT NULL, created INTEGER NOT NULL)`
];
const J = o => JSON.stringify(o ?? null);
const P = (s, d) => {
  try {
    return JSON.parse(s);
  } catch {
    return d;
  }
};

const OFF_FIELDS =
  'code,product_name,product_name_en,product_name_ru,product_name_uz,product_name_ar,generic_name,brands,brands_tags,brand_owner,' +
  'countries_tags,origins,manufacturing_places,ingredients_text,ingredients_text_en,ingredients_text_ru,ingredients,labels_tags,' +
  'image_front_small_url,image_front_url,categories_tags,quantity';
const DBS = [
  { id: 'off', host: 'https://world.openfoodfacts.org', ptype: 'food' },
  { id: 'obf', host: 'https://world.openbeautyfacts.org', ptype: 'cosmetic' },
  { id: 'opf', host: 'https://world.openproductsfacts.org', ptype: 'other' }
];
function slimIngr(arr, depth = 0) {
  if (!Array.isArray(arr) || depth > 4) return undefined;
  return arr.slice(0, 120).map(g => {
    const o = { id: String(g.id || '').slice(0, 120), text: String(g.text || '').slice(0, 200) };
    if (g.vegan === 'yes' || g.vegan === 'no' || g.vegan === 'maybe') o.vegan = g.vegan;
    const k = slimIngr(g.ingredients, depth + 1);
    if (k && k.length) o.ingredients = k;
    return o;
  });
}
const brandList = b =>
  (Array.isArray(b) ? b : String(b || '').split(','))
    .map(x =>
      String(x)
        .replace(/^[a-z]{2}:/, '')
        .trim()
    )
    .filter(Boolean);
const safeUrl = u =>
  /^https:\/\/[a-z0-9.-]+\.(openfoodfacts|openbeautyfacts|openproductsfacts)\.org\//.test(String(u || ''))
    ? String(u)
    : '';

export class OneHalal {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.ready = false;
    this.rl = new Map();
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
  log(source, action, ok, detail = '') {
    this.run(
      'INSERT INTO verification_logs(source, action, ok, detail, created) VALUES(?,?,?,?,?)',
      source,
      action,
      ok ? 1 : 0,
      clean(detail, 300),
      Date.now()
    );
  }
  init() {
    if (this.ready) return;
    for (const q of SCHEMA) this.sql.exec(q);
    const v = Number(this.row("SELECT v FROM meta WHERE k='seed'")?.v || 0);
    if (v < D.SEED_VERSION) this.seed();
    this.ready = true;
  }
  // Boshlang‘ich ma’lumotlarni bazaga yozish (audit uchun: manba, kiritilgan/yangilangan sana, holat)
  seed() {
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      for (const i of D.INSTITUTIONS)
        this.run(
          'INSERT OR REPLACE INTO fatwa_institutions VALUES(?,?,?,?,?,?)',
          i.id,
          i.type,
          J(i.name),
          i.url,
          i.country || '',
          now
        );
      for (const f of D.FATWAS)
        this.run(
          'INSERT OR REPLACE INTO fatwa_sources VALUES(?,?,?,?,?,?,?,?,?,?)',
          f.id,
          f.inst,
          f.number,
          J(f.title),
          J(f.summary || {}),
          f.url,
          f.date || '',
          D.CHECKED,
          'active',
          now
        );
      for (const e of ENTRIES.values())
        this.run(
          'INSERT OR REPLACE INTO ingredients VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          e.id,
          J(e.names),
          J(e.m || []),
          [e.e, ...(e.codes || [])].filter(Boolean).join(','),
          e.cat || '',
          e.origin,
          J(e.use || {}),
          J(e.why || {}),
          J((e.refs || []).map(r => ({ src: r.src, point: r.point, verdict: r.verdict }))),
          e.st,
          'seed:' + D.CHECKED,
          now
        );
      for (const o of D.BOYCOTT_ORGS)
        this.run(
          'INSERT OR REPLACE INTO boycott_organizations VALUES(?,?,?,?,?,?,?,?,?)',
          o.id,
          o.name,
          o.url,
          o.doc,
          o.doc_url,
          o.published,
          o.checked,
          J(o.about),
          now
        );
      for (const r of D.BOYCOTT)
        this.run(
          'INSERT OR REPLACE INTO boycott_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
          r.id,
          r.org,
          r.level,
          typeof r.company === 'string' ? r.company : J(r.company),
          J(r.brands),
          J(r.products),
          J(r.reason),
          r.url,
          D.BOYCOTT_ORGS.find(o => o.id === r.org).published,
          D.CHECKED,
          'active',
          now
        );
      for (const c of D.RELATIONS) {
        this.run(
          'INSERT OR REPLACE INTO company_relationships VALUES(?,?,?,?,?,?,?,?,?)',
          c.id,
          c.record,
          c.parent,
          c.kind,
          J(c.brands),
          c.url,
          c.checked,
          J(c.note),
          now
        );
        for (const [name, tag] of c.brands)
          this.run(
            'INSERT OR REPLACE INTO product_brands VALUES(?,?,?,?,?,?)',
            tag,
            name,
            c.parent,
            c.id,
            c.url,
            now
          );
      }
      for (const s of D.DATA_SOURCES)
        this.run(
          `INSERT INTO data_sources(id, name, url, type, freq, checked, updated) VALUES(?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET name=excluded.name, url=excluded.url, type=excluded.type, freq=excluded.freq, checked=excluded.checked, updated=excluded.updated`,
          s.id,
          s.name,
          s.url,
          s.type,
          J(s.freq),
          s.checked || '',
          now
        );
      this.run("INSERT OR REPLACE INTO meta VALUES('seed', ?)", String(D.SEED_VERSION));
      // Dvigatel versiyasi o‘zgarganda eski baholar qayta hisoblanadi (ular kesh xolos)
      this.run('DELETE FROM halal_assessments');
    });
    this.log(
      'seed',
      'load v' + D.SEED_VERSION,
      true,
      `${ENTRIES.size} ingredient, ${D.FATWAS.length} qaror, ${D.BOYCOTT.length} boykot yozuvi`
    );
  }
  // Tezlik cheklovi (xotirada; obyekt qayta yuklansa nolga tushadi — xavfsiz tomonga)
  limit(uid, kind, max, win) {
    const k = uid + ':' + kind,
      now = Date.now();
    let a = this.rl.get(k);
    if (!a || now - a[0] > win) a = [now, 0];
    a[1]++;
    this.rl.set(k, a);
    if (this.rl.size > 20000) this.rl.clear();
    if (a[1] > max) throw new E(429, 'rate', 'Juda ko‘p so‘rov. Birozdan keyin urinib ko‘ring.');
  }

  async fetch(req) {
    const url = new URL(req.url),
      op = url.pathname.slice(1);
    try {
      const uid = req.headers.get('X-Uid');
      if (!uid || !/^[0-9]{1,16}$/.test(uid)) return json({ error: 'auth' }, 401);
      let b = {};
      try {
        b = JSON.parse((await req.text()) || '{}');
      } catch {
        return json({ error: 'bad', message: 'So‘rov noto‘g‘ri' }, 400);
      }
      if (!b || typeof b !== 'object' || Array.isArray(b)) b = {};
      this.init();
      this.uid = uid;
      this.limit(uid, 'all', 90, 60e3);
      let name = '';
      try {
        name = decodeURIComponent(req.headers.get('X-Name') || '');
      } catch {}
      this.touch(uid, name, req.headers.get('X-Lang') || '');
      const r = await this.route(op, b);
      return json(r);
    } catch (e) {
      if (e instanceof E) return json({ error: e.code, message: e.message }, e.status);
      return json({ error: 'server', message: 'Server xatosi' }, 500);
    }
  }
  touch(uid, name, tlang) {
    const now = Date.now();
    const p = this.row('SELECT uid FROM halal_profiles WHERE uid=?', uid);
    if (!p) {
      const l = LANGS.includes(tlang) ? tlang : 'uz';
      this.run(
        'INSERT INTO halal_profiles(uid, name, lang, created, updated) VALUES(?,?,?,?,?)',
        uid,
        clean(name, 40),
        l,
        now,
        now
      );
    }
  }
  async route(op, b) {
    switch (op) {
      case 'me':
        return this.me();
      case 'profile':
        return this.profile(b);
      case 'product':
        this.limit(this.uid, 'product', 30, 60e3);
        return await this.product(b);
      case 'search':
        this.limit(this.uid, 'search', 20, 60e3);
        return await this.search(b);
      case 'analyze':
        this.limit(this.uid, 'analyze', 30, 60e3);
        return this.analyzeText(b);
      case 'history':
        return this.history(b);
      case 'history/del':
        return this.historyDel(b);
      case 'boycott':
        return this.boycottList();
      case 'brand':
        return this.brandCheck(b);
      case 'sources':
        return this.sources();
      case 'ingredients':
        return this.ingredientList(b);
      case 'alternatives':
        this.limit(this.uid, 'alt', 15, 60e3);
        return await this.alternatives(b);
      case 'report':
        return this.report(b);
      case 'news':
        return await this.news();
      case 'export':
        return this.exportMine();
      case 'delete-me':
        return this.deleteMe();
      default:
        throw new E(404, 'nf', 'Topilmadi');
    }
  }

  me() {
    const p = this.row('SELECT name, lang, scans, created FROM halal_profiles WHERE uid=?', this.uid);
    const recent = this.rows(
      'SELECT id, code, name, brand, image, halal, boycott, method, created FROM product_scans WHERE uid=? ORDER BY created DESC LIMIT 12',
      this.uid
    );
    const stats = this.row(
      `SELECT COUNT(*) n, SUM(halal='halal') h, SUM(halal='haram') r, SUM(halal='doubt') d, SUM(boycott IN ('official','recommendation')) b
       FROM product_scans WHERE uid=?`,
      this.uid
    );
    return {
      profile: p,
      recent,
      stats: {
        total: stats.n || 0,
        halal: stats.h || 0,
        haram: stats.r || 0,
        doubt: stats.d || 0,
        boycott: stats.b || 0
      },
      seed: {
        version: D.SEED_VERSION,
        checked: D.CHECKED,
        ingredients: ENTRIES.size,
        fatwas: D.FATWAS.length,
        boycott: D.BOYCOTT.length
      }
    };
  }
  profile(b) {
    const lang = LANGS.includes(b.lang) ? b.lang : null;
    if (!lang) throw bad('Til noto‘g‘ri');
    this.run('UPDATE halal_profiles SET lang=?, updated=? WHERE uid=?', lang, Date.now(), this.uid);
    return { ok: true, lang };
  }

  // ---------- Tashqi bazalar
  async getJson(url, src, timeout = 7000) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeout);
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ac.signal
      });
      if (!r.ok && r.status !== 404) throw new Error('HTTP ' + r.status);
      const ct = r.headers.get('content-type') || '';
      if (!ct.includes('json')) throw new Error('not json');
      const j = await r.json();
      this.run('UPDATE data_sources SET last_success=? WHERE id=?', Date.now(), src);
      return j;
    } catch (e) {
      this.run(
        'UPDATE data_sources SET last_error=?, last_error_at=? WHERE id=?',
        clean(String(e?.message || e), 200),
        Date.now(),
        src
      );
      this.log(src, 'fetch', false, String(e?.message || e));
      return null;
    } finally {
      clearTimeout(t);
    }
  }
  fromOff(j, db, code) {
    const pr = j.product || {};
    const name =
      pr.product_name ||
      pr.product_name_uz ||
      pr.product_name_en ||
      pr.product_name_ru ||
      pr.product_name_ar ||
      pr.generic_name ||
      '';
    const ingr = slimIngr(pr.ingredients);
    const text = pr.ingredients_text || pr.ingredients_text_en || pr.ingredients_text_ru || '';
    const brands = String(pr.brands || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    return {
      id: db.id + ':' + code,
      barcode: code,
      name: clean(name, 200),
      brand: clean(brands.join(', '), 200),
      brand_tags: J(
        [
          ...new Set(
            [...brands, ...(pr.brands_tags || []), pr.brand_owner || '']
              .filter(Boolean)
              .map(s => clean(s, 80))
          )
        ].slice(0, 12)
      ),
      manufacturer: clean(pr.brand_owner || '', 160),
      country: clean([pr.manufacturing_places, pr.origins].filter(Boolean).join('; '), 200),
      sold_in: J((pr.countries_tags || []).slice(0, 20)),
      ptype: db.ptype,
      categories: J((pr.categories_tags || []).slice(0, 30)),
      labels: J((pr.labels_tags || []).slice(0, 40)),
      ingredients_text: clean(text, 5000),
      ingredients_json: ingr && ingr.length ? J(ingr) : '',
      image_url: safeUrl(pr.image_front_small_url || pr.image_front_url),
      source: db.id,
      source_url: `${db.host}/product/${code}`,
      status: 'cached'
    };
  }
  saveProduct(p) {
    const now = Date.now();
    this.run(
      `INSERT INTO halal_products(id, barcode, name, brand, brand_tags, manufacturer, country, sold_in, ptype, categories, labels, ingredients_text,
        ingredients_json, image_url, source, source_url, status, created_by, created, updated, fetched) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(id) DO UPDATE SET name=excluded.name, brand=excluded.brand, brand_tags=excluded.brand_tags, manufacturer=excluded.manufacturer,
        country=excluded.country, sold_in=excluded.sold_in, categories=excluded.categories, labels=excluded.labels, ingredients_text=excluded.ingredients_text,
        ingredients_json=excluded.ingredients_json, image_url=excluded.image_url, updated=excluded.updated, fetched=excluded.fetched`,
      p.id,
      p.barcode,
      p.name,
      p.brand,
      p.brand_tags,
      p.manufacturer,
      p.country,
      p.sold_in,
      p.ptype,
      p.categories,
      p.labels,
      p.ingredients_text,
      p.ingredients_json,
      p.image_url,
      p.source,
      p.source_url,
      p.status,
      p.created_by || '',
      now,
      now,
      now
    );
    if (p.manufacturer)
      this.run(
        'INSERT OR REPLACE INTO product_manufacturers VALUES(?,?,?,?,?)',
        tagOf(p.manufacturer).slice(0, 80) || rid(),
        p.manufacturer,
        '',
        p.source,
        now
      );
  }
  async lookup(code) {
    const now = Date.now();
    const vars = codeVariants(code);
    // 1) Kesh / o‘z bazamiz
    for (const v of vars) {
      const bc = this.row('SELECT * FROM product_barcodes WHERE code=?', v);
      if (bc && bc.state === 'found') {
        const p = this.row('SELECT * FROM halal_products WHERE id=?', bc.product_id);
        if (p && (p.source === 'user' || now - p.fetched < PRODUCT_TTL)) return p;
      }
      if (bc && bc.state === 'miss' && now - bc.checked < MISS_TTL && v === code) {
        const u = this.row(
          "SELECT * FROM halal_products WHERE barcode=? AND source='user' ORDER BY updated DESC LIMIT 1",
          code
        );
        return u || null;
      }
    }
    // 2) Open Food / Beauty / Products Facts (parallel)
    const found = await Promise.all(
      DBS.map(async db => {
        for (const v of vars) {
          const j = await this.getJson(`${db.host}/api/v2/product/${v}.json?fields=${OFF_FIELDS}`, db.id);
          if (j && j.status === 1 && j.product) return this.fromOff(j, db, v);
          if (!j) return { error: true };
        }
        return null;
      })
    );
    const hit = found.find(x => x && !x.error);
    if (hit) {
      this.saveProduct(hit);
      for (const v of vars)
        this.run('INSERT OR REPLACE INTO product_barcodes VALUES(?,?,?,?)', v, hit.id, 'found', now);
      return this.row('SELECT * FROM halal_products WHERE id=?', hit.id);
    }
    // Hech bir bazada topilmadi (xato bo‘lmasa keshlaymiz)
    if (!found.some(x => x && x.error))
      this.run('INSERT OR REPLACE INTO product_barcodes VALUES(?,?,?,?)', code, '', 'miss', now);
    // Eski kesh (muddati o‘tgan bo‘lsa ham) — tarmoq xatosida
    const old = this.row(
      'SELECT * FROM halal_products WHERE barcode IN (' +
        vars.map(() => '?').join(',') +
        ') ORDER BY updated DESC LIMIT 1',
      ...vars
    );
    if (old) return old;
    if (found.some(x => x && x.error) && found.every(x => !x || x.error))
      throw new E(503, 'upstream', 'Mahsulot bazalari javob bermadi. Qayta urinib ko‘ring.');
    return null;
  }
  // Mahsulot sahifasi uchun to‘liq natija
  build(p) {
    const ingredients = p.ingredients_json ? P(p.ingredients_json, null) : null;
    const halal = analyze({
      ingredients,
      ingredients_text: p.ingredients_text,
      labels: P(p.labels, []),
      categories: P(p.categories, []),
      ptype: p.ptype
    });
    const names = P(p.brand_tags, []);
    const boycott = boycottCheck(names.length ? names : p.brand ? [p.brand] : []);
    const certs = this.rows(
      'SELECT body, cert_no, url, valid_until, verified, source, created FROM halal_certifications WHERE product_id=? AND verified=1',
      p.id
    );
    const now = Date.now();
    this.run(
      'INSERT OR REPLACE INTO halal_assessments VALUES(?,?,?,?,?,?)',
      p.id,
      halal.status,
      J(halal.reason),
      J(halal.counts),
      ENGINE,
      now
    );
    if (!this.row('SELECT 1 FROM product_ingredients WHERE product_id=? LIMIT 1', p.id))
      halal.items
        .slice(0, 80)
        .forEach((it, i) =>
          this.run(
            'INSERT OR REPLACE INTO product_ingredients VALUES(?,?,?,?,?)',
            p.id,
            i,
            clean(it.text, 200),
            it.id,
            it.st
          )
        );
    const src = DBS.find(d => d.id === p.source);
    return {
      found: true,
      product: {
        id: p.id,
        code: p.barcode,
        name: p.name,
        brand: p.brand,
        manufacturer: p.manufacturer,
        country: p.country,
        sold_in: P(p.sold_in, []),
        ptype: p.ptype,
        categories: P(p.categories, []).slice(0, 8),
        labels: P(p.labels, []),
        ingredients_text: p.ingredients_text,
        image: p.image_url,
        source: p.source,
        source_name: src ? D.DATA_SOURCES.find(s => s.id === src.id).name : 'ONE HALAL',
        source_url: p.source_url,
        status: p.status,
        updated: p.updated
      },
      halal,
      certificate: {
        verified: certs,
        label: halal.halal_label,
        note: certs.length ? 'verified' : halal.halal_label.length ? 'label_only' : 'none'
      },
      boycott
    };
  }
  scan(code, p, res, method) {
    const now = Date.now();
    // Oxirgi 30 soniyada xuddi shu mahsulot qayta skanerlangan bo‘lsa, takrorlamaymiz
    const last = this.row(
      'SELECT id, code, created FROM product_scans WHERE uid=? ORDER BY created DESC LIMIT 1',
      this.uid
    );
    if (last && last.code === code && code && now - last.created < 30e3) return last.id;
    const id = rid();
    this.run(
      'INSERT INTO product_scans VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id,
      this.uid,
      code || '',
      p?.id || '',
      clean(p?.name || '', 160),
      clean(p?.brand || '', 120),
      p?.image_url || '',
      res?.halal?.status || '',
      res?.boycott?.status || '',
      method,
      now
    );
    this.run('UPDATE halal_profiles SET scans=scans+1 WHERE uid=?', this.uid);
    // Har foydalanuvchiga 300 ta yozuv
    this.run(
      'DELETE FROM product_scans WHERE uid=? AND id NOT IN (SELECT id FROM product_scans WHERE uid=? ORDER BY created DESC LIMIT 300)',
      this.uid,
      this.uid
    );
    return id;
  }
  async product(b) {
    const code = normCode(b.code);
    if (!code) throw bad('Shtrix-kod noto‘g‘ri');
    const method = ['barcode', 'manual', 'search', 'history'].includes(b.method) ? b.method : 'barcode';
    const p = await this.lookup(code);
    if (!p) {
      if (b.save !== false) this.scan(code, null, null, method);
      return { found: false, code, gtin_valid: gtinOk(code) };
    }
    const res = this.build(p);
    if (b.save !== false && method !== 'history') res.scan_id = this.scan(code, p, res, method);
    return res;
  }

  // ---------- Qidiruv (nom bo‘yicha)
  async search(b) {
    const q = clean(b.q, 80);
    if (q.length < 2) throw bad('Kamida 2 ta belgi kiriting');
    const code = normCode(q);
    if (code) return { items: [], code };
    const k = 's:' + norm(q);
    const now = Date.now();
    let items = null;
    const c = this.row('SELECT v, created FROM http_cache WHERE k=?', k);
    if (c && now - c.created < SEARCH_TTL)
      items = (P(c.v, null) || null)?.map(x => ({ ...x, brand: brandList(x.brand).join(', ') }));
    if (!items) {
      const j = await this.getJson(
        'https://search.openfoodfacts.org/search?q=' +
          encodeURIComponent(q) +
          '&page_size=20&fields=code,product_name,brands,image_front_small_url',
        'offsearch',
        8000
      );
      if (j && Array.isArray(j.hits)) {
        items = j.hits
          .filter(h => normCode(h.code))
          .map(h => ({
            code: h.code,
            name: clean(h.product_name || '', 160),
            brand: clean(brandList(h.brands).join(', '), 120),
            image: safeUrl(h.image_front_small_url),
            source: 'off'
          }));
        this.run('INSERT OR REPLACE INTO http_cache VALUES(?,?,?)', k, J(items), now);
      }
    }
    const like = '%' + q.replace(/[%_]/g, '') + '%';
    const own = this.rows(
      "SELECT barcode code, name, brand, image_url image, source FROM halal_products WHERE source='user' AND (name LIKE ? OR brand LIKE ?) ORDER BY updated DESC LIMIT 10",
      like,
      like
    );
    const seen = new Set();
    const all = [...own, ...(items || [])].filter(x => x.code && !seen.has(x.code) && seen.add(x.code));
    return { items: all.slice(0, 25), upstream: items !== null };
  }

  // ---------- Tarkib matni bo‘yicha tahlil (OCR yoki qo‘lda kiritilgan)
  analyzeText(b) {
    const text = clean(b.text, 5000);
    if (text.length < 2) throw bad('Tarkib matnini kiriting');
    const ptype = ['food', 'cosmetic', 'medicine', 'hygiene', 'household', 'clothing', 'other'].includes(
      b.ptype
    )
      ? b.ptype
      : 'food';
    const halal = analyze({ ingredients_text: text, labels: [], categories: [], ptype });
    const brand = clean(b.brand, 120);
    const boycott = boycottCheck(brand ? brand.split(',') : []);
    const res = {
      found: true,
      manual: true,
      product: { name: clean(b.name, 160), brand, ingredients_text: text, ptype, source: 'manual' },
      halal,
      boycott,
      certificate: { verified: [], label: [], note: 'none' }
    };
    if (b.save)
      res.scan_id = this.scan(
        normCode(b.code) || '',
        { name: res.product.name || '', brand },
        res,
        b.ocr ? 'ocr' : 'text'
      );
    return res;
  }
  brandCheck(b) {
    const brand = clean(b.brand, 120);
    if (brand.length < 2) throw bad('Brend nomini kiriting');
    return { brand, boycott: boycottCheck(brand.split(',')) };
  }

  history(b) {
    const before = Number(b.before) || Date.now() + 1;
    const items = this.rows(
      'SELECT id, code, name, brand, image, halal, boycott, method, created FROM product_scans WHERE uid=? AND created<? ORDER BY created DESC LIMIT 50',
      this.uid,
      before
    );
    return { items, more: items.length === 50 };
  }
  historyDel(b) {
    if (b.all === true) this.run('DELETE FROM product_scans WHERE uid=?', this.uid);
    else this.run('DELETE FROM product_scans WHERE uid=? AND id=?', this.uid, String(b.id || ''));
    return { ok: true };
  }

  boycottList() {
    return {
      orgs: D.BOYCOTT_ORGS,
      records: D.BOYCOTT.map(recordOut),
      relations: D.RELATIONS.map(r => ({
        id: r.id,
        record: r.record,
        parent: r.parent,
        kind: r.kind,
        brands: r.brands.map(x => x[0]),
        url: r.url,
        checked: r.checked,
        note: r.note
      })),
      levels: ['official', 'recommendation', 'not_found', 'no_data'],
      checked: D.CHECKED
    };
  }
  sources() {
    return {
      institutions: D.INSTITUTIONS,
      fatwas: D.FATWAS.map(f => fatwaOut(f.id)),
      data: this.rows(
        'SELECT id, name, url, type, freq, last_success, last_error, last_error_at, status, checked FROM data_sources'
      ).map(s => ({ ...s, freq: P(s.freq, {}) })),
      boycott_orgs: D.BOYCOTT_ORGS.map(o => ({
        id: o.id,
        name: o.name,
        url: o.url,
        doc: o.doc,
        doc_url: o.doc_url,
        published: o.published,
        checked: o.checked
      })),
      checked: D.CHECKED,
      seed: D.SEED_VERSION
    };
  }
  ingredientList(b) {
    const q = norm(clean(b.q, 60));
    const out = [];
    for (const e of ENTRIES.values()) {
      if (e.plain && !q) continue;
      if (q) {
        const hay = norm(
          [...Object.values(e.names), e.e || '', ...(e.codes || []), ...(e.m || [])].join(' | ')
        );
        if (!hay.includes(q)) continue;
      }
      out.push({
        id: e.id,
        names: e.names,
        e: e.e || null,
        codes: e.codes || [],
        st: e.st,
        origin: e.origin,
        cat: e.cat,
        use: e.use || null,
        why: e.why || null,
        plain: !!e.plain,
        refs: (e.refs || []).map(r => ({ src: r.src, point: r.point, verdict: r.verdict, text: r.text }))
      });
      if (out.length >= 80) break;
    }
    if (q) {
      // aniq mos keladigan (kod yoki nom) birinchi
      const rank = x => {
        const ks = [x.e, ...x.codes, ...Object.values(x.names)].filter(Boolean).map(norm);
        return ks.includes(q) ? 0 : ks.some(k => k.startsWith(q)) ? 1 : 2;
      };
      out.sort((a, b) => rank(a) - rank(b));
    }
    const srcIds = [...new Set(out.flatMap(x => x.refs.map(r => r.src)))];
    return { items: out, fatwas: srcIds.map(fatwaOut).filter(Boolean), total: ENTRIES.size };
  }

  // ---------- Muqobillar (Open Food Facts: o‘sha kategoriya + "halal" belgisi). Har biri alohida tekshiriladi.
  async alternatives(b) {
    const code = normCode(b.code);
    if (!code) throw bad('Shtrix-kod noto‘g‘ri');
    const p = this.row('SELECT * FROM halal_products WHERE barcode=? ORDER BY updated DESC LIMIT 1', code);
    if (!p) return { items: [], reason: 'no_product' };
    const cats = P(p.categories, []).filter(c => /^en:[a-z0-9-]+$/.test(c));
    if (!cats.length || p.source !== 'off') return { items: [], reason: 'no_category' };
    const now = Date.now();
    const cached = this.rows(
      'SELECT * FROM product_alternatives WHERE product_id=? AND created>?',
      p.id,
      now - SEARCH_TTL
    );
    if (cached.length) return { items: cached.map(altOut), category: cats[cats.length - 1], cached: true };
    let hits = [];
    let used = '';
    for (const cat of cats.slice(-3).reverse()) {
      const q = `categories:"${cat}" AND labels:"en:halal"`;
      const j = await this.getJson(
        'https://search.openfoodfacts.org/search?q=' +
          encodeURIComponent(q) +
          '&page_size=24&fields=code,product_name,brands,image_front_small_url,ingredients,ingredients_text,labels,categories',
        'offsearch',
        9000
      );
      if (!j) break;
      hits = (j.hits || []).filter(h => normCode(h.code) && h.code !== code && h.product_name);
      used = cat;
      if (hits.length >= 3) break;
    }
    const out = [];
    for (const h of hits) {
      const brands = brandList(h.brands);
      const halal = analyze({
        ingredients: slimIngr(h.ingredients),
        ingredients_text: h.ingredients_text,
        labels: h.labels || [],
        categories: h.categories || [],
        ptype: 'food'
      });
      const boy = boycottCheck(brands);
      if (halal.status === 'haram' || boy.status === 'official' || boy.status === 'recommendation') continue;
      out.push({
        alt_code: h.code,
        name: clean(h.product_name, 160),
        brand: clean(brands.join(', '), 120),
        image: safeUrl(h.image_front_small_url),
        halal: halal.status,
        boycott: boy.status
      });
      if (out.length >= 8) break;
    }
    this.run('DELETE FROM product_alternatives WHERE product_id=?', p.id);
    for (const a of out)
      this.run(
        'INSERT OR REPLACE INTO product_alternatives VALUES(?,?,?,?,?,?,?,?)',
        p.id,
        a.alt_code,
        a.name,
        a.brand,
        a.image,
        a.halal,
        a.boycott,
        now
      );
    return { items: out.map(altOut), category: used, label_note: 'off_label_unverified' };
  }

  // ---------- Foydalanuvchi ma’lumoti (har doim "tekshirilmagan")
  report(b) {
    const kind = ['missing_product', 'wrong_data', 'certificate', 'other'].includes(b.kind) ? b.kind : null;
    if (!kind) throw bad('Turi noto‘g‘ri');
    const day = this.row(
      'SELECT COUNT(*) n FROM user_reports WHERE uid=? AND created>?',
      this.uid,
      Date.now() - 86400e3
    ).n;
    if (day >= 20) throw new E(429, 'rate', 'Bugungi limit tugadi (20 ta).');
    const code = b.code ? normCode(b.code) : '';
    if (b.code && !code) throw bad('Shtrix-kod noto‘g‘ri');
    const name = clean(b.name, 160),
      brand = clean(b.brand, 120),
      ingr = clean(b.ingredients, 5000),
      note = clean(b.note, 1000);
    const ptype = ['food', 'cosmetic', 'medicine', 'hygiene', 'household', 'clothing', 'other'].includes(
      b.ptype
    )
      ? b.ptype
      : 'other';
    if (!name && !ingr && !note && !b.photo) throw bad('Ma’lumot kiriting');
    let photo = null,
      ptypeImg = '';
    if (b.photo) {
      const m = /^data:(image\/(jpeg|webp|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.photo));
      if (!m) throw bad('Rasm formati noto‘g‘ri');
      const bin = Uint8Array.from(atob(m[3]), c => c.charCodeAt(0));
      if (bin.length > PHOTO_MAX) throw bad('Rasm juda katta');
      const jpg = bin[0] === 0xff && bin[1] === 0xd8 && bin[2] === 0xff;
      const png = bin[0] === 0x89 && bin[1] === 0x50 && bin[2] === 0x4e && bin[3] === 0x47;
      const webp = bin[8] === 0x57 && bin[9] === 0x45 && bin[10] === 0x42 && bin[11] === 0x50;
      if (!(jpg || png || webp)) throw bad('Rasm fayli buzilgan');
      photo = bin;
      ptypeImg = jpg ? 'image/jpeg' : png ? 'image/png' : 'image/webp';
    }
    const id = rid();
    const now = Date.now();
    this.run(
      'INSERT INTO user_reports VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      this.uid,
      kind,
      code || '',
      name,
      brand,
      ingr,
      note,
      ptype,
      photo,
      ptypeImg,
      'unverified',
      now
    );
    let result = null;
    // Topilmagan mahsulot: foydalanuvchi ma’lumoti bilan "tekshirilmagan" mahsulot yaratiladi
    if (kind === 'missing_product' && code && (name || ingr)) {
      const pid = 'user:' + code + ':' + this.uid;
      this.saveProduct({
        id: pid,
        barcode: code,
        name,
        brand,
        brand_tags: J(
          brand
            ? brand
                .split(',')
                .map(s => s.trim())
                .filter(Boolean)
            : []
        ),
        manufacturer: '',
        country: '',
        sold_in: '[]',
        ptype,
        categories: '[]',
        labels: '[]',
        ingredients_text: ingr,
        ingredients_json: '',
        image_url: '',
        source: 'user',
        source_url: '',
        status: 'unverified',
        created_by: this.uid
      });
      this.run('DELETE FROM product_barcodes WHERE code=? AND state=?', code, 'miss');
      const p = this.row('SELECT * FROM halal_products WHERE id=?', pid);
      result = this.build(p);
      result.scan_id = this.scan(code, p, result, 'manual');
    }
    this.log('user', 'report:' + kind, true, id);
    return { ok: true, id, status: 'unverified', result };
  }

  // ---------- Rasmiy yangiliklar: IIFA rasmiy RSS lentasi
  async news() {
    const now = Date.now();
    const c = this.row("SELECT v, created FROM http_cache WHERE k='news'");
    if (c && now - c.created < NEWS_TTL) return P(c.v, { items: [] });
    let items = [];
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 8000);
      const r = await fetch('https://iifa-aifi.org/en/feed', {
        headers: { 'User-Agent': UA },
        signal: ac.signal
      });
      clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const x = (await r.text()).slice(0, 600000);
      const dec = s =>
        String(s || '')
          .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
          .replace(/<[^>]+>/g, '')
          .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
          .replace(/&amp;/g, '&')
          .replace(/&quot;/g, '"')
          .replace(/&#039;|&apos;/g, "'")
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/\s+/g, ' ')
          .trim();
      for (const m of x.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
        const it = m[1];
        const g = tag => (it.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1];
        const link = dec(g('link'));
        if (!/^https:\/\/iifa-aifi\.org\//.test(link)) continue;
        const d = new Date(dec(g('pubDate')));
        items.push({
          title: clean(dec(g('title')), 200),
          url: link,
          date: isNaN(d) ? '' : d.toISOString().slice(0, 10),
          source: 'IIFA',
          source_url: 'https://iifa-aifi.org/en/'
        });
        if (items.length >= 8) break;
      }
      this.log('iifa', 'news', true, items.length + ' ta');
    } catch (e) {
      this.log('iifa', 'news', false, String(e?.message || e));
      if (c) return P(c.v, { items: [] });
    }
    const out = { items, fetched: now };
    if (items.length) this.run("INSERT OR REPLACE INTO http_cache VALUES('news', ?, ?)", J(out), now);
    return out;
  }

  exportMine() {
    return {
      exported: Date.now(),
      profile: this.row('SELECT * FROM halal_profiles WHERE uid=?', this.uid),
      scans: this.rows(
        'SELECT code, name, brand, halal, boycott, method, created FROM product_scans WHERE uid=? ORDER BY created DESC',
        this.uid
      ),
      reports: this.rows(
        'SELECT id, kind, code, name, brand, ingredients, note, status, created FROM user_reports WHERE uid=? ORDER BY created DESC',
        this.uid
      )
    };
  }
  deleteMe() {
    this.ctx.storage.transactionSync(() => {
      this.run('DELETE FROM product_scans WHERE uid=?', this.uid);
      this.run('DELETE FROM user_reports WHERE uid=?', this.uid);
      this.run("DELETE FROM halal_products WHERE source='user' AND created_by=?", this.uid);
      this.run('DELETE FROM halal_profiles WHERE uid=?', this.uid);
    });
    return { ok: true };
  }
}
function altOut(a) {
  return {
    code: a.alt_code,
    name: a.name,
    brand: a.brand,
    image: a.image,
    halal: a.halal,
    boycott: a.boycott
  };
}

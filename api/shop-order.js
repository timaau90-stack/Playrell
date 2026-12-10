// PlayRell do'koni: buyurtma -> qo'lda to'lov -> yopiq kanalda admin tekshiruvi.
// Vercel o'zgaruvchilari (hammasi Vercel paneliga yashirin kiritiladi):
//   TELEGRAM_BOT_TOKEN  - @PlayRellapp tokeni (majburiy)
//   SHOP_CARD           - to'lov qabul qilinadigan Uzcard/Humo karta raqami (majburiy)
//   SHOP_CARD_NAME      - karta egasining ismi (ixtiyoriy)
//   SHOP_CHANNEL_ID     - yopiq kanal (standart: -1005736912133)
// Baza ishlatilmaydi: buyurtma imzolangan token ichida, holat kanaldagi xabarda turadi.
const crypto = require('crypto');

const PREMIUM = { 3: 175000, 6: 235000, 12: 415000 };
const STAR_PRICE = 254;
const GIFTS = { 'Yurak': ['💝', 5383], 'Ayiqcha': ['🧸', 5383], 'Sovg‘a qutisi': ['🎁', 7638], 'Atirgul': ['🌹', 7638], 'Tort': ['🎂', 13275], 'Guldasta': ['💐', 13275], 'Raketa': ['🚀', 13275], 'Shampan': ['🍾', 13275], 'Kubok': ['🏆', 24550], 'Uzuk': ['💍', 24550], 'Olmos': ['💎', 24550] };
const SUPPORT = '@by_timur';
const ORDER_TTL = 2 * 3600;          // to'lovga 2 soat
const ADMIN_TTL = 14 * 86400;        // admin tugmalari 14 kun amal qiladi

const b64u = b => Buffer.from(b).toString('base64url');
const fromB64u = s => Buffer.from(s, 'base64url').toString('utf8');
const key = token => crypto.createHash('sha256').update('playrell-shop:' + token).digest();
const sign = (token, data) => crypto.createHmac('sha256', key(token)).update(data).digest('base64url');
function seal(token, obj) { const p = b64u(JSON.stringify(obj)); return p + '.' + sign(token, p); }
function unseal(token, s) {
  if (typeof s !== 'string' || s.length > 2000) return null;
  const [p, sig] = s.split('.');
  if (!p || !sig) return null;
  const exp = Buffer.from(sign(token, p)), got = Buffer.from(sig);
  if (exp.length !== got.length || !crypto.timingSafeEqual(exp, got)) return null;
  try { return JSON.parse(fromB64u(p)); } catch { return null; }
}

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

// Narx faqat serverda hisoblanadi - mijoz yuborgan narxga ishonilmaydi.
function price(product, option) {
  if (product === 'premium') {
    const m = Number(String(option).replace(/\D/g, ''));
    if (!PREMIUM[m]) return null;
    return { title: `Telegram Premium · ${m} oy`, amount: PREMIUM[m] };
  }
  if (product === 'stars') {
    const n = Number(String(option).replace(/\D/g, ''));
    if (!Number.isSafeInteger(n) || n < 50 || n > 100000) return null;
    return { title: `Telegram Stars · ${n.toLocaleString('ru-RU')} ta`, amount: n * STAR_PRICE };
  }
  if (product === 'gift') {
    const g = GIFTS[String(option)];
    if (!g) return null;
    return { title: `Telegram Gift · ${g[0]} ${option}`, amount: g[1] };
  }
  return null;
}

const fmt = n => Number(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' so‘m';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cleanUser = s => { const m = /^@?([A-Za-z][A-Za-z0-9_]{3,31})$/.exec(String(s || '').trim()); return m ? m[1] : null; };

async function tg(token, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
  });
  return r.json().catch(() => ({ ok: false, description: 'bad json' }));
}

function orderText(o, status) {
  const who = o.un ? '@' + esc(o.un) : esc(o.fn || 'mijoz');
  return [
    `🛒 <b>Buyurtma #${esc(o.id)}</b>`,
    `📦 ${esc(o.t)}`,
    `💰 <b>${fmt(o.a)}</b>`,
    `🎯 Kimga: @${esc(o.r)}`,
    `👤 Mijoz: ${who} · <code>${o.u}</code>`,
    `🕒 ${new Date(o.ts * 1000).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent' })}`,
    '',
    status
  ].join('\n');
}

function baseUrl(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return 'https://' + host;
}
function adminLink(req, token, msgId, o, act) {
  const t = seal(token, { o, m: msgId, act, exp: Math.floor(Date.now() / 1000) + ADMIN_TTL });
  return `${baseUrl(req)}/api/shop-order?k=${encodeURIComponent(t)}`;
}

const STATUS = {
  review: '⏳ <b>To‘lov tekshirilmoqda</b>',
  ok: '✅ <b>To‘lov tasdiqlandi — buyurtma bajarilmoqda</b>',
  done: '🎉 <b>Buyurtma bajarildi</b>',
  no: '❌ <b>To‘lov topilmadi — rad etildi</b>'
};
const CUSTOMER = {
  review: o => `⏳ Buyurtma #${o.id} qabul qilindi.\n${o.t} — ${fmt(o.a)}\n\nTo‘lov tekshirilmoqda. Natijani shu yerga yozamiz.`,
  ok: o => `✅ Buyurtma #${o.id}: to‘lov tasdiqlandi.\nBuyurtma bajarilmoqda — @${o.r} ga tez orada yetkaziladi.`,
  done: o => `🎉 Buyurtma #${o.id} bajarildi!\n${o.t} @${o.r} ga yuborildi. Xaridingiz uchun rahmat!`,
  no: o => `❌ Buyurtma #${o.id}: to‘lov topilmadi.\nAgar pul o‘tkazgan bo‘lsangiz, chek bilan ${SUPPORT} ga yozing.`
};

function page(res, code, title, body) {
  res.status(code).setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b0e0a;color:#fff6e8;font-family:system-ui,sans-serif;padding:16px}.c{max-width:420px;width:100%;background:#2a160e;border:1px solid #79513b;border-radius:20px;padding:22px}h1{font-size:20px;margin:0 0 10px}pre{white-space:pre-wrap;color:#d5b9a2;font:14px/1.5 system-ui}button{width:100%;padding:14px;border:0;border-radius:14px;background:linear-gradient(90deg,#f0b26e,#d27f41);color:#2a1408;font-weight:800;font-size:16px;margin-top:12px}</style></head><body><div class="c">${body}</div></body></html>`);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const card = (process.env.SHOP_CARD || '').replace(/\D/g, '');
  const channel = process.env.SHOP_CHANNEL_ID || '-1005736912133';
  if (!token) return res.status(503).json({ error: 'Do‘kon hali sozlanmagan.' });

  // ---- Admin: kanaldagi tugmadan ochiladigan sahifa (GET = tasdiqlash oynasi, POST = bajarish)
  if (req.method === 'GET' || (req.method === 'POST' && req.query && req.query.k)) {
    const k = req.query && req.query.k;
    const d = unseal(token, k);
    if (!d || !d.o || !STATUS[d.act] || d.exp < Date.now() / 1000) return page(res, 403, 'Xato', '<h1>Havola eskirgan yoki noto‘g‘ri</h1>');
    const o = d.o;
    const label = { ok: '✅ To‘lovni tasdiqlash', done: '📦 Bajarildi deb belgilash', no: '❌ Rad etish' }[d.act];
    if (req.method === 'GET') {
      return page(res, 200, 'Buyurtma #' + o.id, `<h1>Buyurtma #${esc(o.id)}</h1><pre>${esc(o.t)}\n${fmt(o.a)}\nKimga: @${esc(o.r)}\nMijoz ID: ${o.u}</pre><form method="post" action="?k=${encodeURIComponent(k)}"><button>${label}</button></form>`);
    }
    const buttons = d.act === 'ok'
      ? [[{ text: '📦 Bajarildi', url: adminLink(req, token, d.m, o, 'done') }]]
      : [];
    const ed = await tg(token, 'editMessageText', { chat_id: channel, message_id: d.m, text: orderText(o, STATUS[d.act]), parse_mode: 'HTML', reply_markup: { inline_keyboard: buttons } });
    if (!ed.ok && !/not modified/i.test(ed.description || '')) {
      console.warn('edit failed', ed.description);
      return page(res, 409, 'Xato', '<h1>Kanal xabarini yangilab bo‘lmadi</h1><pre>Botning kanalda xabar tahrirlash huquqini tekshiring.</pre>');
    }
    if (/not modified/i.test(ed.description || '')) return page(res, 200, 'Allaqachon', '<h1>Bu holat allaqachon belgilangan</h1>');
    await tg(token, 'sendMessage', { chat_id: o.u, text: CUSTOMER[d.act](o) });
    return page(res, 200, 'Tayyor', `<h1>Tayyor ✅</h1><pre>Buyurtma #${esc(o.id)} — ${STATUS[d.act].replace(/<[^>]+>/g, '')}\nMijozga xabar yuborildi.</pre>`);
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'So‘rov noto‘g‘ri' });
  const user = verifyInitData(body.initData, token);
  if (!user) return res.status(401).json({ error: 'Telegram orqali kiring: @PlayRellapp → PlayRell.' });

  // ---- 1) Buyurtma yaratish: narx va karta qaytariladi, kanalga hali hech narsa yuborilmaydi
  if (body.action === 'create') {
    if (card.length < 16) return res.status(503).json({ error: 'To‘lov hali sozlanmagan.' });
    const p = price(body.product, body.option);
    if (!p) return res.status(400).json({ error: 'Mahsulot noto‘g‘ri tanlangan' });
    const r = cleanUser(body.recipient) || cleanUser(user.username);
    if (!r) return res.status(400).json({ error: 'Qabul qiluvchi username’ini to‘g‘ri yozing (masalan @username)' });
    const o = {
      id: crypto.randomBytes(3).toString('hex').toUpperCase(), t: p.title, a: p.amount, r,
      u: user.id, un: user.username ? String(user.username).slice(0, 32) : '', fn: String(user.first_name || '').slice(0, 40),
      ts: Math.floor(Date.now() / 1000)
    };
    return res.status(200).json({
      ok: true, order: { id: o.id, title: o.t, amount: o.a, recipient: o.r },
      card: card.replace(/(\d{4})(?=\d)/g, '$1 '), cardName: (process.env.SHOP_CARD_NAME || '').slice(0, 60),
      ticket: seal(token, { o, exp: o.ts + ORDER_TTL })
    });
  }

  // ---- 2) "To'ladim": yopiq kanalga e'lon + mijozga xabar
  if (body.action === 'paid') {
    const d = unseal(token, body.ticket);
    if (!d || !d.o || d.o.u !== user.id) return res.status(400).json({ error: 'Buyurtma topilmadi. Qaytadan boshlang.' });
    if (d.exp < Date.now() / 1000) return res.status(400).json({ error: 'Buyurtma muddati tugagan. Qaytadan boshlang.' });
    const o = d.o;
    const sent = await tg(token, 'sendMessage', { chat_id: channel, text: orderText(o, STATUS.review), parse_mode: 'HTML' });
    if (!sent.ok) {
      console.error('channel post failed', sent.description);
      return res.status(502).json({ error: `Buyurtmani yuborib bo‘lmadi. ${SUPPORT} ga yozing.` });
    }
    const m = sent.result.message_id;
    await tg(token, 'editMessageReplyMarkup', { chat_id: channel, message_id: m, reply_markup: { inline_keyboard: [[
      { text: '✅ Tasdiqlash', url: adminLink(req, token, m, o, 'ok') },
      { text: '❌ Rad etish', url: adminLink(req, token, m, o, 'no') }
    ]] } });
    const dm = await tg(token, 'sendMessage', { chat_id: o.u, text: CUSTOMER.review(o) });
    return res.status(200).json({ ok: true, id: o.id, botNotified: !!dm.ok });
  }

  return res.status(400).json({ error: 'Noma’lum amal' });
};

module.exports.price = price;
module.exports.seal = seal;
module.exports.unseal = unseal;
module.exports.verifyInitData = verifyInitData;

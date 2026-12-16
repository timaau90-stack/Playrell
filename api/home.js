// ONE HOME va ONE CV Premium: buyurtma -> kartaga qo'lda to'lov -> yopiq kanalda admin tasdig'i -> bot faollashtirish tugmasini yuboradi.
// Baza ishlatilmaydi: buyurtma va premium imzolangan token ichida. Fayllar (PNG/PDF/JSON) bot orqali foydalanuvchi chatiga yuboriladi.
// Vercel o'zgaruvchilari (do'kon bilan umumiy):
//   TELEGRAM_BOT_TOKEN  - bot tokeni (majburiy)
//   SHOP_CARD           - to'lov kartasi (majburiy)
//   SHOP_CARD_NAME      - karta egasi (ixtiyoriy)
//   SHOP_CHANNEL_ID     - admin kanali (standart: -1005736912133)
//   HOME_PRICES         - narxlarni o'zgartirish (ixtiyoriy), masalan "m:29000,y:199000,x:9900". Bo'lmasa standart narxlar.
//   CV_PRICES           - ONE CV narxlari (ixtiyoriy), masalan "cm:9900,cy:59000".
// ONE CV: so'rovda prod:'cv' bo'lsa CV tariflari ishlatiladi, kod {k:'cv'} bilan imzolanadi va /cv/ sahifasini ochadi.
// Kod ONE serverida (Cloudflare, /cv/api/activate) shu kalit bilan tekshiriladi.
const crypto = require('crypto');

// Tariflar: m — oylik (30 kun), y — yillik (365 kun), x — bir martalik eksport (bitta loyiha, 30 kun ichida qayta yuklash mumkin)
const PLANS = [
  { id: 'm', title: 'ONE HOME Premium — oylik', sub: 'Asosiy tarif · 30 kunlik foydalanish', a: 29000, days: 30, tag: 'Asosiy' },
  { id: 'y', title: 'ONE HOME Premium — yillik', sub: '365 kunlik foydalanish', a: 199000, days: 365, tag: 'Tejamkor' },
  { id: 'x', title: 'Bir martalik eksport', sub: 'Bitta loyihani yuklab olish uchun', a: 9900, days: 30, one: true }
];
const CV_PLANS = [
  { id: 'cm', title: 'ONE CV Premium — oylik', sub: 'Barcha shablonlar · 30 kun', a: 9900, days: 30, tag: 'Asosiy' },
  { id: 'cy', title: 'ONE CV Premium — yillik', sub: 'Barcha shablonlar · 365 kun', a: 59000, days: 365, tag: 'Tejamkor' }
];
const PROD = { home: { name: 'ONE HOME', icon: '🏠', page: '/home/#/premium/', where: 'ONE HOME → Premium' }, cv: { name: 'ONE CV', icon: '📄', page: '/cv/#/premium/', where: 'ONE CV → Premium' } };
const prodOf = x => (x === 'cv' ? 'cv' : 'home');
const SUPPORT = '@by_timur';
const ORDER_TTL = 2 * 3600, ADMIN_TTL = 14 * 86400;
const SITE = 'https://playrell.vercel.app';

const b64u = b => Buffer.from(b).toString('base64url');
const key = token => crypto.createHash('sha256').update('one-home:' + token).digest();
const sign = (token, data) => crypto.createHmac('sha256', key(token)).update(data).digest('base64url');
function seal(token, obj) { const p = b64u(JSON.stringify(obj)); return p + '.' + sign(token, p); }
function unseal(token, s) {
  if (typeof s !== 'string' || s.length > 2000) return null;
  const [p, sig] = s.split('.'); if (!p || !sig) return null;
  const exp = Buffer.from(sign(token, p)), got = Buffer.from(sig);
  if (exp.length !== got.length || !crypto.timingSafeEqual(exp, got)) return null;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch { return null; }
}
function verifyInitData(initData, token, maxAgeSec = 86400 * 7) {
  if (typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  const params = new URLSearchParams(initData), hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => k + '=' + v).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > maxAgeSec) return null;
  try { const u = JSON.parse(params.get('user') || 'null'); return u && Number.isSafeInteger(u.id) && u.id > 0 ? u : null; } catch { return null; }
}
function plans(prod) {
  const over = {}, cv = prod === 'cv';
  for (const part of String((cv ? process.env.CV_PRICES : process.env.HOME_PRICES) || '').split(',')) { const [k, v] = part.split(':'); const a = Number(String(v || '').replace(/\D/g, '')); if (k && Number.isSafeInteger(a) && a > 0) over[k.trim()] = a; }
  return (cv ? CV_PLANS : PLANS).map(p => ({ ...p, a: over[p.id] || p.a }));
}
const fmt = n => Number(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' so‘m';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function tg(token, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  return r.json().catch(() => ({ ok: false, description: 'bad json' }));
}
function baseUrl(req) { return 'https://' + (req.headers['x-forwarded-host'] || req.headers.host); }
function adminLink(req, token, msgId, o, act) { return `${baseUrl(req)}/api/home?k=${encodeURIComponent(seal(token, { o, m: msgId, act, exp: Math.floor(Date.now() / 1000) + ADMIN_TTL }))}`; }
function orderText(o, status) {
  const who = o.un ? '@' + esc(o.un) : esc(o.fn || 'mijoz');
  const P = PROD[prodOf(o.k)];
  return [`${P.icon} <b>${P.name} · Buyurtma #${esc(o.id)}</b>`, `📦 ${esc(o.t)}${o.pn ? ' · «' + esc(o.pn) + '»' : ''}`, `💰 <b>${fmt(o.a)}</b>`, `👤 Mijoz: ${who} · <code>${o.u}</code>`, `🕒 ${new Date(o.ts * 1000).toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent' })}`, '', status].join('\n');
}
const STATUS = { review: '⏳ <b>To‘lov tekshirilmoqda</b>', ok: '✅ <b>Tasdiqlandi — Premium yuborildi</b>', no: '❌ <b>To‘lov topilmadi — rad etildi</b>' };
function page(res, code, title, body) {
  res.status(code).setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#faf9ff;color:#17131f;font:16px system-ui;padding:20px}main{background:#fff;border:1px solid #e9e4f5;border-radius:20px;padding:26px;max-width:420px;width:100%;box-shadow:0 10px 40px rgba(60,30,140,.12)}h1{font-size:20px;margin:0 0 12px}pre{white-space:pre-wrap;background:#f3effd;padding:12px;border-radius:12px}button{width:100%;height:48px;border:0;border-radius:12px;background:#7c3aed;color:#fff;font-weight:700;font-size:16px;cursor:pointer}</style></head><body><main>${body}</main></body></html>`);
}
const MIME_OK = /^(image\/(png|jpeg|webp)|application\/(pdf|json)|text\/plain)$/;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const card = (process.env.SHOP_CARD || '').replace(/\D/g, '');
  const channel = process.env.SHOP_CHANNEL_ID || '-1005736912133';
  if (req.method === 'GET' && req.query && req.query.prices) return res.status(200).json({ ok: true, plans: plans(prodOf(req.query.prod)), payable: !!token && card.length >= 16 });
  if (!token) return res.status(503).json({ ok: false, error: 'Server hali sozlanmagan' });
  // tashxis: bot admin kanalini ko'ra oladimi va admin-mi (maxfiy ma'lumot qaytarilmaydi)
  if (req.method === 'GET' && req.query && req.query.diag) {
    const chat = await tg(token, 'getChat', { chat_id: channel }).catch(e => ({ ok: false, description: String(e.message || e) }));
    const mem = chat.ok ? await tg(token, 'getChatMember', { chat_id: channel, user_id: Number(token.split(':')[0]) }).catch(() => ({ ok: false })) : null;
    return res.status(200).json({ ok: true, channelSet: !!process.env.SHOP_CHANNEL_ID, chatOk: !!chat.ok, chatType: chat.result?.type || '', chatTitle: chat.result?.title || '', chatError: chat.ok ? '' : (chat.description || ''), botStatus: mem?.result?.status || '', canPost: mem?.result?.can_post_messages ?? null, canEdit: mem?.result?.can_edit_messages ?? null });
  }

  // ---- admin: kanaldagi tugmadan ochiladigan sahifa
  if (req.method === 'GET' || (req.method === 'POST' && req.query && req.query.k)) {
    const k = req.query && req.query.k, d = unseal(token, k);
    if (!d || !d.o || !STATUS[d.act] || d.exp < Date.now() / 1000) return page(res, 403, 'Xato', '<h1>Havola eskirgan yoki noto‘g‘ri</h1>');
    const o = d.o, label = d.act === 'ok' ? '✅ To‘lovni tasdiqlash va Premium berish' : '❌ Rad etish';
    if (req.method === 'GET') return page(res, 200, 'Buyurtma #' + o.id, `<h1>${PROD[prodOf(o.k)].name} · #${esc(o.id)}</h1><pre>${esc(o.t)}\n${fmt(o.a)}\nMijoz ID: ${o.u}${o.un ? '\n@' + esc(o.un) : ''}</pre><form method="post" action="?k=${encodeURIComponent(k)}"><button>${label}</button></form>`);
    const ed = await tg(token, 'editMessageText', { chat_id: channel, message_id: d.m, text: orderText(o, STATUS[d.act]), parse_mode: 'HTML', reply_markup: { inline_keyboard: [] } });
    if (!ed.ok && /not modified/i.test(ed.description || '')) return page(res, 200, 'Allaqachon', '<h1>Bu buyurtma allaqachon belgilangan</h1>');
    if (!ed.ok) return page(res, 409, 'Xato', '<h1>Kanal xabarini yangilab bo‘lmadi</h1><pre>Botning kanalda tahrirlash huquqini tekshiring.</pre>');
    if (d.act === 'ok') {
      const P = PROD[prodOf(o.k)];
      const exp = Math.floor(Date.now() / 1000) + o.d * 86400, pt = seal(token, { k: prodOf(o.k), u: o.u, exp, pl: o.pl, id: o.id, ...(o.pid ? { pid: o.pid, pn: o.pn } : {}) });
      const url = `${SITE}${P.page}${pt}`;
      const sent = await tg(token, 'sendMessage', { chat_id: o.u, parse_mode: 'HTML', text: `✅ <b>${o.pid ? 'ONE HOME · Bir martalik eksport tasdiqlandi!' : P.name + ' Premium faollashtirildi!'}</b>\nBuyurtma #${esc(o.id)} · ${esc(o.t)}${o.pn ? ' · «' + esc(o.pn) + '»' : ''}\nMuddati: ${new Date(exp * 1000).toLocaleDateString('ru-RU', { timeZone: 'Asia/Tashkent' })} gacha\n\nPastdagi tugmani bosing. Agar tugma ishlamasa, ${P.where} → «Menda faollashtirish kodi bor» ga shu kodni joylang:\n<code>${pt}</code>`, reply_markup: { inline_keyboard: [[{ text: o.pid ? '⬇️ Eksportni faollashtirish' : '♛ Premiumni faollashtirish', web_app: { url } }]] } });
      if (!sent.ok) await tg(token, 'sendMessage', { chat_id: o.u, text: `✅ ${P.name} buyurtma #${o.id} tasdiqlandi!\nFaollashtirish kodi:\n${pt}` });
    } else await tg(token, 'sendMessage', { chat_id: o.u, text: `❌ ${PROD[prodOf(o.k)].name} buyurtma #${o.id}: to‘lov topilmadi.\nAgar pul o‘tkazgan bo‘lsangiz, chek bilan ${SUPPORT} ga yozing.` });
    return page(res, 200, 'Tayyor', `<h1>Tayyor ✅</h1><pre>Buyurtma #${esc(o.id)} — ${STATUS[d.act].replace(/<[^>]+>/g, '')}\nMijozga xabar yuborildi.</pre>`);
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });
  let body = req.body; if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== 'object') return res.status(400).json({ ok: false, error: 'So‘rov noto‘g‘ri' });

  // ---- premium tokenini tekshirish (brauzerda initData bo'lmasa — faqat imzo va muddat)
  if (body.action === 'check') {
    const d = unseal(token, body.token);
    if (!d || d.k !== prodOf(body.k)) return res.status(400).json({ ok: false, error: 'Kod noto‘g‘ri' });
    if (d.exp < Date.now() / 1000) return res.status(400).json({ ok: false, error: 'Premium muddati tugagan' });
    if (body.initData) { const u = verifyInitData(body.initData, token); if (u && u.id !== d.u) return res.status(403).json({ ok: false, error: 'Bu kod boshqa Telegram hisobiga tegishli' }); }
    return res.status(200).json({ ok: true, exp: d.exp, pid: d.pid || '' });
  }
  const user = verifyInitData(body.initData, token);
  if (!user) return res.status(401).json({ ok: false, error: 'Telegram orqali kiring: @Onegameapp → ' + PROD[prodOf(body.prod)].name });

  if (body.action === 'create') {
    if (card.length < 16) return res.status(503).json({ ok: false, error: 'To‘lov hali sozlanmagan' });
    const prod = prodOf(body.prod);
    const pl = plans(prod).find(p => p.id === String(body.plan)); if (!pl) return res.status(400).json({ ok: false, error: 'Tarif noto‘g‘ri' });
    const pid = pl.one ? String(body.pid || '') : '';
    if (pl.one && !/^[\w-]{4,40}$/.test(pid)) return res.status(400).json({ ok: false, error: 'Loyiha tanlanmagan' });
    const o = { id: crypto.randomBytes(3).toString('hex').toUpperCase(), ...(prod === 'cv' ? { k: 'cv' } : {}), t: pl.title, a: pl.a, pl: pl.id, d: pl.days, ...(pid ? { pid, pn: String(body.pname || 'Loyiha').slice(0, 40) } : {}), u: user.id, un: user.username ? String(user.username).slice(0, 32) : '', fn: String(user.first_name || '').slice(0, 40), ts: Math.floor(Date.now() / 1000) };
    return res.status(200).json({ ok: true, order: { id: o.id, title: o.t, amount: o.a }, card: card.replace(/(\d{4})(?=\d)/g, '$1 '), cardName: (process.env.SHOP_CARD_NAME || '').slice(0, 60), ticket: seal(token, { o, exp: o.ts + ORDER_TTL }) });
  }
  if (body.action === 'paid') {
    const d = unseal(token, body.ticket);
    if (!d || !d.o || d.o.u !== user.id) return res.status(400).json({ ok: false, error: 'Buyurtma topilmadi. Qaytadan boshlang.' });
    if (d.exp < Date.now() / 1000) return res.status(400).json({ ok: false, error: 'Buyurtma muddati tugagan. Qaytadan boshlang.' });
    const o = d.o, sent = await tg(token, 'sendMessage', { chat_id: channel, text: orderText(o, STATUS.review), parse_mode: 'HTML' });
    if (!sent.ok) { console.error('home channel send failed', sent.description); return res.status(502).json({ ok: false, error: `Buyurtmani yuborib bo‘lmadi (${String(sent.description || 'Telegram xatosi').slice(0, 80)}). ${SUPPORT} ga yozing.` }); }
    const m = sent.result.message_id;
    await tg(token, 'editMessageReplyMarkup', { chat_id: channel, message_id: m, reply_markup: { inline_keyboard: [[{ text: '✅ Tasdiqlash', url: adminLink(req, token, m, o, 'ok') }, { text: '❌ Rad etish', url: adminLink(req, token, m, o, 'no') }]] } });
    await tg(token, 'sendMessage', { chat_id: o.u, text: `⏳ ${PROD[prodOf(o.k)].name} buyurtma #${o.id} qabul qilindi.\n${o.t} — ${fmt(o.a)}\n\nTo‘lov tekshirilmoqda. Tasdiqlangach shu yerga «Premiumni faollashtirish» tugmasi keladi.` });
    return res.status(200).json({ ok: true, id: o.id });
  }
  // ---- fayl: premium tekshiriladi, so'ng bot foydalanuvchiga hujjat sifatida yuboradi
  if (body.action === 'file') {
    const d = unseal(token, body.token);
    if (!d || d.k !== 'home' || d.u !== user.id) return res.status(402).json({ ok: false, error: 'Yuklab olish uchun Premium kerak' });
    if (d.exp < Date.now() / 1000) return res.status(402).json({ ok: false, error: 'Premium muddati tugagan' });
    if (d.pid && d.pid !== String(body.pid || '')) return res.status(402).json({ ok: false, error: 'Bir martalik eksport boshqa loyiha uchun olingan' });
    const mime = String(body.mime || ''), data = String(body.data || '');
    if (!MIME_OK.test(mime)) return res.status(400).json({ ok: false, error: 'Fayl turi noto‘g‘ri' });
    if (!data || data.length > 4.3e6) return res.status(413).json({ ok: false, error: 'Fayl juda katta' });
    const name = String(body.name || 'one-home').replace(/[^\w.\-]+/g, '_').slice(0, 80) || 'one-home';
    const fd = new FormData();
    fd.append('chat_id', String(user.id)); fd.append('caption', '🏠 ONE HOME · ' + name);
    fd.append('document', new Blob([Buffer.from(data, 'base64')], { type: mime }), name);
    const r = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, { method: 'POST', body: fd, signal: AbortSignal.timeout(25000) });
    const j = await r.json().catch(() => ({ ok: false }));
    if (!j.ok) return res.status(502).json({ ok: false, error: /blocked|chat not found/i.test(j.description || '') ? 'Avval @Onegameapp botiga /start yuboring' : 'Telegramga yuborib bo‘lmadi' });
    return res.status(200).json({ ok: true });
  }
  return res.status(400).json({ ok: false, error: 'Noma’lum amal' });
};

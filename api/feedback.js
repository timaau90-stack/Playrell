// ONE · Yordam va fikr bildirish: saytdagi «Xatolik haqida xabar berish» formasi shu yerga yuboradi.
// Telegram initData server tomonida tekshiriladi, xabar admin chatiga bot orqali yuboriladi (baza ishlatilmaydi).
// Vercel o'zgaruvchilari:
//   TELEGRAM_BOT_TOKEN  - bot tokeni (majburiy)
//   FEEDBACK_CHAT_ID    - xabarlar boradigan chat/kanal (ixtiyoriy). Bo'lmasa SHOP_CHANNEL_ID (admin kanali) ishlatiladi.
const crypto = require('crypto');

const SUPPORT = '@by_timur';
const KINDS = { bug: '🐞 Xatolik', idea: '💡 Taklif', note: '💬 Fikr' };
const SECTIONS = [
  'Umumiy',
  'ONE MARS',
  'O‘yinlar',
  'ONE MAFIA',
  'ONE HOME',
  'ONE TA’LIM',
  'ONE QR',
  'ONE CV',
  'ONE FINANCE',
  'ONE HALAL',
  'ONE JOBS',
  'Retseptlar',
  'Stiker va emoji',
  'Boshqa'
];
const PHOTO_MAX = 3 * 1024 * 1024; // siqilgan skrinshot (bayt)
const hits = new Map(); // oddiy cheklov: bitta foydalanuvchi 10 daqiqada 5 ta xabar (bitta instansiya doirasida)

function verifyInitData(initData, token, maxAgeSec = 86400 * 7) {
  if (typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  const params = new URLSearchParams(initData),
    hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => k + '=' + v)
    .join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update(check).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > maxAgeSec) return null;
  try {
    const u = JSON.parse(params.get('user') || 'null');
    return u && Number.isSafeInteger(u.id) && u.id > 0 ? u : null;
  } catch {
    return null;
  }
}
const esc = s =>
  String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const cut = (s, n) =>
  String(s ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, n);
async function tg(token, method, body) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: isForm ? undefined : { 'Content-Type': 'application/json' },
    body: isForm ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  return r.json().catch(() => ({ ok: false, description: 'bad json' }));
}
function limited(uid) {
  const now = Date.now(),
    arr = (hits.get(uid) || []).filter(t => now - t < 600e3);
  if (arr.length >= 5) return true;
  arr.push(now);
  hits.set(uid, arr);
  if (hits.size > 5000) hits.clear();
  return false;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chat = process.env.FEEDBACK_CHAT_ID || process.env.SHOP_CHANNEL_ID || '-1005736912133';
  if (!token) return res.status(503).json({ ok: false, error: 'config', message: 'Server sozlanmagan' });
  let b = req.body;
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      b = null;
    }
  }
  if (!b || typeof b !== 'object') return res.status(400).json({ ok: false, error: 'bad' });
  const user = verifyInitData(b.initData, token);
  if (!user) return res.status(401).json({ ok: false, error: 'auth', message: 'Telegram orqali oching' });
  const kind = KINDS[b.kind] ? b.kind : 'bug';
  const section = SECTIONS.includes(b.section) ? b.section : 'Umumiy';
  const text = cut(b.text, 1500);
  if (text.length < 5) return res.status(400).json({ ok: false, error: 'text', message: 'Xabar juda qisqa' });
  if (limited(String(user.id)))
    return res
      .status(429)
      .json({ ok: false, error: 'rate', message: 'Juda ko‘p xabar. 10 daqiqadan keyin urinib ko‘ring.' });

  const info = b.info && typeof b.info === 'object' ? b.info : {};
  const id = crypto.randomBytes(3).toString('hex').toUpperCase();
  const name = cut([user.first_name, user.last_name].filter(Boolean).join(' '), 60) || 'foydalanuvchi';
  const who = user.username ? `${esc(name)} (@${esc(user.username)})` : esc(name);
  const lines = [
    `${KINDS[kind]} · <b>${esc(section)}</b> · #${id}`,
    `👤 ${who} · <code>${user.id}</code>`,
    '',
    esc(text),
    '',
    `📄 ${esc(cut(info.page, 120)) || '-'}`,
    `📱 ${esc(cut(info.platform, 40)) || '-'} · ${esc(cut(info.screen, 20)) || '-'} · til: ${esc(cut(info.lang, 5)) || '-'} · v${esc(cut(info.tgv, 10)) || '-'}`,
    `🧭 ${esc(cut(info.ua, 220)) || '-'}`,
    `🕒 ${new Date().toLocaleString('ru-RU', { timeZone: 'Asia/Tashkent' })}`
  ];
  const sent = await tg(token, 'sendMessage', {
    chat_id: chat,
    text: lines.join('\n'),
    parse_mode: 'HTML',
    disable_web_page_preview: true
  });
  if (!sent.ok) {
    console.log('feedback send', sent.description);
    return res
      .status(502)
      .json({ ok: false, error: 'send', message: `Xabar yuborilmadi. Iltimos, ${SUPPORT} ga yozing.` });
  }

  // ixtiyoriy skrinshot (JPEG/PNG/WEBP, base64)
  let photo = false;
  const m =
    typeof b.photo === 'string' && /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(b.photo);
  if (m) {
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 0 && buf.length <= PHOTO_MAX) {
      const fd = new FormData();
      fd.append('chat_id', String(chat));
      fd.append('caption', `#${id} skrinshot`);
      fd.append('reply_to_message_id', String(sent.result.message_id));
      fd.append('photo', new Blob([buf], { type: m[1] }), 'screen.' + m[1].split('/')[1]);
      const p = await tg(token, 'sendPhoto', fd).catch(() => ({ ok: false }));
      photo = !!p.ok;
    }
  }
  // foydalanuvchiga tasdiq (bot bilan suhbat bo'lmasa — jim o'tkazib yuboriladi)
  await tg(token, 'sendMessage', {
    chat_id: user.id,
    text: `✅ Xabaringiz qabul qilindi (#${id}). Rahmat!\nZarur bo‘lsa, javobni shu yerda yoki ${SUPPORT} orqali beramiz.`
  }).catch(() => null);
  return res.status(200).json({ ok: true, id, photo });
};

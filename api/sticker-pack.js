// PlayRell: Telegram stiker / maxsus emoji paketi yaratish.
// Kerakli Vercel o'zgaruvchisi: TELEGRAM_BOT_TOKEN (@PlayRellapp tokeni). Qiymat kodda saqlanmaydi.
const crypto = require('crypto');

const MAX = { regular: 20, custom_emoji: 40 };
const SIZE = { regular: 512, custom_emoji: 100 };
const MAX_BYTES = 500 * 1024;
const EMOJI_RE = /^\p{Extended_Pictographic}/u;
let botUsername = null;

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

function decodeImage(item, type) {
  if (!item || typeof item.data !== 'string') throw new Error('Rasm topilmadi');
  const m = /^data:image\/(png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(item.data);
  if (!m) throw new Error('Rasm PNG yoki WEBP bo‘lishi kerak');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > MAX_BYTES) throw new Error('Rasm hajmi 500 KB dan oshmasligi kerak');
  const isPng = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP';
  if ((m[1] === 'png' && !isPng) || (m[1] === 'webp' && !isWebp)) throw new Error('Rasm fayli buzilgan');
  if (isPng) {
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20), s = SIZE[type];
    const ok = type === 'custom_emoji' ? (w === 100 && h === 100) : (Math.max(w, h) === s && Math.min(w, h) <= s && w > 0 && h > 0);
    if (!ok) throw new Error('Rasm o‘lchami noto‘g‘ri');
  }
  const emoji = typeof item.emoji === 'string' && EMOJI_RE.test(item.emoji) && item.emoji.length <= 16 ? item.emoji : '😀';
  return { buf, ext: m[1], mime: 'image/' + m[1], emoji };
}

async function tg(token, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', body, signal: AbortSignal.timeout(25000),
    headers: body instanceof FormData ? undefined : { 'Content-Type': 'application/json' }
  });
  const j = await r.json().catch(() => ({ ok: false, description: 'Telegram javobi o‘qilmadi' }));
  return j;
}

function friendly(desc = '') {
  const d = String(desc).toUpperCase();
  if (d.includes('PEER_ID_INVALID') || d.includes('USER_ID_INVALID') || d.includes('BOT WAS BLOCKED') || d.includes('CHAT NOT FOUND'))
    return 'Avval @PlayRellapp botini oching va /start bosing, keyin qayta urinib ko‘ring.';
  if (d.includes('STICKERSET_INVALID') || d.includes('STICKERS_TOO_MUCH')) return 'Paket yaratib bo‘lmadi. Rasmlar sonini kamaytirib ko‘ring.';
  if (d.includes('STICKER_PNG_DIMENSIONS') || d.includes('DIMENSIONS')) return 'Rasm o‘lchami Telegram talabiga mos kelmadi.';
  if (d.includes('TOO MANY REQUESTS') || d.includes('FLOOD')) return 'Juda ko‘p urinish. Birozdan keyin qayta urinib ko‘ring.';
  if (d.includes('SHORTNAME_OCCUPY') || d.includes('NAME_OCCUPIED')) return 'Paket nomi band bo‘lib qoldi. Qayta urinib ko‘ring.';
  return 'Telegram paketni qabul qilmadi. Boshqa rasm bilan urinib ko‘ring.';
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return res.status(503).json({ error: 'Stiker xizmati hali sozlanmagan.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'So‘rov noto‘g‘ri' });

  const user = verifyInitData(body.initData, token);
  if (!user) return res.status(401).json({ error: 'Telegram orqali kiring: @PlayRellapp → PlayRell.' });

  const type = body.type === 'custom_emoji' ? 'custom_emoji' : body.type === 'regular' ? 'regular' : null;
  if (!type) return res.status(400).json({ error: 'Paket turi noto‘g‘ri' });
  const title = String(body.title || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 50);
  if (title.length < 1) return res.status(400).json({ error: 'Paket nomini yozing' });
  const items = Array.isArray(body.images) ? body.images : [];
  if (items.length < 1 || items.length > MAX[type]) return res.status(400).json({ error: `1 tadan ${MAX[type]} tagacha rasm yuklang` });

  let images;
  try { images = items.map(i => decodeImage(i, type)); }
  catch (e) { return res.status(400).json({ error: e.message }); }

  try {
    if (!botUsername) {
      const me = await tg(token, 'getMe', JSON.stringify({}));
      if (!me.ok || !me.result?.username) throw new Error('getMe');
      botUsername = me.result.username;
    }
    const prefix = type === 'custom_emoji' ? 'e' : 's';
    const name = `${prefix}${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}u${user.id}_by_${botUsername}`.slice(0, 64);
    if (!name.endsWith('_by_' + botUsername)) return res.status(500).json({ error: 'Paket nomi juda uzun' });

    const fd = new FormData();
    fd.append('user_id', String(user.id));
    fd.append('name', name);
    fd.append('title', title + ' · @' + botUsername);
    fd.append('sticker_type', type);
    fd.append('stickers', JSON.stringify(images.map((im, i) => ({ sticker: `attach://f${i}`, format: 'static', emoji_list: [im.emoji] }))));
    images.forEach((im, i) => fd.append(`f${i}`, new Blob([im.buf], { type: im.mime }), `f${i}.${im.ext}`));

    const created = await tg(token, 'createNewStickerSet', fd);
    if (!created.ok) {
      console.warn('createNewStickerSet failed', created.error_code, created.description);
      return res.status(400).json({ error: friendly(created.description) });
    }
    const link = `https://t.me/${type === 'custom_emoji' ? 'addemoji' : 'addstickers'}/${name}`;
    const what = type === 'custom_emoji' ? 'Emoji paketingiz' : 'Stiker paketingiz';
    const sent = await tg(token, 'sendMessage', JSON.stringify({
      chat_id: user.id,
      text: `✅ ${what} tayyor: «${title}»\n\nQo‘shish uchun tugmani bosing 👇`,
      reply_markup: { inline_keyboard: [[{ text: type === 'custom_emoji' ? '➕ Emojilarni qo‘shish' : '➕ Stikerlarni qo‘shish', url: link }]] }
    }));
    return res.status(200).json({ ok: true, link, name, sentToBot: !!sent.ok });
  } catch (e) {
    console.error('sticker-pack error', e && e.message);
    return res.status(502).json({ error: 'Telegram bilan bog‘lanib bo‘lmadi. Qayta urinib ko‘ring.' });
  }
};

module.exports.verifyInitData = verifyInitData;
module.exports.config = { maxDuration: 60 };

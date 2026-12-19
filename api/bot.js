// ONE bot (@Onegameapp) — Telegram webhook. Vercel: /api/bot
// Token faqat Vercel'dagi TELEGRAM_BOT_TOKEN dan olinadi, kodda saqlanmaydi.
// Sozlash (bir marta): brauzerda https://playrell.vercel.app/api/bot?setup=1 ni oching.
const crypto = require('crypto');

const SITE = 'https://playrell.vercel.app/';
const NEWS = '@onegame_news';                 // majburiy obuna kanali (bot admin bo'lishi kerak)
const NEWS_URL = 'https://t.me/onegame_news';
const SUPPORT_URL = 'https://t.me/by_timur';   // qo'llab-quvvatlash
const HOOK = 'https://playrell.vercel.app/api/bot';
const GM_URL = 'https://playrell-mars.timaau90.workers.dev/gm/update'; // guruh Mafia (Cloudflare DO)

const ICONS = { start: '5199918773578016345', channel: '5415999505952705793', check: '5325536405093384220' };
const LABEL = { start: 'Boshlash', mafia: 'Mafia', mars: 'Mars', home: 'ONE HOME', recipes: 'Retseptlar', stiker: 'Stiker va emoji', support: 'Qo‘llab-quvvatlash' };
const EMOJI = { start: '🚀', mafia: '🕵️', mars: '🪐', home: '🏠', recipes: '🍲', stiker: '✨', support: '💬', channel: '📢', check: '✅' };
const URLS = { start: SITE, mafia: SITE + 'mafia-lobby/index.html', mars: SITE + 'mars/', home: SITE + 'home/', recipes: SITE + '#recipes', stiker: SITE + 'stiker/' };

const token = () => process.env.TELEGRAM_BOT_TOKEN || '';
const secret = () => crypto.createHmac('sha256', token()).update('one-bot-webhook').digest('hex').slice(0, 48);

async function api(method, body = {}) {
  const r = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) { const e = new Error('tg'); e.code = d.error_code || r.status; e.desc = d.description || ''; throw e; }
  return d.result;
}

// Premium icon + rang; Telegram 400 qaytarsa oddiy emoji bilan qayta yuboriladi.
function btn(key, extra = {}, premium = true, style = 'primary') {
  const label = extra.text || LABEL[key];
  const icon = premium && ICONS[key];
  return { ...extra, text: icon ? label : `${EMOJI[key]} ${label}`, style, ...(icon ? { icon_custom_emoji_id: ICONS[key] } : {}) };
}
function menu(p) {
  return { keyboard: [[btn('start', {}, p)], [btn('mafia', {}, p), btn('mars', {}, p)], [btn('home', {}, p), btn('recipes', {}, p)], [btn('stiker', {}, p), btn('support', {}, p)]], resize_keyboard: true, is_persistent: true };
}
// Boshqaruv tugmasi faqat admin chatidagi menyuda ko'rinadi (tekshiruv serverda ham qayta qilinadi).
const ADMIN_LABEL = '⚙️ Boshqaruv';
function menuAdm(p) { const m = menu(p); m.keyboard.push([{ text: ADMIN_LABEL }]); return m; }
const admins = () => String(process.env.ADMIN_IDS || '').split(/[\s,]+/).filter(x => /^\d{3,16}$/.test(x));
function subKeyboard(p, after = '') {
  return { inline_keyboard: [
    [btn('channel', { text: 'Kanalga obuna bo‘lish', url: NEWS_URL }, p)],
    [btn('check', { text: 'Tekshirish', callback_data: after ? 'check:' + after : 'check' }, p, 'success')]
  ] };
}

async function send(chat_id, text, markup) {
  if (!markup) return api('sendMessage', { chat_id, text });
  try { return await api('sendMessage', { chat_id, text, reply_markup: markup(true) }); }
  catch (e) { if (e.code !== 400) throw e; return api('sendMessage', { chat_id, text, reply_markup: markup(false) }); }
}

async function isMember(user_id) {
  try {
    const m = await api('getChatMember', { chat_id: NEWS, user_id });
    return ['creator', 'administrator', 'member'].includes(m.status) || (m.status === 'restricted' && m.is_member === true);
  } catch { return null; }
}

async function access(chat, user, after = '') {
  const ok = await isMember(user);
  if (ok === null) { await send(chat, 'Obunani hozir tekshirib bo‘lmadi. Birozdan keyin qayta urinib ko‘ring.'); return false; }
  if (!ok) {
    await send(chat, '👋 ONE’ga xush kelibsiz!\n\nBotdan foydalanish uchun kanalimizga obuna bo‘ling va «Tekshirish» tugmasini bosing.', p => subKeyboard(p, after));
    return false;
  }
  return true;
}

function verifyInitData(initData, maxAgeSec = 7 * 86400) {
  if (!initData || initData.length > 4096) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash'); if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return null;
  p.delete('hash');
  const dcs = [...p.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('\n');
  const key = crypto.createHmac('sha256', 'WebAppData').update(token()).digest();
  const calc = crypto.createHmac('sha256', key).update(dcs).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  const age = Date.now() / 1000 - Number(p.get('auth_date') || 0);
  if (!(age < maxAgeSec)) return null;
  try { const u = JSON.parse(p.get('user') || 'null'); return u && Number.isSafeInteger(u.id) ? u : null; } catch { return null; }
}

// Guruh Mafia: yangilanish Cloudflare'dagi o'yin serveriga imzo bilan uzatiladi (X-Sig = HMAC(token, body)).
async function gm(payload, ms = 8500) {
  const body = JSON.stringify({ ...payload, admins: admins() });
  const sig = crypto.createHmac('sha256', token()).update(body).digest('hex');
  try {
    const r = await fetch(GM_URL, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sig': sig }, body, signal: AbortSignal.timeout(ms) });
    return await r.json().catch(() => ({}));
  } catch (e) { console.error('gm forward', e.message); return {}; }
}
async function gmJoin(chat, user, group, M = menu) {
  const r = await gm({ kind: 'join', user, chat: group });
  await send(chat, r.text || 'O‘yin serveri javob bermadi. Birozdan keyin qayta urinib ko‘ring.', M);
}
const isGroup = c => c?.type === 'group' || c?.type === 'supergroup';

// Kanal reaksiyasi: bot kanalga admin qilinsa, har yangi postga 1 ta reaksiya (Telegram: bot postga faqat 1 ta qo‘ya oladi).
// Kanalda shu emoji o‘chirilgan bo‘lsa — navbatdagisi sinab ko‘riladi.
const REACT = ['❤', '🔥', '🥰'];
async function channelReact(p) {
  const chat_id = p.chat?.id, message_id = p.message_id;
  if (!Number.isSafeInteger(chat_id) || !Number.isSafeInteger(message_id)) return;
  const seed = String(p.media_group_id || message_id);   // albomdagi har rasm uchun bir xil emoji
  let h = 0; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const order = REACT.map((_, i) => REACT[(h + i) % REACT.length]);
  for (const emoji of order) {
    try { await api('setMessageReaction', { chat_id, message_id, reaction: [{ type: 'emoji', emoji }] }); return; }
    catch (e) { if (e.code !== 400 || !/REACTION/i.test(e.desc)) return; }
  }
}
async function channelJoined(m) {
  if (m.chat?.type !== 'channel' || !Number.isSafeInteger(m.from?.id)) return;
  const was = m.old_chat_member?.status, now = m.new_chat_member?.status;
  if (now !== 'administrator' || was === 'administrator') return;
  try { await api('sendMessage', { chat_id: m.from.id, text: `✅ ONE bot «${String(m.chat.title || 'kanal').slice(0, 60)}» kanaliga admin qilindi.\n\nEndi kanalga tashlangan har bir yangi postga avtomatik ❤️ 🔥 yoki 🥰 reaksiya qo‘yiladi.\n\nEslatma: kanal sozlamalarida reaksiyalar yoqilgan bo‘lishi kerak.` }); } catch {}
}

// Yangi o‘zbek lotin alifbosi (O‘RQ-1184, 21.10.2026; 22.04.2027 dan kuchga kiradi):
// o‘ → ö, g‘ → ğ, sh → ş, ch → ç; qolgan harflar, ng va tutuq belgisi (ʼ) o‘zgarmaydi.
// Havola, e-mail, @username va /buyruqlar o‘zgartirilmaydi.
const APOS = "'‘’ʻʼ`´";
const KEEP = /(https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+\.[\w.]+|@[A-Za-z0-9_]{3,}|(?<![\w])\/[A-Za-z0-9_]+)/;
function convPart(t) {
  return t
    .replace(new RegExp(`([OoGg])[${APOS}]`, 'g'), (m, c) => ({ O: 'Ö', o: 'ö', G: 'Ğ', g: 'ğ' })[c])
    .replace(/([Ss])([Hh])/g, (m, a) => (a === 'S' ? 'Ş' : 'ş'))
    .replace(/([Cc])([Hh])/g, (m, a) => (a === 'C' ? 'Ç' : 'ç'));
}
function toNewAlphabet(text) {
  return text.split(KEEP).map((part, i) => (i % 2 ? part : convPart(part))).join('');
}
const hasLatin = t => /[A-Za-z]/.test(t);
const hasCyr = t => /[\u0400-\u04FF]/.test(t);
const ALIFBO_HELP = '🔤 Yangi o‘zbek alifbosi\n\nLotincha matn yuboring — yangi alifboga o‘girib beraman:\nO‘ → Ö · G‘ → Ğ · Sh → Ş · Ch → Ç\n\nMasalan: «O‘zbekiston — go‘zal shahar va choy» → «Özbekiston — gözal şahar va çoy»';

function isStart(text) { return /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+\S{0,64})?$/.test(text.trim()); }

async function handle(u) {
  if (u.channel_post) { await channelReact(u.channel_post); return; }
  if (u.my_chat_member) {
    if (isGroup(u.my_chat_member.chat)) await gm({ my_chat_member: u.my_chat_member });
    else if (u.my_chat_member.chat?.type === 'channel') await channelJoined(u.my_chat_member);
    return;
  }
  if (u.callback_query && /^(gm|adm):/.test(String(u.callback_query.data || ''))) { await gm({ callback_query: u.callback_query }); return; }
  if (u.message && isGroup(u.message.chat)) { await gm({ message: u.message }); return; }
  const cb = u.callback_query;
  if (cb) {
    const chat = cb.message?.chat?.id;
    if (cb.message?.chat?.type !== 'private' || !Number.isSafeInteger(chat) || cb.from?.id !== chat || typeof cb.data !== 'string') return;
    try { await api('answerCallbackQuery', { callback_query_id: cb.id }); } catch {}
    if (cb.data !== 'check' && !/^check:/.test(cb.data)) return;
    const after = /^check:(gm_-?\d{5,20})$/.exec(cb.data)?.[1] || '';
    if (!await access(chat, cb.from.id, after)) return;
    if (after) { await gmJoin(chat, cb.from, after.slice(3)); return; }
    const me = await gm({ kind: 'seen', user: cb.from }, 3000);
    await send(chat, '✅ Obuna tasdiqlandi! Pastdagi menyudan foydalaning.', me.admin ? menuAdm : menu);
    return;
  }
  const msg = u.message;
  if (!msg || msg.chat?.type !== 'private' || !Number.isSafeInteger(msg.chat.id) || msg.from?.id !== msg.chat.id) return;
  const chat = msg.chat.id, text = typeof msg.text === 'string' ? msg.text.trim() : '';
  const st = !!text && isStart(text);
  const key = text ? Object.keys(LABEL).find(k => text === LABEL[k] || text === `${EMOJI[k]} ${LABEL[k]}`) : undefined;
  // Serverda: foydalanuvchi statistikaga yoziladi; admin paneli / hammaga xabar qoralamasi; guruh Mafia jamoa chati.
  const r = await gm({ kind: 'seen', user: msg.from, text, mid: msg.message_id, plain: !st && !key, menuKey: !!key || st });
  const M = r.admin ? menuAdm : menu;
  if (r.handled) { if (r.text) await send(chat, r.text); return; }
  if (!text) return;
  if (!st && !key) {
    // Lotincha matn → yangi alifbo (obuna sharti bilan)
    if (/^\/alifbo(?:@\S+)?$/i.test(text)) { if (await access(chat, msg.from.id)) await send(chat, ALIFBO_HELP, M); return; }
    if (text.startsWith('/') || !hasLatin(text)) {
      await send(chat, hasCyr(text) ? 'Lotin yozuvida yuboring — yangi alifboga o‘girib beraman.' : 'Pastdagi menyudan tanlang 👇', M);
      return;
    }
    if (!await access(chat, msg.from.id)) return;
    const out = toNewAlphabet(text);
    if (out === text) { await send(chat, 'Bu matnda o‘zgaradigan harf yo‘q (o‘, g‘, sh, ch) ✅', M); return; }
    await api('sendMessage', { chat_id: chat, text: out.slice(0, 4096), reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } });
    return;
  }
  if (key === 'support') {   // obunasiz ham ochiq
    await send(chat, '💬 Savol, taklif yoki to‘lov bo‘yicha yordam kerakmi?\nAdminga yozing — tez orada javob beramiz.', p => ({ inline_keyboard: [[btn('support', { text: 'Adminga yozish', url: SUPPORT_URL }, p, 'success')]] }));
    return;
  }
  const gmChat = st && /^\/start(?:@\S+)?\s+gm_(-?\d{5,20})$/.exec(text)?.[1];
  if (!await access(chat, msg.from.id, gmChat ? 'gm_' + gmChat : '')) return;
  if (gmChat) { await gmJoin(chat, msg.from, gmChat, M); return; }
  if (st) { await send(chat, '👋 ONE’ga xush kelibsiz! O‘yinlar shu yerda.\n\n🔤 Lotincha matn yuborsangiz — yangi o‘zbek alifbosiga o‘girib beraman.\n\nPastdagi menyudan tanlang 👇', M); return; }
  const titles = { start: '🚀 ONE platformasini oching:', mafia: '🕵️ Mafia — do‘stlar bilan onlayn o‘ynang:', mars: '🪐 ONE MARS — umumiy 3D Mars shahri:',
    home: '🏠 ONE HOME — 2D/3D uy, interyer va hovli loyihalash:', recipes: '🍲 50 ta retsept — o‘zbek va dunyo taomlari:', stiker: '✨ Stiker va emoji — o‘zingiznikini yarating:' };
  const open = { start: 'ONE’ni ochish', home: 'ONE HOME’ni ochish', recipes: 'Retseptlarni ochish', stiker: 'Stikerlarni ochish' };
  await send(chat, titles[key], p => ({ inline_keyboard: [[btn(key, { text: open[key] || `${LABEL[key]}ni ochish`, web_app: { url: URLS[key] } }, p)]] }));
}

async function setup() {
  const out = {};
  const me = await api('getMe'); out.bot = '@' + me.username;
  await api('setWebhook', { url: HOOK, secret_token: secret(), allowed_updates: ['message', 'callback_query', 'my_chat_member', 'channel_post'], max_connections: 40 });
  out.webhook = 'ok';
  await api('setMyCommands', { commands: [{ command: 'start', description: 'Botni ishga tushirish' }, { command: 'alifbo', description: 'Yangi alifboga o‘girish' }] }); out.commands = 'ok';
  try {
    await api('setMyCommands', { scope: { type: 'all_group_chats' }, commands: [
      { command: 'mafia', description: 'Yangi Mafia o‘yini' }, { command: 'boshlash', description: 'O‘yinni darhol boshlash' },
      { command: 'uzaytir', description: 'Ro‘yxat vaqtini uzaytirish' }, { command: 'ovoz', description: 'Ovoz berishga o‘tish' },
      { command: 'chiqish', description: 'Ro‘yxatdan chiqish' }, { command: 'bekor', description: 'O‘yinni bekor qilish' },
      { command: 'qoidalar', description: 'Qoidalar va rollar' }, { command: 'reyting', description: 'Guruh reytingi' }] });
    out.guruh_buyruqlari = 'ok';
  } catch (e) { out.guruh_buyruqlari = 'xato ' + e.code; }
  try { await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'ONE', web_app: { url: SITE } } }); out.menuButton = 'ok'; } catch (e) { out.menuButton = 'xato ' + e.code; }
  try { const m = await api('getChatMember', { chat_id: NEWS, user_id: me.id }); out.obuna_kanali = m.status === 'administrator' ? 'bot admin ✅' : 'bot admin emas ❌ (' + m.status + ')'; }
  catch (e) { out.obuna_kanali = 'kanal topilmadi yoki bot qo‘shilmagan ❌ (' + e.code + ')'; }
  return out;
}

module.exports = async (req, res) => {
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token())) { res.status(500).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN yo‘q' }); return; }
  if (req.method === 'GET' && req.query?.sub === '1') {   // sayt: majburiy obuna tekshiruvi (Telegram initData bilan)
    res.setHeader('Cache-Control', 'no-store');
    const user = verifyInitData(String(req.headers['x-init-data'] || ''));
    if (!user) { res.status(401).json({ ok: false, error: 'initData' }); return; }
    const [m] = await Promise.all([isMember(user.id), gm({ kind: 'seen', user, src: 'app' }, 1500)]);   // sayt ochilishi statistikaga
    if (m === null) { res.status(503).json({ ok: false }); return; }
    res.status(200).json({ ok: true, member: m });
    return;
  }
  if (req.method === 'GET') {
    if (req.query?.setup === '1') {
      try { res.status(200).json({ ok: true, ...(await setup()) }); }
      catch (e) { res.status(500).json({ ok: false, error: 'telegram ' + (e.code || '') + ' ' + (e.desc || '') }); }
      return;
    }
    try { const w = await api('getWebhookInfo'); res.status(200).json({ ok: true, webhook: w.url === HOOK, pending: w.pending_update_count, last_error: w.last_error_message || null }); }
    catch { res.status(500).json({ ok: false }); }
    return;
  }
  if (req.method !== 'POST') { res.status(405).end(); return; }
  const got = String(req.headers['x-telegram-bot-api-secret-token'] || '');
  const exp = secret();
  if (got.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(exp))) { res.status(401).end(); return; }
  let u = req.body;
  if (typeof u === 'string') { try { u = JSON.parse(u); } catch { u = null; } }
  try { if (u) await handle(u); } catch (e) { console.error('bot error', e.code || e.message); }
  res.status(200).json({ ok: true });
};

module.exports.toNewAlphabet = toNewAlphabet;

// ONE bot (@Onegameapp) — Telegram webhook. Vercel: /api/bot
// Token faqat Vercel'dagi TELEGRAM_BOT_TOKEN dan olinadi, kodda saqlanmaydi.
// Sozlash (bir marta): brauzerda https://playrell.vercel.app/api/bot?setup=1 ni oching.
// Sayt uchun: GET /api/bot?kino=list (kinolar ro'yxati), GET /api/bot?img=<u> (afisha).
const crypto = require('crypto');

// ---- Kinolar katalogi: Vercel Blob'da bitta JSON (kino/catalog.json). Kanal postlaridan avtomatik to'ldiriladi. ----
const PATH = 'kino/catalog.json';
const MAX_ITEMS = 600;
let blob = null;
const lib = () => (blob || (blob = require('@vercel/blob')));
let ACCESS = process.env.PET_BLOB_ACCESS || null;
let mem = null;

async function read(fresh) {
  if (!fresh && mem && Date.now() - mem.at < 10000) return { cat: JSON.parse(JSON.stringify(mem.cat)), etag: mem.etag };
  const { get } = lib();
  const tries = ACCESS ? [ACCESS] : ['private', 'public'];
  let last;
  for (const access of tries) {
    try {
      const r = await get(PATH, { access, useCache: false });
      ACCESS = access;
      if (!r || r.statusCode !== 200) { mem = { cat: null, etag: null, at: Date.now() }; return { cat: null, etag: null }; }
      const text = await new Response(r.stream).text();
      mem = { cat: JSON.parse(text), etag: r.blob.etag, at: Date.now() };
      return { cat: JSON.parse(text), etag: r.blob.etag };
    } catch (e) { last = e; }
  }
  throw last;
}
async function write(cat, etag) {
  const { put } = lib();
  const tries = ACCESS ? [ACCESS] : ['private', 'public'];
  let last;
  for (const access of tries) {
    const opts = { access, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 };
    if (etag) opts.ifMatch = etag;
    try { const r = await put(PATH, JSON.stringify(cat), opts); ACCESS = access; mem = { cat, etag: r.etag, at: Date.now() }; return; }
    catch (e) { last = e; if (e && (e.name === 'BlobPreconditionFailedError' || /precondition|412/i.test(String(e.message)))) throw e; }
  }
  throw last;
}
async function mutate(fn) {
  for (let i = 0; i < 4; i++) {
    const { cat: c0, etag } = await read(i > 0);
    const cat = c0 || { v: 1, seq: 0, items: {} };
    const out = fn(cat);
    if (!out) return { cat, out };
    try { await write(cat, etag); return { cat, out }; }
    catch (e) { if (e && (e.name === 'BlobPreconditionFailedError' || /precondition|412/i.test(String(e.message)))) { mem = null; continue; } throw e; }
  }
  throw new Error('busy');
}

const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b-\u001f<>]/g, '').trim().slice(0, n);
const PART_RE = /(?:^|[\s,.:;|–—-])(\d{1,3})\s*[-–.]?\s*(?:qism|qisim|seriya|series|серия|часть)\b|(?:qism|seriya|серия|часть)\s*[-–:#№]?\s*(\d{1,3})\b/i;
const LABEL_RE = /^(nomi|nom|kino|film|serial|name|название)\s*[:：-]\s*/i;
function parseCaption(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const strip = l => l.replace(/^[^\p{L}\p{N}«"“']+/u, '').trim();
  let ti = lines.findIndex(l => LABEL_RE.test(strip(l)));
  if (ti < 0) ti = 0;
  let title = strip(lines[ti]).replace(LABEL_RE, '').replace(/#\S+/g, '').trim();
  const rest = lines.filter((_, i) => i !== ti);
  const pl = rest.map(strip).find(l => /^(qism|seriya|qisim|серия|часть)\s*[:：-]/i.test(l));
  const m = title.match(PART_RE) || (pl && pl.match(/(\d{1,3})/)) || rest.slice(0, 3).join(' ').match(PART_RE);
  const part = m ? Number(m[1] || m[2]) : 0;
  let base = title.replace(PART_RE, ' ').replace(/[\s,.:;|–—-]+$/u, '').replace(/^[\s,.:;|–—-]+/u, '').replace(/\s{2,}/g, ' ').trim() || title;
  const desc = rest
    .filter(l => !/^(kod|code|код)\b/i.test(strip(l)) && !/t(?:elegram)?\.me\/|https?:\/\/|@\w{4,}/i.test(l) && !/^#/.test(l) && !/ulash|obuna|kanal(imiz|ga)|подпис|поделит/i.test(l))
    .join('\n');
  const ym = (rest.find(l => /yil|year|год/i.test(l)) || '').match(/\b(19[2-9]\d|20[0-4]\d)\b/) || desc.match(/\b(19[2-9]\d|20[0-4]\d)\b/);
  return { title: clean(base, 90), part, desc: clean(desc, 700), year: ym ? Number(ym[1]) : 0 };
}

// ---- Afishani avtomatik topish: uz→en tarjima (MyMemory) + Vikipediya infobox rasmi ----
const UA = { 'user-agent': 'ONEbot/1.0 (https://playrell.vercel.app)' };
const jget = (url, ms = 5000) => fetch(url, { headers: UA, signal: AbortSignal.timeout(ms) }).then(r => r.ok ? r.json() : null).catch(() => null);
async function toEnglish(t) {
  const j = await jget('https://api.mymemory.translated.net/get?langpair=uz|en&q=' + encodeURIComponent(t), 4000);
  const x = j && j.responseData && j.responseData.translatedText;
  return x && !/MYMEMORY|QUERY LENGTH/i.test(x) ? String(x).trim() : '';
}
async function wikiPoster(lang, query, year) {
  const W = `https://${lang}.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&`;
  const sr = await jget(W + 'action=query&list=search&srlimit=6&srprop=snippet&srsearch=' + encodeURIComponent(query));
  const hits = (sr && sr.query && sr.query.search) || [];
  const film = lang === 'ru' ? /фильм|сериал|мульт/i : /film|movie|series|miniseries|animated/i;
  const ok = h => film.test(h.title + ' ' + h.snippet) && (!year || (h.title + ' ' + h.snippet).includes(String(year)));
  const pick = hits.filter(ok).slice(0, 2);
  for (const h of pick) {
    const pg = await jget(W + 'action=query&prop=revisions&rvprop=content&rvslots=main&rvsection=0&titles=' + encodeURIComponent(h.title));
    const wt = pg && pg.query && pg.query.pages && pg.query.pages[0] && pg.query.pages[0].revisions && pg.query.pages[0].revisions[0].slots.main.content || '';
    const im = wt.match(/\|\s*(?:image|poster|Постер|Изображение)\s*=\s*(?:\[\[)?(?:File:|Файл:|Image:)?([^\n|\]<]+\.(?:jpe?g|png|webp|gif))/i);
    if (!im) continue;
    const ii = await jget(W + 'action=query&prop=imageinfo&iiprop=url&iiurlwidth=600&titles=' + encodeURIComponent('File:' + im[1].trim()));
    const inf = ii && ii.query && ii.query.pages && ii.query.pages[0] && ii.query.pages[0].imageinfo && ii.query.pages[0].imageinfo[0];
    const url = inf && (inf.thumburl || inf.url);
    if (url && /^https:\/\/upload\.wikimedia\.org\//.test(url)) return url.split('?')[0];
  }
  return '';
}
async function findPoster(title, year) {
  const y = year ? ' ' + year : '';
  const en = await toEnglish(title);
  for (const [lang, q] of [['en', en && `${en}${y} film`], ['en', `${title}${y} film`], ['ru', en && `${en}${y} фильм`]]) {
    if (!q) continue;
    let q2 = q;
    if (lang === 'ru') { const j = await jget('https://api.mymemory.translated.net/get?langpair=uz|ru&q=' + encodeURIComponent(title), 4000); const r = j && j.responseData && j.responseData.translatedText; if (!r) continue; q2 = `${r}${y} фильм`; }
    const u = await wikiPoster(lang, q2, year);
    if (u) return u;
  }
  return '';
}
async function autoPoster(title) {
  try {
    const { cat } = await read(true);
    const it = cat && cat.items[keyOf(title)];
    if (!it || it.poster || it.ext || (it.extTry && Date.now() - it.extTry < 864e5)) return '';
    const url = await Promise.race([findPoster(it.title, it.year || 0), new Promise(r => setTimeout(() => r(''), 7000))]);
    await mutate(c => { const x = c.items[keyOf(title)]; if (!x) return false; x.extTry = Date.now(); if (url && !x.poster) x.ext = url; return true; });
    return url;
  } catch (e) { console.error('poster', e && e.message); return ''; }
}

const keyOf = t => String(t).toLocaleLowerCase('uz').normalize('NFKC').replace(/[‘’ʻʼ`'"«»“”]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function detach(cat, id) {
  let changed = false;
  for (const [k, it] of Object.entries(cat.items)) {
    for (const [n, pid] of Object.entries(it.parts || {})) if (pid === id) { delete it.parts[n]; changed = true; }
    if (it.posterPost === id) { it.poster = null; it.posterPost = null; changed = true; }
    if (!Object.keys(it.parts || {}).length && !it.poster) { delete cat.items[k]; changed = true; }
  }
  return changed;
}
function item(cat, title) {
  const k = keyOf(title);
  if (!k) return null;
  if (!cat.items[k]) {
    if (Object.keys(cat.items).length >= MAX_ITEMS) {
      const old = Object.entries(cat.items).sort((a, b) => (a[1].t || 0) - (b[1].t || 0))[0];
      if (old) delete cat.items[old[0]];
    }
    cat.seq = (cat.seq || 0) + 1;
    cat.items[k] = { u: cat.seq, title, desc: '', poster: null, posterPost: null, thumb: null, parts: {}, t: Date.now() };
  }
  return cat.items[k];
}
// Kanal posti: video (kino) yoki rasm (afisha). Qaytaradi: {title, kind} yoki {fail}.
const VID_EXT = /\.(mp4|mkv|avi|mov|webm|m4v|3gp|ts|flv|wmv)$/i;
function logPost(cat, id, k, r) {
  cat.log = (cat.log || []).concat([{ id, k, r: String(r).slice(0, 60), t: Date.now() }]).slice(-25);
}
function addVideo(cat, id, cap, video) {
  detach(cat, id);
  const it = item(cat, cap.title);
  if (!it) return null;
  it.title = cap.title; it.t = Date.now();
  if (cap.desc) it.desc = cap.desc;
  if (cap.year) it.year = cap.year;
  let part = cap.part;
  if (cap.auto && Object.keys(it.parts).length) part = Math.max(...Object.keys(it.parts).map(Number)) + 1;
  it.parts[String(part)] = id;
  const th = video && (video.thumbnail || video.thumb);
  if (th && th.file_id) it.thumb = th.file_id;
  return { title: cap.title, part, kind: 'video' };
}
function applyPost(cat, post) {
  const id = post.message_id;
  const doc = post.document;
  const video = post.video || post.animation || (doc && (/^video\//.test(doc.mime_type || '') || VID_EXT.test(doc.file_name || '')) ? doc : null);
  const photo = Array.isArray(post.photo) && post.photo.length ? post.photo : null;
  const text = post.caption || post.text || '';
  let cap = parseCaption(text);
  const mg = post.media_group_id ? String(post.media_group_id) : '';
  cat.groups = cat.groups || {};
  if (video) {
    if (!cap && mg && cat.groups[mg]) cap = { ...cat.groups[mg], desc: '', part: 0, auto: true };
    if (!cap && post._fwd) { logPost(cat, id, 'video', 'forward: izohsiz'); return { fail: 'nocap', id }; }
    if (!cap) {                       // izohsiz video: keyingi matnli post (yoki reply) nomini beradi
      cat.pending = { id, thumb: (video.thumbnail || video.thumb || {}).file_id || null, mg, t: Date.now() };
      logPost(cat, id, 'video', 'izohsiz — nom kutilmoqda');
      return { fail: 'nocap', id };
    }
    if (mg) { cat.groups[mg] = { title: cap.title, year: cap.year || 0, t: Date.now() }; const ks = Object.keys(cat.groups); if (ks.length > 40) delete cat.groups[ks[0]]; }
    const out = addVideo(cat, id, cap, video);
    logPost(cat, id, 'video', out ? 'ok: ' + out.title : 'nom yo‘q');
    if (cat.pending && cat.pending.mg && cat.pending.mg === mg) { addVideo(cat, cat.pending.id, { ...cap, part: 0, auto: true }, null); cat.pending = null; }
    return out || { fail: 'notitle', id };
  }
  if (photo) {
    if (!cap) { logPost(cat, id, 'photo', 'izohsiz rasm'); return { fail: 'nocap', id }; }
    detach(cat, id);
    const it = item(cat, cap.title);
    if (!it) return { fail: 'notitle', id };
    const best = photo.filter(p => (p.width || 0) <= 1280).pop() || photo[photo.length - 1];
    it.poster = best.file_id; it.posterPost = id; it.ext = null;
    if (cap.desc && !it.desc) it.desc = cap.desc;
    logPost(cat, id, 'photo', 'afisha: ' + cap.title);
    return { title: cap.title, kind: 'poster' };
  }
  if (post.text && cap) {               // matnli post: oldingi izohsiz videoga nom beradi
    const rv = post.reply_to_message && (post.reply_to_message.video || post.reply_to_message.document) ? post.reply_to_message.message_id : 0;
    const pend = cat.pending && Date.now() - cat.pending.t < 30 * 60e3 ? cat.pending : null;
    const vid = rv || (pend && pend.id);
    if (vid && (rv || LABEL_RE.test(String(post.text).split('\n').map(l => l.replace(/^[^\p{L}\p{N}]+/u, '')).find(l => l.trim()) || '') || /yil|janr|davlat/i.test(post.text))) {
      const out = addVideo(cat, vid, cap, pend && pend.id === vid && pend.thumb ? { thumbnail: { file_id: pend.thumb } } : null);
      if (pend && pend.id === vid) cat.pending = null;
      logPost(cat, id, 'text', out ? `ok: ${out.title} → ${vid}` : 'nom yo‘q');
      return out ? { ...out, code: vid } : { fail: 'notitle', id };
    }
    return null;
  }
  return null;
}
function publicList(cat) {
  if (!cat) return [];
  return Object.values(cat.items)
    .filter(it => Object.keys(it.parts || {}).length)
    .sort((a, b) => (b.t || 0) - (a.t || 0))
    .map(it => ({
      u: it.u, title: it.title, desc: String(it.desc || '').split('\n').filter(l => !/t(?:elegram)?\.me\/|https?:\/\/|@\w{4,}/i.test(l) && !/ulash|obuna|kanal(imiz|ga)|подпис|поделит/i.test(l)).join('\n'),
      parts: Object.entries(it.parts).map(([n, id]) => [Number(n), id]).sort((a, b) => a[0] - b[0]),
      img: (it.poster || it.ext || it.thumb) ? String(it.poster || it.ext || it.thumb).slice(-10).replace(/[^A-Za-z0-9_.-]/g, '') : null,
      poster: !!(it.poster || it.ext)
    }));
}
const store = { read, mutate, applyPost, detach, publicList, parseCaption, autoPoster, findPoster };

const SITE = 'https://playrell.vercel.app/';
const NEWS = '@onegame_news';                 // majburiy obuna kanali (bot admin bo'lishi kerak)
const NEWS_URL = 'https://t.me/onegame_news';
const KINO = '-1005623075213';                // kino kanali (bot admin bo'lishi kerak); kod = post raqami
const HOOK = 'https://playrell.vercel.app/api/bot';
const KINO_PAGE = SITE + '#kino';

const ICONS = { start: '5199918773578016345', movies: '5415804265329360557', channel: '5415999505952705793', check: '5325536405093384220' };
const LABEL = { start: 'Boshlash', mafia: 'Mafia', mars: 'Mars', movies: 'Kinolar' };
const EMOJI = { start: '🚀', mafia: '🕵️', mars: '🪐', movies: '🎬', channel: '📢', check: '✅' };
const URLS = { start: SITE, mafia: SITE + 'mafia-lobby/index.html', mars: SITE + 'mars/' };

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
  return { keyboard: [[btn('start', {}, p)], [btn('mafia', {}, p), btn('mars', {}, p)], [btn('movies', {}, p, 'success')]], resize_keyboard: true, is_persistent: true };
}
function openButtons(p) {
  return { inline_keyboard: [
    [btn('start', { text: 'ONE’ni ochish', web_app: { url: URLS.start } }, p)],
    [btn('mafia', { web_app: { url: URLS.mafia } }, p), btn('mars', { web_app: { url: URLS.mars } }, p)],
    [btn('movies', { text: 'Kinolar', callback_data: 'kino' }, p, 'success')]
  ] };
}
function subKeyboard(code, p) {
  return { inline_keyboard: [
    [btn('channel', { text: 'Kanalga obuna bo‘lish', url: NEWS_URL }, p)],
    [btn('check', { text: 'Tekshirish', callback_data: 'check:' + (code || '') }, p, 'success')]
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

async function access(chat, user, code) {
  const ok = await isMember(user);
  if (ok === null) { await send(chat, 'Obunani hozir tekshirib bo‘lmadi. Birozdan keyin qayta urinib ko‘ring.'); return false; }
  if (!ok) {
    await send(chat, '👋 ONE’ga xush kelibsiz!\n\nBotdan foydalanish uchun kanalimizga obuna bo‘ling va «Tekshirish» tugmasini bosing.', p => subKeyboard(code, p));
    return false;
  }
  return true;
}

const calls = new Map();
function limited(chat) {
  const t = Date.now();
  for (const [id, a] of calls) if (!a.some(x => x > t - 60000)) calls.delete(id);
  const a = (calls.get(chat) || []).filter(x => x > t - 60000);
  if (a.length >= 8) return true;
  a.push(t); calls.set(chat, a); return false;
}

async function deliver(chat, code) {
  const id = Number(code);
  if (!Number.isSafeInteger(id) || id < 1 || id > 999999) { await send(chat, 'Kod noto‘g‘ri. Faqat raqam yuboring, masalan: 12'); return; }
  if (limited(chat)) { await send(chat, 'So‘rovlar ko‘p. Bir daqiqa kutib, qayta urinib ko‘ring.'); return; }
  try { await api('copyMessage', { chat_id: chat, from_chat_id: KINO, message_id: id }); }
  catch (e) {
    if (e.code === 400) {
      await send(chat, `❌ ${id}-kodda kino topilmadi. Kodni tekshirib qayta yuboring.`);
      if (/not found|message_id_invalid|MESSAGE_ID_INVALID/i.test(e.desc)) { try { await store.mutate(c => store.detach(c, id)); } catch {} }
    }
    else await send(chat, 'Kechirasiz, hozir kinoni yuborib bo‘lmadi. Keyinroq urinib ko‘ring.');
  }
}

const KINO_TEXT = '🎬 Kino kodini yuboring yoki saytdagi katalogdan tanlang.\n\nKodlar kanalimizda e’lon qilinadi: ' + NEWS_URL + '\nMasalan: 12';
const kinoButtons = p => ({ inline_keyboard: [[btn('movies', { text: 'Kinolar katalogi', web_app: { url: KINO_PAGE } }, p, 'success')]] });

function parseStart(text) {
  const m = text.trim().match(/^\/start(?:@[A-Za-z0-9_]+)?(?:\s+([A-Za-z0-9_-]{1,64}))?$/);
  if (!m) return null;
  const raw = m[1] || '';
  const num = raw.match(/^(?:film_|kino_)?(\d{1,6})$/);
  return { code: num ? num[1] : null };
}

function isKino(chat) { return chat && String(chat.id) === KINO; }
async function kinoPost(post) {
  const text = (post.text || '').trim();
  const del = text.match(/^#o(?:ch|')?ir\s+([\d\s,]+)$/i);
  if (del) {
    const ids = del[1].split(/[\s,]+/).map(Number).filter(n => Number.isSafeInteger(n) && n > 0).slice(0, 50);
    await store.mutate(c => ids.map(id => store.detach(c, id)).some(Boolean));
    try { await api('deleteMessage', { chat_id: post.chat.id, message_id: post.message_id }); } catch {}
    return;
  }
  const { out } = await store.mutate(c => store.applyPost(c, post));
  if (out && out.kind === 'video') await store.autoPoster(out.title);
}
async function isKinoAdmin(user_id) {
  try { const m = await api('getChatMember', { chat_id: KINO, user_id }); return m.status === 'creator' || m.status === 'administrator'; } catch { return false; }
}
async function handle(u) {
  const cp = u.channel_post || u.edited_channel_post;
  if (cp) { if (isKino(cp.chat)) await kinoPost(cp); return; }
  const fw = u.message;
  const fo = fw && fw.forward_origin;
  if (fw && fw.chat?.type === 'private' && fo && fo.type === 'channel' && isKino(fo.chat) && Number.isSafeInteger(fo.message_id)) {
    if (!await isKinoAdmin(fw.from.id)) { await send(fw.chat.id, 'Bu funksiya faqat kino kanali adminlari uchun.'); return; }
    const { out } = await store.mutate(c => store.applyPost(c, { ...fw, message_id: fo.message_id, _fwd: true }));
    const okk = out && !out.fail;
    const auto = okk && out.kind === 'video' ? await store.autoPoster(out.title) : '';
    await send(fw.chat.id, okk ? `✅ Saytga qo‘shildi: ${out.title}${out.kind === 'poster' ? ' (afisha)' : out.part ? ` — ${out.part}-qism` : ''}\nKod: ${out.code || fo.message_id}${auto ? '\n🖼 Afisha avtomatik topildi.' : ''}` : (out && out.fail === 'nocap' ? '⚠️ Bu postda izoh (kino nomi) yo‘q. Kanalda shu videoga izoh qo‘shing (Tahrirlash → «🎥 Nomi: ...»), so‘ng qayta forward qiling.' : '⚠️ Qo‘shilmadi: postda video/rasm va izoh (kino nomi) bo‘lishi kerak.'));
    return;
  }
  const cb = u.callback_query;
  if (cb) {
    const chat = cb.message?.chat?.id;
    if (cb.message?.chat?.type !== 'private' || !Number.isSafeInteger(chat) || cb.from?.id !== chat || typeof cb.data !== 'string') return;
    try { await api('answerCallbackQuery', { callback_query_id: cb.id }); } catch {}
    if (cb.data === 'kino') { if (await access(chat, cb.from.id, null)) await send(chat, KINO_TEXT, kinoButtons); return; }
    const m = cb.data.match(/^check:(\d{0,6})$/); if (!m) return;
    if (!await access(chat, cb.from.id, m[1] || null)) return;
    await send(chat, '✅ Obuna tasdiqlandi! Pastdagi menyudan foydalaning.', menu);
    if (m[1]) await deliver(chat, m[1]);
    return;
  }
  const msg = u.message;
  if (!msg || msg.chat?.type !== 'private' || !Number.isSafeInteger(msg.chat.id) || msg.from?.id !== msg.chat.id || typeof msg.text !== 'string') return;
  const chat = msg.chat.id, text = msg.text.trim();
  const st = parseStart(text);
  const key = Object.keys(LABEL).find(k => text === LABEL[k] || text === `${EMOJI[k]} ${LABEL[k]}`);
  const code = /^\d{1,6}$/.test(text) ? text : null;
  if (!st && !key && !code) { await send(chat, 'Pastdagi menyudan tanlang yoki kino kodini yuboring.', menu); return; }
  if (!await access(chat, msg.from.id, st?.code || code)) return;
  if (st) {
    await send(chat, '👋 ONE’ga xush kelibsiz! O‘yinlar va kinolar shu yerda.\n\nPastdagi menyudan tanlang 👇', menu);
    if (st.code) await deliver(chat, st.code);
    return;
  }
  if (code) { await deliver(chat, code); return; }
  if (key === 'movies') { await send(chat, KINO_TEXT, kinoButtons); return; }
  const titles = { start: '🚀 ONE platformasini oching:', mafia: '🕵️ Mafia — do‘stlar bilan onlayn o‘ynang:', mars: '🪐 ONE MARS — umumiy 3D Mars shahri:' };
  await send(chat, titles[key], p => ({ inline_keyboard: [[btn(key, { text: key === 'start' ? 'ONE’ni ochish' : `${LABEL[key]}ni ochish`, web_app: { url: URLS[key] } }, p)]] }));
}

async function setup() {
  const out = {};
  const me = await api('getMe'); out.bot = '@' + me.username;
  await api('setWebhook', { url: HOOK, secret_token: secret(), allowed_updates: ['message', 'callback_query', 'channel_post', 'edited_channel_post'], max_connections: 40 });
  out.webhook = 'ok';
  await api('setMyCommands', { commands: [{ command: 'start', description: 'Botni ishga tushirish' }] }); out.commands = 'ok';
  try { await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'ONE', web_app: { url: SITE } } }); out.menuButton = 'ok'; } catch (e) { out.menuButton = 'xato ' + e.code; }
  for (const [name, chat] of [['obuna_kanali', NEWS], ['kino_kanali', KINO]]) {
    try { const m = await api('getChatMember', { chat_id: chat, user_id: me.id }); out[name] = m.status === 'administrator' ? 'bot admin ✅' : 'bot admin emas ❌ (' + m.status + ')'; }
    catch (e) { out[name] = 'kanal topilmadi yoki bot qo‘shilmagan ❌ (' + e.code + ')'; }
  }
  return out;
}

module.exports = async (req, res) => {
  if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token())) { res.status(500).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN yo‘q' }); return; }
  if (req.method === 'GET' && req.query?.kino === 'log') {
    try { const { cat } = await store.read(true); res.status(200).json({ ok: true, log: (cat && cat.log) || [], pending: cat && cat.pending ? cat.pending.id : null, items: cat ? Object.keys(cat.items).length : 0 }); }
    catch (e) { res.status(500).json({ ok: false }); }
    return;
  }
  if (req.method === 'GET' && (req.query?.kino === 'list' || req.query?.img)) {
  try {
    const { cat } = await store.read();
    const img = req.query && req.query.img;
    if (img) {
      const u = Number(img);
      const it = cat && Object.values(cat.items).find(x => x.u === u);
      if (it && !it.poster && it.ext) {
        const f = await fetch(it.ext, { headers: UA, signal: AbortSignal.timeout(8000) });
        if (!f.ok) { res.status(404).end(); return; }
        res.setHeader('Content-Type', f.headers.get('content-type') || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=31536000, immutable');
        res.status(200).send(Buffer.from(await f.arrayBuffer()));
        return;
      }
      const fid = it && (it.poster || it.thumb);
      if (!fid || !token()) { res.status(404).end(); return; }
      const g = await fetch(`https://api.telegram.org/bot${token()}/getFile`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file_id: fid }), signal: AbortSignal.timeout(8000) }).then(r => r.json());
      if (!g.ok || !g.result || !g.result.file_path) { res.status(404).end(); return; }
      const f = await fetch(`https://api.telegram.org/file/bot${token()}/${g.result.file_path}`, { signal: AbortSignal.timeout(8000) });
      if (!f.ok) { res.status(404).end(); return; }
      const buf = Buffer.from(await f.arrayBuffer());
      res.setHeader('Content-Type', /\.png$/i.test(g.result.file_path) ? 'image/png' : /\.webp$/i.test(g.result.file_path) ? 'image/webp' : 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=31536000, immutable');
      res.status(200).send(buf);
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=60, stale-while-revalidate=300');
    res.status(200).json({ ok: true, items: store.publicList(cat) });
  } catch (e) { console.error('kino', e && e.message); res.status(500).json({ ok: false, error: String(e && e.message || e).replace(/Bearer\s+\S+/g, '').slice(0, 200) }); }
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
module.exports.store = store;

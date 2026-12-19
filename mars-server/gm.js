// ONE MAFIA · Guruh o‘yini — Telegram guruhida bot boshqaradigan Mafia.
// Oqim: Telegram → Vercel /api/bot (webhook) → imzolangan so‘rov → POST /gm/update (shu worker) → OneGroupMafia DO.
// Imzo: X-Sig = HMAC-SHA256(TELEGRAM_BOT_TOKEN, body) — tokenni bilmagan hech kim so‘rov yubora olmaydi.
// Holat DO SQLite’da, faza taymerlari DO alarm orqali. Rollar va qoidalar ONE MAFIA classic rejimi bilan bir xil.
import { Hub } from './hub.js';
const BOT = 'Onegameapp';
const MIN_PLAYERS = 5,
  MAX_PLAYERS = 20;
const TIMES = { reg: 120, night: 45, day: 60, vote: 45 }; // soniya
const TEAM = ['don', 'mafia'];
const TOWN = ['tinch', 'shifokor', 'komissar', 'tansoqchi', 'serjant'];
const ROLE = {
  don: { name: 'Don', ic: '🎩' },
  mafia: { name: 'Mafia', ic: '🔫' },
  shifokor: { name: 'Shifokor', ic: '💉' },
  komissar: { name: 'Komissar', ic: '🕵️' },
  tansoqchi: { name: 'Tansoqchi', ic: '🛡' },
  serjant: { name: 'Serjant', ic: '👮' },
  manyak: { name: 'Manyak', ic: '🔪' },
  tinch: { name: 'Tinch aholi', ic: '👨‍🌾' }
};
const ABOUT = {
  don: 'Mafia boshlig‘isiz. Har tunda jamoangiz bilan qurbonni tanlaysiz; ovozlar teng bo‘lsa, sizning tanlovingiz hal qiladi.',
  mafia: 'Har tunda jamoangiz bilan bitta odamni tanlaysiz. Maqsad — tinch aholidan ko‘p yoki teng bo‘lish.',
  shifokor: 'Har tunda bitta odamni davolaysiz (o‘zingizni ham bo‘ladi) — u o‘sha tunda o‘lmaydi.',
  komissar: 'Har tunda bitta odamni tekshirasiz yoki otasiz. Maqsad — mafiyani topish.',
  tansoqchi: 'Har tunda bitta odamni qo‘riqlaysiz — u o‘sha tunda o‘lmaydi.',
  serjant: 'Komissar yordamchisi: har tunda bitta odamning rolini tekshirasiz.',
  manyak: 'Yolg‘iz o‘ynaysiz: har tunda bitta odamni o‘ldirasiz. Oxirgi tirik qolsangiz yutasiz.',
  tinch: 'Tunda uxlaysiz. Kunduzi muhokamada mafiyani toping va ovoz bering.'
};
const NIGHT_ROLES = ['don', 'mafia', 'shifokor', 'komissar', 'tansoqchi', 'serjant', 'manyak'];

// ONE MAFIA classic taqsimoti (room_config.roster_list, mode=classic)
function roster(n) {
  const m = n < 10 ? 1 : 3;
  const roles = (m === 1 ? ['mafia'] : ['don', 'mafia', 'mafia']).concat(['shifokor', 'komissar']);
  if (n >= 7) roles.push('tansoqchi');
  if (n >= 8) roles.push('serjant');
  if (n >= 15) roles.push('manyak');
  while (roles.length < n) roles.push('tinch');
  return roles.slice(0, n);
}
function shuffle(a) {
  const r = new Uint32Array(a.length);
  crypto.getRandomValues(r);
  for (let i = a.length - 1; i > 0; i--) {
    const j = r[i] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const esc = s =>
  String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const clip = (s, n) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
const mention = p => `<a href="tg://user?id=${p.id}">${esc(p.name)}</a>`;
const roleTxt = r => `${ROLE[r].ic} ${ROLE[r].name}`;
const teamOf = r => (TEAM.includes(r) ? 'mafia' : r === 'manyak' ? 'manyak' : 'town');
const json = (o, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function sig(token, body) {
  const k = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(token),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return hex(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(body)));
}
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------- Worker kirish nuqtasi ----------
export async function handleGm(req, env) {
  const p = new URL(req.url).pathname;
  if (p === '/gm/health') return json({ service: 'one-group-mafia', ok: true, tg: !!env.TELEGRAM_BOT_TOKEN });
  if (p !== '/gm/update') return null;
  if (req.method !== 'POST') return json({ ok: false }, 405);
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) return json({ ok: false, error: 'config' }, 503);
  const body = await req.text();
  if (body.length > 64000) return json({ ok: false }, 413);
  const got = String(req.headers.get('X-Sig') || '');
  if (!same(got, await sig(token, body))) return json({ ok: false, error: 'sig' }, 401);
  const stub = env.GM.get(env.GM.idFromName('one-gm-1'));
  return stub.fetch('https://gm/update', { method: 'POST', body });
}

export class OneGroupMafia {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.scale = Number(env.GM_SCALE) > 0 ? Number(env.GM_SCALE) : 1; // faqat sinov uchun (lokal), productionda 1
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS gm_games(chat TEXT PRIMARY KEY, state TEXT NOT NULL, deadline INTEGER NOT NULL DEFAULT 0, flush_at INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL)'
    );
    this.sql.exec('CREATE TABLE IF NOT EXISTS gm_users(uid TEXT PRIMARY KEY, chat TEXT NOT NULL)');
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS gm_stats(chat TEXT NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(chat, uid))'
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS gm_rights(chat TEXT PRIMARY KEY, can_delete INTEGER NOT NULL, checked INTEGER NOT NULL)'
    );
    this.hubInit();
  }
  row(q, ...a) {
    return [...this.sql.exec(q, ...a)][0] || null;
  }
  load(chat) {
    const r = this.row('SELECT state FROM gm_games WHERE chat=?', String(chat));
    return r ? JSON.parse(r.state) : null;
  }
  save(g) {
    this.sql.exec(
      'INSERT INTO gm_games(chat, state, deadline, flush_at, updated) VALUES(?,?,?,?,?) ON CONFLICT(chat) DO UPDATE SET state=excluded.state, deadline=excluded.deadline, flush_at=excluded.flush_at, updated=excluded.updated',
      String(g.chat),
      JSON.stringify(g),
      g.deadline || 0,
      g.flushAt || 0,
      Date.now()
    );
  }
  drop(g) {
    this.sql.exec('DELETE FROM gm_games WHERE chat=?', String(g.chat));
    this.sql.exec('DELETE FROM gm_users WHERE chat=?', String(g.chat));
  }
  secs(k) {
    return Math.max(1, Math.round(TIMES[k] * this.scale));
  }
  async arm() {
    const r = this.row(
      'SELECT MIN(t) AS t FROM (SELECT deadline AS t FROM gm_games WHERE deadline>0 UNION ALL SELECT flush_at AS t FROM gm_games WHERE flush_at>0)'
    );
    const ts = [r?.t, this.hubNext()].filter(x => x > 0);
    if (ts.length) await this.ctx.storage.setAlarm(Math.max(Date.now() + 50, Math.min(...ts)));
    else await this.ctx.storage.deleteAlarm();
  }

  async tg(method, body) {
    const base = this.env.TG_API || 'https://api.telegram.org';
    try {
      const r = await fetch(`${base}/bot${this.env.TELEGRAM_BOT_TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const d = await r.json().catch(() => ({}));
      if (!d.ok) console.log('gm tg', method, d.error_code, d.description);
      return d.ok ? d.result || true : null;
    } catch (e) {
      console.log('gm tg err', method, String(e));
      return null;
    }
  }
  say(chat, text, markup) {
    return this.tg('sendMessage', {
      chat_id: chat,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(markup ? { reply_markup: markup } : {})
    });
  }
  edit(chat, id, text, markup) {
    if (!id) return null;
    return this.tg('editMessageText', {
      chat_id: chat,
      message_id: id,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: markup || { inline_keyboard: [] }
    });
  }
  answer(id, text, alert = false) {
    return this.tg('answerCallbackQuery', {
      callback_query_id: id,
      ...(text ? { text, show_alert: alert } : {})
    });
  }
  async isAdmin(chat, uid) {
    const m = await this.tg('getChatMember', { chat_id: chat, user_id: Number(uid) });
    return !!m && ['creator', 'administrator'].includes(m.status);
  }
  async canControl(g, uid) {
    return String(g.creator) === String(uid) || (await this.isAdmin(g.chat, uid));
  }
  async rights(chat) {
    const r = this.row('SELECT can_delete, checked FROM gm_rights WHERE chat=?', String(chat));
    if (r && Date.now() - r.checked < 600e3) return !!r.can_delete;
    const me = await this.tg('getMe', {});
    const m = me ? await this.tg('getChatMember', { chat_id: chat, user_id: me.id }) : null;
    const ok = !!m && m.status === 'administrator' && !!m.can_delete_messages;
    this.sql.exec(
      'INSERT INTO gm_rights(chat, can_delete, checked) VALUES(?,?,?) ON CONFLICT(chat) DO UPDATE SET can_delete=excluded.can_delete, checked=excluded.checked',
      String(chat),
      ok ? 1 : 0,
      Date.now()
    );
    return ok;
  }

  // ---------- kirish ----------
  async fetch(req) {
    let u;
    try {
      u = JSON.parse(await req.text());
    } catch {
      return json({ ok: false }, 400);
    }
    try {
      const r = await this.route(u);
      await this.arm();
      return json({ ok: true, ...(r || {}) });
    } catch (e) {
      console.log('gm', e?.stack || e);
      return json({ ok: false, error: 'server' }, 500);
    }
  }
  async route(u) {
    if (u.kind === 'join') {
      this.hubTouch(u.user, 'bot');
      return this.joinPrivate(u.user, u.chat);
    }
    if (u.kind === 'seen') return this.hubSeen(u);
    if (u.kind === 'private') return this.privateText(u.user, u.text);
    if (u.my_chat_member) return this.added(u.my_chat_member);
    if (u.callback_query && /^adm:/.test(String(u.callback_query.data || '')))
      return this.hubCallback(u.callback_query, u.admins);
    if (u.callback_query) return this.callback(u.callback_query);
    const m = u.message;
    if (!m || !['group', 'supergroup'].includes(m.chat?.type)) return { handled: false };
    const chat = String(m.chat.id);
    this.hubGroup(chat, m.chat.title);
    if (typeof m.text === 'string' && m.text.startsWith('/')) {
      const mm = /^\/([a-z_]+)(?:@([A-Za-z0-9_]+))?(?:\s|$)/i.exec(m.text);
      if (mm && (!mm[2] || mm[2].toLowerCase() === BOT.toLowerCase())) {
        const r = await this.command(mm[1].toLowerCase(), m, chat);
        if (r) return r;
      }
    }
    return this.moderate(m, chat);
  }
  async added(cm) {
    const st = cm.new_chat_member?.status,
      old = cm.old_chat_member?.status;
    if (!['group', 'supergroup'].includes(cm.chat?.type)) return {};
    const chat = String(cm.chat.id);
    this.hubGroup(chat, cm.chat.title, ['member', 'administrator', 'restricted'].includes(st) ? 1 : 0);
    if (['member', 'administrator'].includes(st) && ['left', 'kicked'].includes(old))
      await this.say(
        chat,
        '👋 Salom! Men <b>ONE</b> botiman.\n\n🕵️ Guruhda <b>Mafia</b> o‘ynash uchun /mafia buyrug‘ini yozing.\n\n' +
          'Yaxshi ishlashim uchun meni <b>admin</b> qiling (xabarlarni o‘chirish huquqi bilan) — shunda tunda va o‘lganlar yozgan xabarlarni o‘chiraman.\n\nQoidalar: /qoidalar'
      );
    if (['left', 'kicked'].includes(st)) {
      const g = this.load(chat);
      if (g) this.drop(g);
    }
    return {};
  }

  // ---------- guruh buyruqlari ----------
  async command(cmd, m, chat) {
    const uid = String(m.from?.id || '');
    const g = this.load(chat);
    if (['mafia', 'game', 'yangi', 'oyin'].includes(cmd)) {
      if (g) {
        await this.say(
          chat,
          g.phase === 'reg'
            ? '📝 Ro‘yxatga olish davom etmoqda — yuqoridagi xabardagi tugmani bosing.'
            : '🎲 Guruhda o‘yin ketmoqda. Tugashini kuting yoki admin /bekor qilsin.'
        );
        return { handled: true };
      }
      return this.create(chat, m);
    }
    if (['qoidalar', 'rules'].includes(cmd)) {
      await this.say(chat, this.rulesText());
      return { handled: true };
    }
    if (['reyting', 'top'].includes(cmd)) {
      const rows = [
        ...this.sql.exec(
          'SELECT name, games, wins FROM gm_stats WHERE chat=? ORDER BY wins DESC, games ASC LIMIT 10',
          chat
        )
      ];
      await this.say(
        chat,
        rows.length
          ? '🏆 <b>Guruh reytingi</b> (g‘alabalar)\n\n' +
              rows.map((r, i) => `${i + 1}. ${esc(r.name)} — ${r.wins} / ${r.games}`).join('\n')
          : 'Hali bu guruhda tugagan o‘yin yo‘q. /mafia bilan boshlang!'
      );
      return { handled: true };
    }
    if (!g) {
      if (['boshlash', 'bekor', 'stop', 'uzaytir', 'ovoz', 'chiqish'].includes(cmd)) {
        await this.say(chat, 'Hozir o‘yin yo‘q. Yangi o‘yin: /mafia');
        return { handled: true };
      }
      return null;
    }
    if (cmd === 'chiqish' && g.phase === 'reg') {
      const i = g.players.findIndex(p => p.id === uid);
      if (i >= 0) {
        g.players.splice(i, 1);
        g.players.forEach((p, k) => (p.idx = k));
        this.sql.exec('DELETE FROM gm_users WHERE uid=?', uid);
        this.save(g);
        await this.regRefresh(g);
      }
      return { handled: true };
    }
    if (['boshlash', 'bekor', 'stop', 'uzaytir', 'ovoz'].includes(cmd)) {
      if (!(await this.canControl(g, uid))) {
        await this.say(chat, 'Bu buyruq faqat o‘yinni boshlagan odam yoki guruh admini uchun.');
        return { handled: true };
      }
      if (cmd === 'bekor' || cmd === 'stop') return this.cancel(g, 'admin');
      if (cmd === 'boshlash') {
        if (g.phase !== 'reg') return { handled: true };
        return this.start(g, true);
      }
      if (cmd === 'uzaytir' && g.phase === 'reg') {
        g.deadline = Math.min(g.deadline + this.secs('reg') * 500, Date.now() + this.secs('reg') * 1000 * 3);
        this.save(g);
        await this.regRefresh(g);
        await this.say(chat, '⏳ Ro‘yxatga olish uzaytirildi.');
        return { handled: true };
      }
      if (cmd === 'ovoz' && g.phase === 'day') {
        await this.toVote(g);
        return { handled: true };
      }
      return { handled: true };
    }
    return null;
  }
  rulesText() {
    return (
      '📜 <b>Mafia qoidalari</b>\n\n' +
      `• ${MIN_PLAYERS}–${MAX_PLAYERS} o‘yinchi. Qo‘shilish uchun ro‘yxat xabaridagi tugma bosiladi va botda «Start» bosiladi (rol shaxsiy xabarda keladi).\n` +
      '• 🌙 <b>Tun</b>: rollar bot bilan shaxsiy chatda harakat qiladi. Mafia bir-biriga botda yozishi mumkin.\n' +
      '• ☀️ <b>Kun</b>: kim o‘lgani e’lon qilinadi, guruhda muhokama.\n' +
      '• 🗳 <b>Ovoz</b>: eng ko‘p ovoz olgan o‘yindan chiqadi, teng bo‘lsa hech kim.\n\n' +
      '<b>Rollar</b>\n' +
      Object.keys(ROLE)
        .map(r => `${roleTxt(r)} — ${ABOUT[r]}`)
        .join('\n') +
      '\n\n<b>G‘alaba</b>: tinch aholi — mafia va manyak qolmasa; mafia — soni qolganlardan kam bo‘lmasa; manyak — yolg‘iz qolsa.\n\n' +
      'Buyruqlar: /mafia — yangi o‘yin, /boshlash — darhol boshlash, /uzaytir — vaqtni uzaytirish, /ovoz — ovozga o‘tish, /bekor — bekor qilish, /chiqish — ro‘yxatdan chiqish, /reyting — guruh reytingi.'
    );
  }

  // ---------- ro‘yxatga olish ----------
  regText(g) {
    const left = Math.max(0, Math.round((g.deadline - Date.now()) / 1000));
    return (
      '🕵️ <b>ONE MAFIA — ro‘yxatga olish</b>\n\n' +
      `Qo‘shilish uchun pastdagi tugmani bosing va botda «Start»ni bosing.\n\n` +
      `👥 <b>O‘yinchilar (${g.players.length}/${MAX_PLAYERS})</b>:\n` +
      (g.players.length
        ? g.players.map((p, i) => `${i + 1}. ${mention(p)}`).join('\n')
        : '— hali hech kim yo‘q') +
      `\n\n⏳ Taxminan ${left} soniyadan keyin boshlanadi (kamida ${MIN_PLAYERS} kishi kerak).`
    );
  }
  regKeyboard(g) {
    return {
      inline_keyboard: [
        [{ text: '✅ Qo‘shilish', url: `https://t.me/${BOT}?start=gm_${g.chat}` }],
        [
          { text: '▶️ Boshlash', callback_data: `gm:${g.chat}:0:start` },
          { text: '✖️ Bekor qilish', callback_data: `gm:${g.chat}:0:cancel` }
        ]
      ]
    };
  }
  async create(chat, m) {
    const g = {
      chat,
      title: clip(m.chat.title, 60),
      phase: 'reg',
      round: 0,
      creator: String(m.from?.id || ''),
      players: [],
      choices: {},
      votes: {},
      deadline: Date.now() + this.secs('reg') * 1000,
      flushAt: 0,
      created: Date.now(),
      log: []
    };
    this.save(g);
    const sent = await this.say(chat, this.regText(g), this.regKeyboard(g));
    const g2 = this.load(chat);
    if (g2 && sent?.message_id) {
      g2.regMsg = sent.message_id;
      this.save(g2);
      this.tg('pinChatMessage', { chat_id: chat, message_id: sent.message_id, disable_notification: true });
    }
    return { handled: true };
  }
  async regRefresh(g) {
    if (g.phase !== 'reg') return;
    await this.edit(g.chat, g.regMsg, this.regText(g), this.regKeyboard(g));
  }
  async joinPrivate(user, chat) {
    chat = String(chat || '');
    const uid = String(user?.id || '');
    if (!/^-?\d{5,20}$/.test(chat) || !/^\d{1,16}$/.test(uid)) return { text: 'Havola noto‘g‘ri.' };
    const g = this.load(chat);
    if (!g || g.phase !== 'reg')
      return {
        text: '⌛ Bu o‘yinda ro‘yxatga olish tugagan yoki o‘yin topilmadi. Guruhda /mafia yozib yangi o‘yin boshlang.'
      };
    if (g.players.some(p => p.id === uid))
      return { text: `✅ Siz allaqachon «${g.title || 'guruh'}» o‘yinidasiz. Boshlanishini kuting.` };
    const other = this.row('SELECT chat FROM gm_users WHERE uid=?', uid);
    if (other && other.chat !== chat && this.load(other.chat))
      return { text: '⚠️ Siz boshqa guruhdagi o‘yinda qatnashyapsiz. Avval o‘sha o‘yin tugasin.' };
    if (g.players.length >= MAX_PLAYERS) return { text: '😔 O‘yin to‘ldi (20 kishi).' };
    const name = clip([user.first_name, user.last_name].filter(Boolean).join(' '), 32) || 'O‘yinchi';
    g.players.push({
      id: uid,
      name,
      username: clip(user.username, 32),
      idx: g.players.length,
      alive: true,
      role: ''
    });
    this.sql.exec(
      'INSERT INTO gm_users(uid, chat) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET chat=excluded.chat',
      uid,
      chat
    );
    this.save(g);
    await this.regRefresh(g);
    if (g.players.length === MAX_PLAYERS) await this.start(this.load(chat), true);
    return {
      text: `✅ Siz «${g.title || 'guruh'}» guruhidagi Mafia o‘yiniga qo‘shildingiz!\n\nO‘yin boshlanganda rolingiz shu yerga keladi. Botni o‘chirmang.`
    };
  }

  // ---------- o‘yin boshlanishi ----------
  async start(g, manual) {
    if (!g || g.phase !== 'reg') return { handled: true };
    if (g.players.length < MIN_PLAYERS) {
      if (manual) {
        await this.say(g.chat, `Kamida ${MIN_PLAYERS} o‘yinchi kerak. Hozir: ${g.players.length}.`);
        return { handled: true };
      }
      return this.cancel(g, 'few');
    }
    const roles = shuffle(roster(g.players.length));
    shuffle(g.players);
    g.players.forEach((p, i) => {
      p.idx = i;
      p.role = roles[i];
      p.alive = true;
    });
    g.phase = 'night';
    g.round = 0;
    g.started = Date.now();
    this.save(g);
    if (g.regMsg) {
      await this.edit(
        g.chat,
        g.regMsg,
        `🕵️ <b>ONE MAFIA</b> — o‘yin boshlandi!\n👥 ${g.players.length} o‘yinchi: ${g.players.map(mention).join(', ')}`
      );
      this.tg('unpinChatMessage', { chat_id: g.chat, message_id: g.regMsg });
    }
    const counts = {};
    roles.forEach(r => (counts[r] = (counts[r] || 0) + 1));
    await this.say(
      g.chat,
      `🎲 <b>O‘yin boshlandi!</b>\n\nO‘yindagi rollar: ${Object.entries(counts)
        .map(([r, n]) => `${roleTxt(r)}${n > 1 ? ' ×' + n : ''}`)
        .join(', ')}\n\nRolingizni botdan bilib oling 👉 @${BOT}`
    );
    const fails = [];
    await Promise.all(
      g.players.map(async p => {
        const mates = TEAM.includes(p.role)
          ? g.players
              .filter(x => x !== p && TEAM.includes(x.role))
              .map(x => `${esc(x.name)} (${ROLE[x.role].name})`)
          : [];
        const ok = await this.say(
          p.id,
          `🎭 Sizning rolingiz: <b>${roleTxt(p.role)}</b>\n\n${ABOUT[p.role]}` +
            (mates.length
              ? `\n\n🤝 Jamoangiz: ${mates.join(', ')}\nTunda shu yerga yozgan xabaringiz jamoangizga yetkaziladi.`
              : '') +
            `\n\nGuruh: ${esc(g.title || '')}`
        );
        if (!ok) fails.push(p);
      })
    );
    if (fails.length)
      await this.say(
        g.chat,
        `⚠️ ${fails.map(mention).join(', ')} — botga xabar yetmadi. @${BOT} ni ochib «Start» bosing, aks holda tungi harakat qila olmaysiz.`
      );
    return this.toNight(this.load(g.chat));
  }
  async cancel(g, why) {
    this.drop(g);
    if (g.regMsg && g.phase === 'reg') {
      await this.edit(
        g.chat,
        g.regMsg,
        why === 'few'
          ? `😔 O‘yin boshlanmadi — kamida ${MIN_PLAYERS} o‘yinchi kerak edi (${g.players.length} kishi yozildi).`
          : '✖️ O‘yin bekor qilindi.'
      );
      this.tg('unpinChatMessage', { chat_id: g.chat, message_id: g.regMsg });
    }
    if (g.phase !== 'reg') await this.say(g.chat, '✖️ O‘yin bekor qilindi.' + this.rolesReveal(g));
    else if (why === 'few') await this.say(g.chat, `😔 O‘yinchilar yetarli emas. Yana urinish: /mafia`);
    return { handled: true };
  }

  // ---------- tun ----------
  alive(g) {
    return g.players.filter(p => p.alive);
  }
  targetsKb(g, me, kind, allowSelf) {
    const list = this.alive(g).filter(p => allowSelf || p.id !== me.id);
    const rows = [];
    for (let i = 0; i < list.length; i += 2)
      rows.push(
        list
          .slice(i, i + 2)
          .map(p => ({ text: p.name, callback_data: `gm:${g.chat}:${g.round}:${kind}:${p.idx}` }))
      );
    return { inline_keyboard: rows };
  }
  nightPrompt(g, p) {
    const r = p.role;
    if (r === 'komissar')
      return {
        text: `🌙 ${g.round + 1}-tun. 🕵️ Komissar, nima qilasiz?`,
        kb: {
          inline_keyboard: [
            [
              { text: '🔍 Tekshirish', callback_data: `gm:${g.chat}:${g.round}:m:i` },
              { text: '🔫 Otish', callback_data: `gm:${g.chat}:${g.round}:m:s` }
            ]
          ]
        }
      };
    const q = {
      don: 'Kimni o‘ldiramiz?',
      mafia: 'Kimni o‘ldiramiz?',
      shifokor: 'Kimni davolaysiz?',
      tansoqchi: 'Kimni qo‘riqlaysiz?',
      serjant: 'Kimni tekshirasiz?',
      manyak: 'Kimni o‘ldirasiz?'
    }[r];
    const self = r === 'shifokor';
    return { text: `🌙 ${g.round + 1}-tun. ${roleTxt(r)}: ${q}`, kb: this.targetsKb(g, p, 'n', self) };
  }
  async toNight(g) {
    g.phase = 'night';
    g.choices = {};
    g.votes = {};
    g.nightMsgs = {};
    g.deadline = Date.now() + this.secs('night') * 1000;
    this.save(g);
    await this.say(
      g.chat,
      `🌙 <b>${g.round + 1}-tun</b>\nShahar uxlaydi. Rollar botda harakat qilmoqda (${this.secs('night')} soniya).\n\n👥 Tiriklar: ${this.alive(
        g
      )
        .map(p => esc(p.name))
        .join(', ')}`
    );
    const actors = this.alive(g).filter(p => NIGHT_ROLES.includes(p.role));
    const sent = await Promise.all(
      actors.map(async p => {
        const pr = this.nightPrompt(g, p);
        const r = await this.say(p.id, pr.text, pr.kb);
        return [p.id, r?.message_id || 0];
      })
    );
    const g2 = this.load(g.chat);
    if (g2 && g2.phase === 'night' && g2.round === g.round) {
      g2.nightMsgs = Object.fromEntries(sent);
      this.save(g2);
    }
    return { handled: true };
  }
  nightDone(g) {
    return this.alive(g)
      .filter(p => NIGHT_ROLES.includes(p.role))
      .every(p => g.choices[p.id] && g.choices[p.id].t != null);
  }
  async resolveNight(g) {
    const alive = this.alive(g);
    const maf = alive.filter(p => TEAM.includes(p.role) && g.choices[p.id]);
    const cnt = {};
    maf.forEach(p => (cnt[g.choices[p.id].t] = (cnt[g.choices[p.id].t] || 0) + 1));
    let target = null;
    const best = Math.max(0, ...Object.values(cnt));
    const leaders = Object.keys(cnt).filter(k => cnt[k] === best && best > 0);
    if (leaders.length === 1) target = leaders[0];
    else if (leaders.length > 1) {
      const don = maf.find(p => p.role === 'don');
      if (don && leaders.includes(String(g.choices[don.id].t))) target = String(g.choices[don.id].t);
    }
    const attacks = [],
      protectedIdx = new Set(),
      info = [];
    if (target != null) attacks.push(Number(target));
    for (const a of alive) {
      const c = g.choices[a.id];
      if (!c || c.t == null) continue;
      const t = g.players[c.t];
      if (!t) continue;
      if (a.role === 'shifokor' || a.role === 'tansoqchi') protectedIdx.add(t.idx);
      else if (a.role === 'manyak' || (a.role === 'komissar' && c.mode === 's')) attacks.push(t.idx);
      else if (a.role === 'serjant' || (a.role === 'komissar' && c.mode === 'i'))
        info.push([a, `🔍 Tekshiruv: ${esc(t.name)} — <b>${roleTxt(t.role)}</b>.`]);
    }
    const dead = [];
    for (const idx of [...new Set(attacks)]) {
      const p = g.players[idx];
      if (p && p.alive && !protectedIdx.has(idx)) {
        p.alive = false;
        dead.push(p);
      }
    }
    g.choices = {};
    g.deadline = 0;
    this.save(g);
    await Promise.all(info.map(([a, t]) => this.say(a.id, t)));
    await this.say(
      g.chat,
      `☀️ <b>Tong otdi.</b>\n` +
        (dead.length
          ? dead.map(p => `💀 Tunda ${mention(p)} o‘ldirildi. U ${roleTxt(p.role)} edi.`).join('\n')
          : '🙌 Bu tun hech kim o‘lmadi.')
    );
    await Promise.all(
      dead.map(p =>
        this.say(p.id, '💀 Siz tunda o‘ldirildingiz. O‘yinni kuzatishingiz mumkin, lekin guruhda yozmang.')
      )
    );
    if (await this.checkEnd(this.load(g.chat))) return;
    return this.toDay(this.load(g.chat));
  }

  // ---------- kun va ovoz ----------
  async toDay(g) {
    g.phase = 'day';
    g.deadline = Date.now() + this.secs('day') * 1000;
    this.save(g);
    await this.say(
      g.chat,
      `💬 <b>Muhokama</b> — ${this.secs('day')} soniya.\nKim mafiyaga o‘xshaydi? Fikringizni yozing.\n\n👥 Tiriklar (${this.alive(g).length}): ${this.alive(
        g
      )
        .map(mention)
        .join(', ')}`
    );
    return { handled: true };
  }
  voteText(g) {
    const cnt = {};
    Object.values(g.votes).forEach(t => (cnt[t] = (cnt[t] || 0) + 1));
    const done = Object.keys(g.votes).length;
    return (
      `🗳 <b>Ovoz berish</b> — kimni o‘yindan chiqaramiz? (${this.secs('vote')} soniya)\n` +
      `Faqat tirik o‘yinchilar ovoz beradi. Ovozni o‘zgartirish mumkin.\n\n` +
      this.alive(g)
        .map(p => `${cnt[p.idx] ? '🔸' : '▫️'} ${esc(p.name)} — ${cnt[p.idx] || 0}`)
        .join('\n') +
      (cnt[-1] ? `\n🚫 O‘tkazib yuborish — ${cnt[-1]}` : '') +
      `\n\nOvoz berdi: ${done}/${this.alive(g).length}`
    );
  }
  voteKb(g) {
    const list = this.alive(g);
    const rows = [];
    for (let i = 0; i < list.length; i += 2)
      rows.push(
        list.slice(i, i + 2).map(p => ({ text: p.name, callback_data: `gm:${g.chat}:${g.round}:v:${p.idx}` }))
      );
    rows.push([{ text: '🚫 O‘tkazib yuborish', callback_data: `gm:${g.chat}:${g.round}:v:-1` }]);
    return { inline_keyboard: rows };
  }
  async toVote(g) {
    g.phase = 'vote';
    g.votes = {};
    g.deadline = Date.now() + this.secs('vote') * 1000;
    g.flushAt = 0;
    this.save(g);
    const sent = await this.say(g.chat, this.voteText(g), this.voteKb(g));
    const g2 = this.load(g.chat);
    if (g2 && g2.phase === 'vote' && sent?.message_id) {
      g2.voteMsg = sent.message_id;
      this.save(g2);
    }
    return { handled: true };
  }
  async resolveVote(g) {
    const cnt = {};
    for (const [uid, t] of Object.entries(g.votes)) {
      const v = g.players.find(p => p.id === uid);
      if (v && v.alive) cnt[t] = (cnt[t] || 0) + 1;
    }
    const best = Math.max(
      0,
      ...Object.entries(cnt)
        .filter(([k]) => k !== '-1')
        .map(([, v]) => v)
    );
    const leaders = Object.keys(cnt).filter(k => k !== '-1' && cnt[k] === best && best > 0);
    const skip = cnt[-1] || 0;
    let out = null;
    if (leaders.length === 1 && best > skip) out = g.players[Number(leaders[0])];
    g.deadline = 0;
    g.flushAt = 0;
    if (out) out.alive = false;
    const voteMsg = g.voteMsg;
    g.voteMsg = 0;
    this.save(g);
    if (voteMsg)
      await this.edit(
        g.chat,
        voteMsg,
        this.voteText({ ...g, phase: 'vote' }).replace(
          '🗳 <b>Ovoz berish</b>',
          '🗳 <b>Ovoz berish yakunlandi</b>'
        )
      );
    if (out) {
      await this.say(
        g.chat,
        `⚖️ Ko‘pchilik qarori bilan ${mention(out)} o‘yindan chiqarildi.\nU ${roleTxt(out.role)} edi.`
      );
      await this.say(out.id, '⚖️ Sizni ovoz bilan o‘yindan chiqarishdi. O‘yinni kuzatishingiz mumkin.');
    } else
      await this.say(
        g.chat,
        leaders.length > 1 ? '🤝 Ovozlar teng — hech kim chiqarilmadi.' : '🤷 Hech kim chiqarilmadi.'
      );
    const g2 = this.load(g.chat);
    if (await this.checkEnd(g2)) return;
    g2.round += 1;
    return this.toNight(g2);
  }

  // ---------- yakun ----------
  winner(g) {
    const alive = this.alive(g);
    const maf = alive.filter(p => TEAM.includes(p.role));
    const killer = alive.filter(p => p.role === 'manyak');
    if (!alive.length) return 'none';
    if (!maf.length && !killer.length) return 'town';
    if (killer.length && alive.length === 1) return 'manyak';
    if (maf.length && !killer.length && maf.length >= alive.length - maf.length) return 'mafia';
    return null;
  }
  rolesReveal(g) {
    if (!g.players.some(p => p.role)) return '';
    return (
      '\n\n🎭 <b>Rollar:</b>\n' +
      g.players.map(p => `${p.alive ? '🙂' : '💀'} ${esc(p.name)} — ${roleTxt(p.role)}`).join('\n')
    );
  }
  async checkEnd(g) {
    if (!g) return true;
    const w = this.winner(g);
    if (!w) return false;
    const title = {
      town: '🏆 <b>Tinch aholi g‘alaba qozondi!</b>',
      mafia: '🏆 <b>Mafia g‘alaba qozondi!</b>',
      manyak: '🏆 <b>Manyak g‘alaba qozondi!</b>',
      none: '🤷 <b>Hech kim yutmadi.</b>'
    }[w];
    for (const p of g.players) {
      const win = w !== 'none' && teamOf(p.role) === w ? 1 : 0;
      this.sql.exec(
        'INSERT INTO gm_stats(chat, uid, name, games, wins) VALUES(?,?,?,1,?) ON CONFLICT(chat, uid) DO UPDATE SET name=excluded.name, games=games+1, wins=wins+excluded.wins',
        String(g.chat),
        p.id,
        p.name,
        win
      );
    }
    this.drop(g);
    this.sql.exec(
      'INSERT INTO gm_log(chat, players, winner, ended) VALUES(?,?,?,?)',
      String(g.chat),
      g.players.length,
      w,
      Date.now()
    );
    const winners = g.players.filter(p => w !== 'none' && teamOf(p.role) === w);
    if (this.env.RUL) {
      // ONE coin (Sovg‘a ruletkasi): tugagan o‘yin uchun har ishtirokchiga +2 (kunlik chegara ruletka serverida)
      const stub = this.env.RUL.get(this.env.RUL.idFromName('one-rul-1'));
      const users = g.players.map(p => ({ id: p.id, name: p.name }));
      this.ctx.waitUntil(
        stub
          .fetch('https://rul/game', { method: 'POST', body: JSON.stringify({ src: 'gm', gid: `${g.chat}:${g.started}`, users }) })
          .catch(() => {})
      );
    }
    await this.say(
      g.chat,
      `${title}\n` +
        (winners.length ? `G‘oliblar: ${winners.map(mention).join(', ')}` : '') +
        this.rolesReveal(g) +
        '\n\nYana o‘ynaymizmi? /mafia · Reyting: /reyting'
    );
    return true;
  }

  // ---------- tugmalar ----------
  async callback(cb) {
    const m = /^gm:(-?\d{5,20}):(\d{1,3}):([a-z]+)(?::(-?\w{1,3}))?$/.exec(String(cb.data || ''));
    if (!m) return {};
    const [, chat, roundS, kind, arg] = m;
    const uid = String(cb.from?.id || '');
    const g = this.load(chat);
    if (!g) {
      await this.answer(cb.id, 'Bu o‘yin tugagan.');
      return {};
    }
    if (kind === 'start' || kind === 'cancel') {
      if (g.phase !== 'reg') return void (await this.answer(cb.id, 'O‘yin allaqachon boshlangan.'));
      if (!(await this.canControl(g, uid)))
        return void (await this.answer(cb.id, 'Faqat o‘yinni boshlagan odam yoki admin.', true));
      await this.answer(cb.id);
      if (kind === 'cancel') return this.cancel(g, 'admin');
      return this.start(g, true);
    }
    if (Number(roundS) !== g.round) return void (await this.answer(cb.id, 'Bu tugma eskirgan.'));
    const me = g.players.find(p => p.id === uid);
    if (!me) return void (await this.answer(cb.id, 'Siz bu o‘yinda qatnashmayapsiz.', true));
    if (!me.alive) return void (await this.answer(cb.id, 'Siz o‘yindan chiqqansiz.', true));

    if (kind === 'v') {
      if (g.phase !== 'vote') return void (await this.answer(cb.id, 'Ovoz berish tugagan.'));
      const t = Number(arg);
      if (t !== -1) {
        const tp = g.players[t];
        if (!tp || !tp.alive) return void (await this.answer(cb.id, 'Bu o‘yinchi o‘yinda emas.'));
        if (tp.id === uid) return void (await this.answer(cb.id, 'O‘zingizga ovoz bera olmaysiz.', true));
      }
      g.votes[uid] = t;
      const all = this.alive(g).every(p => g.votes[p.id] != null);
      if (!all && !g.flushAt) g.flushAt = Date.now() + 2500; // guruh xabarini tez-tez tahrirlamaslik uchun
      this.save(g);
      await this.answer(cb.id, t === -1 ? 'Siz o‘tkazib yubordingiz' : `Ovozingiz: ${g.players[t].name}`);
      if (all) return this.resolveVote(g);
      return {};
    }
    if (g.phase !== 'night') return void (await this.answer(cb.id, 'Hozir tun emas.'));
    if (!NIGHT_ROLES.includes(me.role)) return void (await this.answer(cb.id, 'Sizda tungi harakat yo‘q.'));
    if (kind === 'm') {
      if (me.role !== 'komissar' || !['i', 's'].includes(arg)) return void (await this.answer(cb.id));
      g.choices[uid] = { mode: arg, t: null };
      this.save(g);
      await this.answer(cb.id);
      await this.edit(
        uid,
        cb.message?.message_id,
        `🌙 ${g.round + 1}-tun. 🕵️ Komissar: ${arg === 'i' ? 'kimni tekshirasiz?' : 'kimni otasiz?'}`,
        this.targetsKb(g, me, 'n', false)
      );
      return {};
    }
    if (kind === 'n') {
      const t = g.players[Number(arg)];
      if (!t || !t.alive) return void (await this.answer(cb.id, 'Bu o‘yinchi o‘yinda emas.'));
      if (t.id === uid && me.role !== 'shifokor')
        return void (await this.answer(cb.id, 'O‘zingizni tanlay olmaysiz.', true));
      if (me.role === 'komissar' && !g.choices[uid]?.mode)
        return void (await this.answer(cb.id, 'Avval tekshirish yoki otishni tanlang.', true));
      if (g.choices[uid]?.t != null) return void (await this.answer(cb.id, 'Tanlov qilingan.'));
      g.choices[uid] = { ...(g.choices[uid] || {}), t: t.idx };
      const done = this.nightDone(g);
      this.save(g);
      await this.answer(cb.id, 'Qabul qilindi ✅');
      await this.edit(
        uid,
        cb.message?.message_id,
        `🌙 ${g.round + 1}-tun. Tanlovingiz: <b>${esc(t.name)}</b> ✅`
      );
      if (TEAM.includes(me.role)) {
        const mates = this.alive(g).filter(p => p !== me && TEAM.includes(p.role));
        await Promise.all(
          mates.map(p =>
            this.say(p.id, `🔫 ${esc(me.name)} (${ROLE[me.role].name}) tanladi: <b>${esc(t.name)}</b>`)
          )
        );
      }
      if (done) return this.resolveNight(this.load(chat));
      return {};
    }
    await this.answer(cb.id);
    return {};
  }

  // ---------- shaxsiy xabar (mafia chati) ----------
  async privateText(user, text) {
    const uid = String(user?.id || '');
    const r = this.row('SELECT chat FROM gm_users WHERE uid=?', uid);
    if (!r) return { handled: false };
    const g = this.load(r.chat);
    if (!g) return { handled: false };
    const me = g.players.find(p => p.id === uid);
    if (!me) return { handled: false };
    if (g.phase === 'reg')
      return { handled: true, text: '⏳ O‘yin hali boshlanmadi. Guruhdagi ro‘yxatni kuting.' };
    if (!me.alive) return { handled: true, text: '💀 Siz o‘yindan chiqqansiz — faqat kuzatishingiz mumkin.' };
    if (TEAM.includes(me.role) && g.phase === 'night') {
      const mates = this.alive(g).filter(p => p !== me && TEAM.includes(p.role));
      if (!mates.length) return { handled: true, text: 'Jamoangizda boshqa tirik a’zo yo‘q.' };
      const body = clip(text, 500);
      await Promise.all(mates.map(p => this.say(p.id, `🔫 <b>${esc(me.name)}</b>: ${esc(body)}`)));
      return { handled: true, text: '📨 Jamoangizga yuborildi.' };
    }
    return {
      handled: true,
      text: TEAM.includes(me.role)
        ? '🤫 Jamoa chati faqat tunda ishlaydi.'
        : `🎭 Siz ${roleTxt(me.role)} sifatida o‘yindasiz. Muhokama guruhda bo‘ladi.`
    };
  }

  // ---------- guruhda tartib (bot admin bo‘lsa) ----------
  async moderate(m, chat) {
    const g = this.load(chat);
    if (!g || g.phase === 'reg') return { handled: false };
    const uid = String(m.from?.id || '');
    const p = g.players.find(x => x.id === uid);
    if (!p) return { handled: false };
    const mute = !p.alive || g.phase === 'night';
    if (!mute) return { handled: false };
    if (await this.rights(chat)) await this.tg('deleteMessage', { chat_id: chat, message_id: m.message_id });
    return { handled: true };
  }

  // ---------- taymerlar ----------
  async alarm() {
    const now = Date.now();
    try {
      await this.hubStep();
    } catch (e) {
      console.log('hub step', e?.stack || e);
    }
    const due = [
      ...this.sql.exec(
        'SELECT chat FROM gm_games WHERE (deadline>0 AND deadline<=?) OR (flush_at>0 AND flush_at<=?)',
        now + 30,
        now + 30
      )
    ];
    for (const { chat } of due) {
      try {
        const g = this.load(chat);
        if (!g) continue;
        if (g.flushAt && g.flushAt <= now + 30 && g.phase === 'vote') {
          g.flushAt = 0;
          this.save(g);
          await this.edit(g.chat, g.voteMsg, this.voteText(g), this.voteKb(g));
        }
        const g2 = this.load(chat);
        if (!g2 || !g2.deadline || g2.deadline > now + 30) continue;
        if (g2.phase === 'reg') await this.start(g2, false);
        else if (g2.phase === 'night') await this.resolveNight(g2);
        else if (g2.phase === 'day') await this.toVote(g2);
        else if (g2.phase === 'vote') await this.resolveVote(g2);
      } catch (e) {
        console.log('gm alarm', chat, e?.stack || e);
      }
    }
    // 6 soatdan ortiq qotib qolgan o‘yinlarni tozalash
    for (const r of [...this.sql.exec('SELECT chat FROM gm_games WHERE updated<?', now - 6 * 3600e3)]) {
      const g = this.load(r.chat);
      if (g) this.drop(g);
    }
    await this.arm();
  }
}
Object.assign(OneGroupMafia.prototype, Hub);

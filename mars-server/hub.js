// ONE bot · Boshqaruv (faqat admin): foydalanuvchilar ro‘yxati, statistika, hammaga xabar yuborish.
// OneGroupMafia DO ichida ishlaydi (Object.assign bilan qo‘shiladi). So‘rovlar faqat imzolangan /gm/update orqali keladi.
// Admin: Vercel’dagi ADMIN_IDS (bo‘lsa) yoki birinchi marta @by_timur — keyin shu ID qulflanadi.
const OWNER_USERNAME = 'by_timur';
const ADMIN_LABEL = '⚙️ Boshqaruv';
const SITE = 'https://playrell.vercel.app/';
const BATCH = 25; // Telegram: ~30 xabar/soniya chegarasi
const GAP = 1100; // ms
const TZ = 5 * 3600e3; // Toshkent
const esc = s =>
  String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const clip = (s, n) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
const num = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const when = t => {
  if (!t) return '—';
  const d = new Date(t + TZ);
  const p = x => String(x).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
const LANGS = { uz: '🇺🇿 uz', ru: '🇷🇺 ru', en: '🇬🇧 en', tr: '🇹🇷 tr', kk: '🇰🇿 kk', tg: '🇹🇯 tg', ky: '🇰🇬 ky' };

export const Hub = {
  hubInit() {
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS bot_users(uid TEXT PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL DEFAULT '', lang TEXT NOT NULL DEFAULT '', first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, app_at INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0)"
    );
    this.sql.exec('CREATE INDEX IF NOT EXISTS bot_users_last ON bot_users(last_at)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS bot_users_first ON bot_users(first_at)');
    this.sql.exec(
      "CREATE TABLE IF NOT EXISTS bot_groups(chat TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', added_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1)"
    );
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS gm_log(id INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT NOT NULL, players INTEGER NOT NULL, winner TEXT NOT NULL, ended INTEGER NOT NULL)'
    );
    this.sql.exec('CREATE TABLE IF NOT EXISTS bot_kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    this.groupSeen = new Map();
  },
  kv(k, v) {
    if (v === undefined) {
      const r = this.row('SELECT v FROM bot_kv WHERE k=?', k);
      return r ? JSON.parse(r.v) : null;
    }
    if (v === null) this.sql.exec('DELETE FROM bot_kv WHERE k=?', k);
    else
      this.sql.exec(
        'INSERT INTO bot_kv(k, v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',
        k,
        JSON.stringify(v)
      );
    return v;
  },
  async tgRaw(method, body) {
    const base = this.env.TG_API || 'https://api.telegram.org';
    try {
      const r = await fetch(`${base}/bot${this.env.TELEGRAM_BOT_TOKEN}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      return await r.json().catch(() => ({ ok: false, error_code: r.status }));
    } catch (e) {
      return { ok: false, error_code: 0, description: String(e) };
    }
  },

  // ---------- kim admin ----------
  hubIsAdmin(user, admins) {
    const uid = String(user?.id || '');
    if (!uid) return false;
    const list = (Array.isArray(admins) ? admins : []).map(String).filter(x => /^\d{3,16}$/.test(x));
    if (list.length) return list.includes(uid);
    const locked = this.kv('admin_id');
    if (locked) return locked === uid;
    if (String(user.username || '').toLowerCase() === OWNER_USERNAME) {
      this.kv('admin_id', uid); // birinchi kirishda ID qulflanadi: username boshqaga o‘tsa ham panel ochilmaydi
      return true;
    }
    return false;
  },

  // ---------- foydalanuvchini qayd etish ----------
  hubTouch(user, src) {
    const uid = String(user?.id || '');
    if (!/^\d{1,16}$/.test(uid) || user.is_bot) return;
    const now = Date.now();
    const name = clip([user.first_name, user.last_name].filter(Boolean).join(' '), 64) || 'Foydalanuvchi';
    const app = src === 'app' ? now : 0;
    this.sql.exec(
      `INSERT INTO bot_users(uid, name, username, lang, first_at, last_at, app_at, blocked) VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(uid) DO UPDATE SET name=excluded.name, username=excluded.username, lang=CASE WHEN excluded.lang<>'' THEN excluded.lang ELSE lang END,
       last_at=excluded.last_at, app_at=MAX(app_at, excluded.app_at), blocked=CASE WHEN ?='bot' THEN 0 ELSE blocked END`,
      uid,
      name,
      clip(user.username, 32),
      clip(user.language_code, 8).slice(0, 2),
      now,
      now,
      app,
      0,
      src
    );
  },
  hubGroup(chat, title, active = 1) {
    const now = Date.now();
    const k = String(chat);
    if (active && this.groupSeen.get(k) > now - 3600e3) return;
    this.groupSeen.set(k, now);
    this.sql.exec(
      `INSERT INTO bot_groups(chat, title, added_at, seen_at, active) VALUES(?,?,?,?,?)
       ON CONFLICT(chat) DO UPDATE SET title=CASE WHEN excluded.title<>'' THEN excluded.title ELSE title END, seen_at=excluded.seen_at, active=excluded.active`,
      k,
      clip(title, 80),
      now,
      now,
      active ? 1 : 0
    );
  },

  // ---------- shaxsiy xabar (bot.js har xabarda chaqiradi) ----------
  // javob: { admin, handled, text }
  async hubSeen(u) {
    const user = u.user || {};
    const fresh = /^\d{1,16}$/.test(String(user.id || '')) && !this.row('SELECT 1 FROM bot_users WHERE uid=?', String(user.id));
    this.hubTouch(user, u.src === 'app' ? 'app' : 'bot');
    // Sovg‘a ruletkasi: /start r_<id> — faqat botga birinchi marta kirgan foydalanuvchi taklif hisoblanadi
    const ref = fresh && u.src !== 'app' && /^\/start(?:@\S+)?\s+r_(\d{3,16})$/.exec(String(u.text || '').trim());
    if (ref && this.env.RUL) {
      const stub = this.env.RUL.get(this.env.RUL.idFromName('one-rul-1'));
      await stub
        .fetch('https://rul/bot', { method: 'POST', body: JSON.stringify({ kind: 'ref', user: { id: user.id }, ref: ref[1] }) })
        .catch(() => {});
    }
    if (u.src === 'app') return { admin: false };
    const admin = this.hubIsAdmin(user, u.admins);
    const text = typeof u.text === 'string' ? u.text.trim() : '';
    if (admin) {
      const uid = String(user.id);
      if (text === ADMIN_LABEL || /^\/admin(@\w+)?$/i.test(text)) {
        this.kv('adm_state', null);
        await this.hubPanel(uid);
        return { admin, handled: true };
      }
      const st = this.kv('adm_state');
      if (st && st.mode === 'await') {
        if (/^\/(bekor|cancel)/i.test(text)) {
          this.kv('adm_state', null);
          await this.say(uid, '✖️ Xabar yuborish bekor qilindi.');
          return { admin, handled: true };
        }
        if (!u.menuKey && !/^\/start/.test(text) && u.mid) {
          await this.hubDraft(uid, u.mid);
          return { admin, handled: true };
        }
      }
    }
    if (u.plain && text) {
      const r = await this.privateText(user, text);
      return { admin, ...r };
    }
    return { admin, handled: false };
  },

  // ---------- statistika ----------
  hubStats() {
    const now = Date.now();
    const day0 = Math.floor((now + TZ) / 86400e3) * 86400e3 - TZ;
    const c = (q, ...a) => Number(this.row(q, ...a)?.n || 0);
    const total = c('SELECT COUNT(*) AS n FROM bot_users');
    const blocked = c('SELECT COUNT(*) AS n FROM bot_users WHERE blocked=1');
    const since = t => c('SELECT COUNT(*) AS n FROM bot_users WHERE first_at>=?', t);
    const act = t => c('SELECT COUNT(*) AS n FROM bot_users WHERE last_at>=? OR app_at>=?', t, t);
    const app7 = c('SELECT COUNT(*) AS n FROM bot_users WHERE app_at>=?', now - 7 * 86400e3);
    const langs = [
      ...this.sql.exec(
        "SELECT CASE WHEN lang='' THEN '?' ELSE lang END AS l, COUNT(*) AS n FROM bot_users GROUP BY l ORDER BY n DESC LIMIT 5"
      )
    ];
    const groups = c('SELECT COUNT(*) AS n FROM bot_groups WHERE active=1');
    const games = c('SELECT COUNT(*) AS n FROM gm_log');
    const games7 = c('SELECT COUNT(*) AS n FROM gm_log WHERE ended>=?', now - 7 * 86400e3);
    const live = c('SELECT COUNT(*) AS n FROM gm_games');
    const wins = [...this.sql.exec('SELECT winner, COUNT(*) AS n FROM gm_log GROUP BY winner')].reduce(
      (a, r) => ((a[r.winner] = r.n), a),
      {}
    );
    const since0 = this.row('SELECT MIN(first_at) AS t FROM bot_users')?.t;
    const bc = this.kv('bc');
    const pct = (a, b) => (b ? ` (${Math.round((a / b) * 100)}%)` : '');
    return (
      `📊 <b>ONE — statistika</b>\n<i>${when(now)} holatiga</i>\n\n` +
      `👥 <b>Foydalanuvchilar: ${num(total)}</b>\n` +
      `   ✅ Faol (botni bloklamagan): ${num(total - blocked)}\n` +
      `   🚫 Botni bloklagan: ${num(blocked)}${pct(blocked, total)}\n\n` +
      `🆕 <b>Yangi</b>: bugun ${num(since(day0))} · 7 kun ${num(since(now - 7 * 86400e3))} · 30 kun ${num(since(now - 30 * 86400e3))}\n` +
      `🔥 <b>Faol</b>: 24 soat ${num(act(now - 86400e3))} · 7 kun ${num(act(now - 7 * 86400e3))} · 30 kun ${num(act(now - 30 * 86400e3))}\n` +
      `📱 Saytni ochganlar (7 kun): ${num(app7)}\n` +
      (langs.length ? `🌐 Tillar: ${langs.map(r => `${LANGS[r.l] || r.l} ${num(r.n)}`).join(' · ')}\n` : '') +
      `\n👥 <b>Guruhlar</b> (bot qo‘shilgan): ${num(groups)}\n` +
      `🕵️ <b>Guruh Mafia</b>: ${num(games)} ta o‘yin (7 kun: ${num(games7)}) · hozir ketmoqda: ${num(live)}\n` +
      (games
        ? `   🏆 Tinch aholi ${wins.town || 0} · Mafia ${wins.mafia || 0} · Manyak ${wins.manyak || 0}\n`
        : '') +
      (bc
        ? `\n📢 <b>Oxirgi xabar</b>: ${when(bc.started)} — ${bc.status === 'run' ? 'yuborilmoqda' : bc.status === 'stop' ? 'to‘xtatilgan' : 'tugagan'}, ✅ ${num(bc.sent)} / 🚫 ${num(bc.blocked)} / ⚠️ ${num(bc.failed)}\n`
        : '') +
      `\n<i>Hisob ${since0 ? when(since0).slice(0, 10) : 'bugun'}dan boshlangan: botga yozgan yoki saytni bot orqali ochgan har kim qo‘shiladi.</i>`
    );
  },
  hubPanelKb() {
    const bc = this.kv('bc');
    const rows = [
      [{ text: '🔄 Yangilash', callback_data: 'adm:stats' }],
      [{ text: '🎡 Ruletka boshqaruvi', web_app: { url: 'https://playrell.vercel.app/ruletka/?adm=1' } }]
    ];
    if (bc && bc.status === 'run')
      rows.push([{ text: '⏹ Xabar yuborishni to‘xtatish', callback_data: 'adm:stop' }]);
    else rows.push([{ text: '📢 Hammaga xabar yuborish', callback_data: 'adm:new' }]);
    return { inline_keyboard: rows };
  },
  async hubPanel(uid, editId) {
    if (editId) {
      const r = await this.tgRaw('editMessageText', {
        chat_id: uid,
        message_id: editId,
        text: this.hubStats(),
        parse_mode: 'HTML',
        reply_markup: this.hubPanelKb()
      });
      if (r.ok || /not modified/.test(r.description || '')) return;
    }
    await this.say(uid, this.hubStats(), this.hubPanelKb());
    if (!this.kv('adm_cmds')) {
      const ok = await this.tg('setMyCommands', {
        scope: { type: 'chat', chat_id: Number(uid) },
        commands: [
          { command: 'start', description: 'Botni ishga tushirish' },
          { command: 'admin', description: 'Boshqaruv paneli' }
        ]
      });
      if (ok) this.kv('adm_cmds', 1);
    }
  },

  // ---------- hammaga xabar ----------
  recipients(adminId) {
    return Number(
      this.row('SELECT COUNT(*) AS n FROM bot_users WHERE blocked=0 AND uid<>?', String(adminId))?.n || 0
    );
  },
  draftKb(d) {
    return {
      inline_keyboard: [
        [{ text: `✅ Yuborish (${num(d.count)} kishiga)`, callback_data: 'adm:go' }],
        [
          {
            text: d.button ? '🔘 «ONE’ni ochish» tugmasi: BOR' : '⚪️ «ONE’ni ochish» tugmasi: YO‘Q',
            callback_data: 'adm:btn'
          }
        ],
        [{ text: '✖️ Bekor qilish', callback_data: 'adm:cancel' }]
      ]
    };
  },
  draftText(d) {
    return (
      `📢 Yuqoridagi xabar <b>${num(d.count)}</b> ta foydalanuvchiga yuboriladi (botni bloklaganlar hisobga olinmaydi).\n\n` +
      `Taxminiy vaqt: ~${Math.max(1, Math.ceil(((d.count / BATCH) * (GAP / 1000)) / 60))} daqiqa.\nTasdiqlaysizmi?`
    );
  },
  async hubDraft(uid, mid) {
    const bc = this.kv('bc');
    if (bc && bc.status === 'run') {
      this.kv('adm_state', null);
      await this.say(uid, '⏳ Oldingi xabar hali yuborilmoqda. Tugashini kuting yoki panelda to‘xtating.');
      return;
    }
    const d = { mode: 'draft', mid: Number(mid), count: this.recipients(uid), button: false, at: Date.now() };
    const r = await this.tgRaw('sendMessage', {
      chat_id: uid,
      text: this.draftText(d),
      parse_mode: 'HTML',
      reply_parameters: { message_id: Number(mid), allow_sending_without_reply: true },
      reply_markup: this.draftKb(d)
    });
    d.confirm = r.result?.message_id || 0;
    this.kv('adm_state', d);
  },
  async hubCallback(cb, admins) {
    const uid = String(cb.from?.id || '');
    if (!this.hubIsAdmin(cb.from, admins) || String(cb.message?.chat?.id) !== uid) {
      await this.answer(cb.id, 'Bu tugma siz uchun emas.', true);
      return {};
    }
    const op = String(cb.data).slice(4);
    const mid = cb.message?.message_id;
    if (op === 'stats') {
      await this.answer(cb.id, 'Yangilandi');
      await this.hubPanel(uid, mid);
      return {};
    }
    if (op === 'new') {
      const bc = this.kv('bc');
      if (bc && bc.status === 'run')
        return void (await this.answer(cb.id, 'Oldingi xabar hali yuborilmoqda.', true));
      this.kv('adm_state', { mode: 'await', at: Date.now() });
      await this.answer(cb.id);
      await this.say(
        uid,
        `📢 <b>Hammaga xabar</b>\n\nYubormoqchi bo‘lgan xabaringizni shu yerga yuboring — matn, rasm, video, ovozli xabar yoki fayl (izoh bilan ham bo‘ladi). Formatlash (qalin, havola, emoji) saqlanadi.\n\nKeyingi qadamda tekshirib, tasdiqlaysiz.\nBekor qilish: /bekor`
      );
      return {};
    }
    const st = this.kv('adm_state');
    if (op === 'cancel') {
      this.kv('adm_state', null);
      await this.answer(cb.id, 'Bekor qilindi');
      await this.edit(uid, mid, '✖️ Xabar yuborish bekor qilindi.');
      return {};
    }
    if (op === 'btn') {
      if (!st || st.mode !== 'draft') return void (await this.answer(cb.id, 'Qoralama topilmadi.'));
      st.button = !st.button;
      this.kv('adm_state', st);
      await this.answer(cb.id, st.button ? 'Tugma qo‘shiladi' : 'Tugmasiz');
      await this.edit(uid, mid, this.draftText(st), this.draftKb(st));
      return {};
    }
    if (op === 'go') {
      if (!st || st.mode !== 'draft' || st.confirm !== mid)
        return void (await this.answer(cb.id, 'Bu tasdiq eskirgan.', true));
      const old = this.kv('bc');
      if (old && old.status === 'run')
        return void (await this.answer(cb.id, 'Oldingi xabar hali yuborilmoqda.', true));
      this.kv('adm_state', null);
      const total = this.recipients(uid);
      const bc = {
        id: Date.now(),
        from: uid,
        mid: st.mid,
        button: !!st.button,
        total,
        sent: 0,
        failed: 0,
        blocked: 0,
        cursor: '',
        retry: [],
        status: 'run',
        started: Date.now(),
        next: Date.now() + 300,
        status_msg: mid,
        edited: 0
      };
      this.kv('bc', bc);
      await this.answer(cb.id, 'Yuborish boshlandi');
      await this.edit(uid, mid, this.bcText(bc), {
        inline_keyboard: [[{ text: '⏹ To‘xtatish', callback_data: 'adm:stop' }]]
      });
      return {};
    }
    if (op === 'stop') {
      const bc = this.kv('bc');
      if (!bc || bc.status !== 'run') return void (await this.answer(cb.id, 'Hozir xabar yuborilmayapti.'));
      bc.status = 'stop';
      bc.finished = Date.now();
      this.kv('bc', bc);
      await this.answer(cb.id, 'To‘xtatildi');
      await this.edit(uid, bc.status_msg, this.bcText(bc));
      if (mid !== bc.status_msg) await this.hubPanel(uid, mid);
      return {};
    }
    await this.answer(cb.id);
    return {};
  },
  bcText(bc) {
    const done = bc.sent + bc.failed + bc.blocked;
    const head =
      bc.status === 'run'
        ? '📤 <b>Xabar yuborilmoqda…</b>'
        : bc.status === 'stop'
          ? '⏹ <b>Xabar yuborish to‘xtatildi</b>'
          : '✅ <b>Xabar yuborildi</b>';
    const bar = bc.total ? Math.round((done / bc.total) * 10) : 10;
    return (
      `${head}\n\n${'▓'.repeat(bar)}${'░'.repeat(10 - bar)} ${num(done)} / ${num(bc.total)}\n\n` +
      `✅ Yetkazildi: ${num(bc.sent)}\n🚫 Botni bloklagan: ${num(bc.blocked)}\n⚠️ Boshqa xato: ${num(bc.failed)}` +
      (bc.finished ? `\n\n⏱ ${Math.max(1, Math.round((bc.finished - bc.started) / 1000))} soniya` : '')
    );
  },
  hubNext() {
    const bc = this.kv('bc');
    return bc && bc.status === 'run' ? bc.next : 0;
  },
  async hubStep() {
    const bc = this.kv('bc');
    if (!bc || bc.status !== 'run' || bc.next > Date.now() + 30) return;
    const retry = bc.retry.splice(0, BATCH);
    const fresh = [
      ...this.sql.exec(
        'SELECT uid FROM bot_users WHERE blocked=0 AND uid<>? AND uid>? ORDER BY uid LIMIT ?',
        bc.from,
        bc.cursor,
        BATCH - retry.length
      )
    ].map(r => r.uid);
    const batch = [...retry, ...fresh];
    if (fresh.length) bc.cursor = fresh[fresh.length - 1];
    let wait = 0;
    const markup = bc.button
      ? { inline_keyboard: [[{ text: '🚀 ONE’ni ochish', web_app: { url: SITE } }]] }
      : undefined;
    const res = await Promise.all(
      batch.map(async uid => [
        uid,
        await this.tgRaw('copyMessage', {
          chat_id: uid,
          from_chat_id: bc.from,
          message_id: bc.mid,
          ...(markup ? { reply_markup: markup } : {})
        })
      ])
    );
    for (const [uid, r] of res) {
      if (r.ok) bc.sent++;
      else if (r.error_code === 429) {
        bc.retry.push(uid);
        wait = Math.max(wait, Number(r.parameters?.retry_after || 3) * 1000);
      } else if (
        r.error_code === 403 ||
        (r.error_code === 400 &&
          /chat not found|user is deactivated|PEER_ID_INVALID/i.test(r.description || ''))
      ) {
        bc.blocked++;
        this.sql.exec('UPDATE bot_users SET blocked=1 WHERE uid=?', uid);
      } else if (
        r.error_code === 400 &&
        /message to copy not found|MESSAGE_ID_INVALID/i.test(r.description || '')
      ) {
        bc.status = 'stop';
        bc.error = 'Asl xabar o‘chirilgan — yuborish to‘xtatildi.';
        break;
      } else bc.failed++;
    }
    const cur = this.kv('bc'); // shu orada «To‘xtatish» bosilgan bo‘lishi mumkin
    if (cur && cur.id === bc.id && cur.status === 'stop' && bc.status === 'run') bc.status = 'stop';
    if (bc.status === 'run' && !batch.length && !bc.retry.length) bc.status = 'done';
    bc.next = Date.now() + Math.max(GAP, wait);
    const now = Date.now();
    if (bc.status !== 'run') bc.finished = bc.finished || now;
    const show = bc.status !== 'run' || now - bc.edited > 4000;
    if (show) bc.edited = now;
    this.kv('bc', bc);
    if (show)
      await this.edit(
        bc.from,
        bc.status_msg,
        this.bcText(bc) + (bc.error ? `\n\n⚠️ ${bc.error}` : ''),
        bc.status === 'run'
          ? { inline_keyboard: [[{ text: '⏹ To‘xtatish', callback_data: 'adm:stop' }]] }
          : undefined
      );
    if (bc.status === 'done')
      await this.say(
        bc.from,
        `✅ Xabar yuborish tugadi: ${num(bc.sent)} kishiga yetkazildi.`,
        this.hubPanelKb()
      );
  }
};
export { ADMIN_LABEL };

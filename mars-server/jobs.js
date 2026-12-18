// ONE JOBS — ish topish va ishchi topish platformasi. Server qismi (Cloudflare Worker + Durable Object SQLite).
// Marshrutlar (playrell-mars worker domenida):
//   POST /jobs/api/<amal>  → Telegram initData (X-Init-Data) server tomonida tekshiriladi, uid faqat shundan olinadi
//   GET  /jobs/ws?init=…   → real vaqt (WebSocket): yangi xabar, o‘qildi, bildirishnoma
//   GET  /jobs/f/<id>      → fayllar: avatar/logo ochiq, chat fayllari imzolangan va muddatli havola bilan
//   GET  /jobs/health      → holat
// Admin panel yo‘q (foydalanuvchi qarori): moderatsiya avtomatik qoidalar + shikoyatlar chegarasi bilan ishlaydi,
// har bir avtomatik qaror admin_logs jadvaliga yoziladi. Tasdiqlash belgisi faqat Telegram orqali tasdiqlangan telefon.
import {
  SITE,
  SITE_API,
  FILE_MAX,
  FREE_SLOTS,
  REPORT_HIDE,
  DAY,
  MIMES,
  IMG,
  REG,
  CAT,
  SCH,
  PROD,
  hex,
  enc,
  hmac,
  b64u,
  tgSigned,
  verifyTelegram,
  verifyContact,
  normPhone,
  ABC,
  rand,
  clean,
  text,
  int,
  fold,
  ID,
  sid,
  uidOk,
  escH,
  CORS,
  json,
  fail,
  BAN,
  moderate,
  CHUNK,
  USER_QUOTA,
  PREMIUM_SLOTS,
  INVITES_FREE,
  INVITES_PRO,
  SAVED_CAND_FREE,
  WRK,
  EXP,
  STR,
  AST
} from './jobs-util.js';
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
import { OPS } from './jobs-ops.js';

// ---------- Worker kirish nuqtasi ----------
export async function handleJobs(req, env) {
  const url = new URL(req.url),
    p = url.pathname;
  if (!p.startsWith('/jobs/')) return null;
  const isApi = p.startsWith('/jobs/api/'),
    isWs = p === '/jobs/ws',
    isFile = p.startsWith('/jobs/f/');
  if (!isApi && !isWs && !isFile && p !== '/jobs/health') return null;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const stub = env.JOBS.get(env.JOBS.idFromName('one-jobs-1'));
  if (p === '/jobs/health')
    return json({ service: 'one-jobs', ok: true, tg: !!env.TELEGRAM_BOT_TOKEN, cv: !!env.CV });
  if (isFile) return stub.fetch('https://jobs/__file/' + p.slice(8) + url.search);
  const init = isWs ? url.searchParams.get('init') || '' : req.headers.get('X-Init-Data') || '';
  const user = await verifyTelegram(init, env.TELEGRAM_BOT_TOKEN);
  if (!user) return fail(401, 'auth', 'Telegram orqali kiring');
  const h = new Headers();
  h.set('X-Uid', user.id);
  h.set('X-Name', encodeURIComponent(user.name));
  h.set('X-User', user.username);
  if (isWs) {
    if (req.headers.get('Upgrade') !== 'websocket') return fail(426, 'ws', 'WebSocket kerak');
    h.set('Upgrade', 'websocket');
    return stub.fetch('https://jobs/__ws', { headers: h });
  }
  if (req.method !== 'POST') return fail(405, 'method', 'POST kerak');
  const body = await req.text();
  if (body.length > 7.5e6) return fail(413, 'big', 'Ma’lumot juda katta');
  const op = p.slice(10);
  if (op === 'profile.phone') {
    let b = {};
    try {
      b = JSON.parse(body || '{}');
    } catch {}
    const phone = await verifyContact(String(b.response || ''), env.TELEGRAM_BOT_TOKEN, user.id);
    if (!phone)
      return fail(
        400,
        'contact',
        'Telefonni tasdiqlab bo‘lmadi. Telegram’da «Raqamni ulashish» tugmasini bosing.'
      );
    h.set('X-Phone', phone);
  }
  return stub.fetch('https://jobs/' + op, { method: 'POST', headers: h, body });
}

// ---------- Durable Object ----------
export class OneJobs {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.jobs = [];
    this.schema();
  }
  schema() {
    const S = s => this.sql.exec(s);
    S(`CREATE TABLE IF NOT EXISTS jobs_profiles(uid TEXT PRIMARY KEY, first TEXT NOT NULL DEFAULT '', last TEXT NOT NULL DEFAULT '', tg_name TEXT NOT NULL DEFAULT '', username TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '', phone_verified INTEGER NOT NULL DEFAULT 0, region TEXT NOT NULL DEFAULT '', district TEXT NOT NULL DEFAULT '',
      goal TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'seek', avatar TEXT NOT NULL DEFAULT '', profession TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '',
      about TEXT NOT NULL DEFAULT '', exp TEXT NOT NULL DEFAULT '', salary INTEGER NOT NULL DEFAULT 0, schedule TEXT NOT NULL DEFAULT '', start_when TEXT NOT NULL DEFAULT '',
      visible INTEGER NOT NULL DEFAULT 0, show_phone INTEGER NOT NULL DEFAULT 0, notify INTEGER NOT NULL DEFAULT 1, blocked INTEGER NOT NULL DEFAULT 0,
      onboarded INTEGER NOT NULL DEFAULT 0, search TEXT NOT NULL DEFAULT '', is_test INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0)`);
    S('CREATE INDEX IF NOT EXISTS prof_cat ON jobs_profiles(visible, category, region)');
    S(`CREATE TABLE IF NOT EXISTS companies(id TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE REFERENCES jobs_profiles(uid), name TEXT NOT NULL, sphere TEXT NOT NULL DEFAULT '', about TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '', district TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', phone_verified INTEGER NOT NULL DEFAULT 0,
      website TEXT NOT NULL DEFAULT '', socials TEXT NOT NULL DEFAULT '{}', logo TEXT NOT NULL DEFAULT '', premium_until INTEGER NOT NULL DEFAULT 0, extra_slots_until INTEGER NOT NULL DEFAULT 0,
      is_test INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`);
    S(
      `CREATE TABLE IF NOT EXISTS company_verifications(id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), uid TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, info TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`
    );
    S(
      'CREATE TABLE IF NOT EXISTS job_categories(id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, sort INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1)'
    );
    S(
      'CREATE TABLE IF NOT EXISTS uzbekistan_regions(id TEXT PRIMARY KEY, parent TEXT, name TEXT NOT NULL, kind TEXT NOT NULL, sort INTEGER NOT NULL)'
    );
    S(`CREATE TABLE IF NOT EXISTS vacancies(id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), uid TEXT NOT NULL REFERENCES jobs_profiles(uid), title TEXT NOT NULL, category TEXT NOT NULL REFERENCES job_categories(id),
      region TEXT NOT NULL REFERENCES uzbekistan_regions(id), district TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', salary_min INTEGER NOT NULL DEFAULT 0, salary_max INTEGER NOT NULL DEFAULT 0,
      negotiable INTEGER NOT NULL DEFAULT 0, currency TEXT NOT NULL DEFAULT 'UZS', schedule TEXT NOT NULL, work TEXT NOT NULL, exp TEXT NOT NULL, duties TEXT NOT NULL DEFAULT '', reqs TEXT NOT NULL DEFAULT '',
      benefits TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL, mod_reason TEXT NOT NULL DEFAULT '', vip_until INTEGER NOT NULL DEFAULT 0, boosted INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0, reports INTEGER NOT NULL DEFAULT 0, search TEXT NOT NULL DEFAULT '', is_test INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, published INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL)`);
    S('CREATE INDEX IF NOT EXISTS vac_status ON vacancies(status, published)');
    S('CREATE INDEX IF NOT EXISTS vac_uid ON vacancies(uid, status)');
    S('CREATE INDEX IF NOT EXISTS vac_company ON vacancies(company_id, status)');
    S(
      'CREATE TABLE IF NOT EXISTS vacancy_skills(vacancy_id TEXT NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE, skill TEXT NOT NULL, PRIMARY KEY(vacancy_id, skill))'
    );
    S(
      'CREATE TABLE IF NOT EXISTS candidate_skills(uid TEXT NOT NULL REFERENCES jobs_profiles(uid), skill TEXT NOT NULL, PRIMARY KEY(uid, skill))'
    );
    S('CREATE INDEX IF NOT EXISTS cskill ON candidate_skills(skill)');
    // resumes: ONE CV hujjatlarining ONE JOBS’dagi ko‘rinishi (asl CV ONE CV bazasida, bu yerda faqat ko‘rinish + qidiruv uchun nusxa)
    S(`CREATE TABLE IF NOT EXISTS resumes(id TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES jobs_profiles(uid), title TEXT NOT NULL DEFAULT '', headline TEXT NOT NULL DEFAULT '', visible INTEGER NOT NULL DEFAULT 0,
      data TEXT NOT NULL DEFAULT '{}', updated INTEGER NOT NULL)`);
    S('CREATE INDEX IF NOT EXISTS res_uid ON resumes(uid)');
    S(
      'CREATE TABLE IF NOT EXISTS resume_experiences(resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE, n INTEGER NOT NULL, company TEXT NOT NULL, role TEXT NOT NULL, period TEXT NOT NULL, PRIMARY KEY(resume_id, n))'
    );
    S(
      'CREATE TABLE IF NOT EXISTS resume_education(resume_id TEXT NOT NULL REFERENCES resumes(id) ON DELETE CASCADE, n INTEGER NOT NULL, school TEXT NOT NULL, field TEXT NOT NULL, period TEXT NOT NULL, PRIMARY KEY(resume_id, n))'
    );
    S(`CREATE TABLE IF NOT EXISTS applications(id TEXT PRIMARY KEY, vacancy_id TEXT NOT NULL REFERENCES vacancies(id), uid TEXT NOT NULL REFERENCES jobs_profiles(uid), employer TEXT NOT NULL,
      resume_id TEXT NOT NULL DEFAULT '', cv TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new',
      seen INTEGER NOT NULL DEFAULT 0, accepted_at INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(vacancy_id, uid))`);
    S('CREATE INDEX IF NOT EXISTS app_emp ON applications(employer, status)');
    S('CREATE INDEX IF NOT EXISTS app_uid ON applications(uid)');
    S(
      'CREATE TABLE IF NOT EXISTS saved_jobs(uid TEXT NOT NULL, vacancy_id TEXT NOT NULL REFERENCES vacancies(id), created INTEGER NOT NULL, PRIMARY KEY(uid, vacancy_id))'
    );
    S(
      'CREATE TABLE IF NOT EXISTS saved_candidates(uid TEXT NOT NULL, cand TEXT NOT NULL REFERENCES jobs_profiles(uid), created INTEGER NOT NULL, PRIMARY KEY(uid, cand))'
    );
    S(
      'CREATE TABLE IF NOT EXISTS follows(uid TEXT NOT NULL, company_id TEXT NOT NULL REFERENCES companies(id), created INTEGER NOT NULL, PRIMARY KEY(uid, company_id))'
    );
    S(
      `CREATE TABLE IF NOT EXISTS alerts(id TEXT PRIMARY KEY, uid TEXT NOT NULL, q TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', region TEXT NOT NULL DEFAULT '', remote INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)`
    );
    S(
      'CREATE TABLE IF NOT EXISTS views(uid TEXT NOT NULL, vacancy_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(uid, vacancy_id))'
    );
    S(`CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY, a TEXT NOT NULL, b TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, vacancy_id TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL, last_at INTEGER NOT NULL, last_text TEXT NOT NULL DEFAULT '', a_read INTEGER NOT NULL DEFAULT 0, b_read INTEGER NOT NULL DEFAULT 0,
      a_block INTEGER NOT NULL DEFAULT 0, b_block INTEGER NOT NULL DEFAULT 0, UNIQUE(a, b, kind, ref))`);
    S('CREATE INDEX IF NOT EXISTS conv_a ON conversations(a, last_at)');
    S('CREATE INDEX IF NOT EXISTS conv_b ON conversations(b, last_at)');
    S(`CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, conv TEXT NOT NULL REFERENCES conversations(id), sender TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      file TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0)`);
    S('CREATE INDEX IF NOT EXISTS msg_conv ON messages(conv, id)');
    S(
      `CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, uid TEXT NOT NULL, scope TEXT NOT NULL, conv TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, chunks INTEGER NOT NULL, created INTEGER NOT NULL)`
    );
    S(
      'CREATE TABLE IF NOT EXISTS file_chunks(file TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(file, n))'
    );
    S(`CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, application_id TEXT NOT NULL REFERENCES applications(id), author TEXT NOT NULL, target_uid TEXT NOT NULL, target_company TEXT NOT NULL DEFAULT '',
      stars INTEGER NOT NULL, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'visible', reports INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, UNIQUE(application_id, author))`);
    S(
      `CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, uid TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, reason TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', created INTEGER NOT NULL, UNIQUE(uid, kind, target))`
    );
    S(
      `CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', read INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)`
    );
    S('CREATE INDEX IF NOT EXISTS notif_uid ON notifications(uid, id)');
    S(
      `CREATE TABLE IF NOT EXISTS subscriptions(id TEXT PRIMARY KEY, uid TEXT NOT NULL, product TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', until INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL)`
    );
    S(
      `CREATE TABLE IF NOT EXISTS payments(id TEXT PRIMARY KEY, uid TEXT NOT NULL, product TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'UZS', provider TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL)`
    );
    S(
      `CREATE TABLE IF NOT EXISTS admin_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, info TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL)`
    );
    S(
      'CREATE TABLE IF NOT EXISTS blocks(uid TEXT NOT NULL, target TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(uid, target))'
    );
    S('CREATE TABLE IF NOT EXISTS rl(k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)');
    // ma’lumotnomalar (idempotent)
    if (!this.row('SELECT 1 AS x FROM job_categories LIMIT 1'))
      CATEGORIES.forEach(([id, name, ic], i) =>
        this.sql.exec(
          'INSERT OR IGNORE INTO job_categories(id, name, icon, sort) VALUES(?,?,?,?)',
          id,
          name,
          ic,
          i
        )
      );
    if (!this.row('SELECT 1 AS x FROM uzbekistan_regions LIMIT 1'))
      REGIONS.forEach(([id, name, ds], i) => {
        this.sql.exec(
          'INSERT OR IGNORE INTO uzbekistan_regions(id, parent, name, kind, sort) VALUES(?,?,?,?,?)',
          id,
          null,
          name,
          'region',
          i
        );
        ds.forEach((d, j) =>
          this.sql.exec(
            'INSERT OR IGNORE INTO uzbekistan_regions(id, parent, name, kind, sort) VALUES(?,?,?,?,?)',
            id + ':' + j,
            id,
            d,
            d.endsWith(' sh.') ? 'city' : 'district',
            j
          )
        );
      });
  }
  rows(q, ...a) {
    return this.sql
      .exec(q, ...a.map(v => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)))
      .toArray();
  }
  row(q, ...a) {
    return this.rows(q, ...a)[0] || null;
  }
  run(q, ...a) {
    this.rows(q, ...a);
  }
  log(action, target, info) {
    this.run(
      'INSERT INTO admin_logs(actor, action, target, info, created) VALUES(?,?,?,?,?)',
      'system',
      action,
      target,
      clean(info, 500),
      Date.now()
    );
  }
  limit(k, max, ms) {
    const now = Date.now(),
      r = this.row('SELECT n, until FROM rl WHERE k=?', k);
    if (!r || r.until < now) {
      this.run('INSERT OR REPLACE INTO rl(k, n, until) VALUES(?,?,?)', k, 1, now + ms);
      return true;
    }
    if (r.n >= max) return false;
    this.run('UPDATE rl SET n=n+1 WHERE k=?', k);
    return true;
  }

  async fetch(req) {
    const url = new URL(req.url),
      op = url.pathname.slice(1);
    try {
      if (op.startsWith('__file/')) return await this.file(op.slice(7), url.searchParams);
      const uid = uidOk(req.headers.get('X-Uid'));
      if (!uid) return fail(401, 'auth', 'Telegram orqali kiring');
      if (op === '__ws') return this.ws(uid);
      let b = {};
      try {
        b = JSON.parse((await req.text()) || '{}') || {};
      } catch {
        return fail(400, 'bad', 'So‘rov noto‘g‘ri');
      }
      this.touch(uid, decodeURIComponent(req.headers.get('X-Name') || ''), req.headers.get('X-User') || '');
      const me = this.prof(uid);
      if (me.blocked) return fail(403, 'blocked', 'Hisobingiz shikoyatlar sababli cheklangan');
      if (!this.limit('req:' + uid, 240, 60e3))
        return fail(429, 'rate', 'Juda ko‘p so‘rov. Bir daqiqadan keyin urinib ko‘ring.');
      const fn = this.ops[op];
      if (!fn) return fail(404, 'op', 'Noma’lum amal');
      const res = await fn.call(this, uid, b, me, req);
      if (this.jobs.length) {
        const j = this.jobs;
        this.jobs = [];
        await Promise.allSettled(j);
      }
      return res;
    } catch (e) {
      console.log('jobs', e?.stack || e);
      return fail(500, 'server', 'Serverda xatolik. Qaytadan urinib ko‘ring.');
    }
  }
  touch(uid, name, username) {
    const now = Date.now();
    const r = this.row('SELECT seen FROM jobs_profiles WHERE uid=?', uid);
    if (!r)
      this.run(
        'INSERT INTO jobs_profiles(uid, tg_name, username, created, updated, seen) VALUES(?,?,?,?,?,?)',
        uid,
        clean(name, 60),
        clean(username, 40),
        now,
        now,
        now
      );
    else if (now - r.seen > 60e3)
      this.run(
        'UPDATE jobs_profiles SET seen=?, tg_name=?, username=? WHERE uid=?',
        now,
        clean(name, 60),
        clean(username, 40),
        uid
      );
  }
  prof(uid) {
    return this.row('SELECT * FROM jobs_profiles WHERE uid=?', uid);
  }
  company(uid) {
    return this.row('SELECT * FROM companies WHERE owner=?', uid);
  }

  // ---------- real vaqt ----------
  ws(uid) {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], ['u:' + uid]);
    pair[1].serializeAttachment({ uid });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  webSocketMessage(ws, msg) {
    let m = {};
    try {
      m = JSON.parse(msg);
    } catch {
      return;
    }
    const me = ws.deserializeAttachment()?.uid;
    if (!me) return;
    if (m.t === 'ping') return ws.send('{"t":"pong"}');
    if (m.t === 'typing') {
      const c = this.row('SELECT a, b FROM conversations WHERE id=?', sid(m.conv));
      if (c && (c.a === me || c.b === me)) this.push(c.a === me ? c.b : c.a, { t: 'typing', conv: m.conv });
    }
  }
  webSocketClose(ws, code) {
    try {
      ws.close(code, 'bye');
    } catch {}
  }
  webSocketError() {}
  push(uid, o) {
    const s = JSON.stringify(o);
    for (const w of this.ctx.getWebSockets('u:' + uid)) {
      try {
        w.send(s);
      } catch {}
    }
  }

  // ---------- bildirishnoma ----------
  notify(uid, kind, title, body, link) {
    if (!uid) return;
    this.run(
      'INSERT INTO notifications(uid, kind, title, body, link, created) VALUES(?,?,?,?,?,?)',
      uid,
      kind,
      clean(title, 120),
      clean(body, 300),
      clean(link, 200),
      Date.now()
    );
    this.run(
      'DELETE FROM notifications WHERE uid=? AND id < (SELECT MIN(id) FROM (SELECT id FROM notifications WHERE uid=? ORDER BY id DESC LIMIT 200))',
      uid,
      uid
    );
    this.push(uid, { t: 'notif' });
    const p = this.row('SELECT notify FROM jobs_profiles WHERE uid=?', uid);
    const token = this.env.TELEGRAM_BOT_TOKEN;
    if (!token || !p || !p.notify || token.includes('TESTTOKEN')) return;
    const msg = `<b>ONE JOBS</b>\n${escH(clean(title, 120))}${body ? '\n' + escH(clean(body, 300)) : ''}`;
    this.jobs.push(
      fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: uid,
          text: msg,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: {
            inline_keyboard: [
              [{ text: 'ONE JOBS’da ochish', web_app: { url: `${SITE}/jobs/#${link || '/'}` } }]
            ]
          }
        })
      }).catch(() => {})
    );
  }

  // ---------- fayllar ----------
  async fkey() {
    return new Uint8Array(
      await crypto.subtle.digest('SHA-256', enc('one-jobs-files:' + (this.env.TELEGRAM_BOT_TOKEN || 'dev')))
    );
  }
  async furl(id) {
    if (!id) return '';
    const f = this.row('SELECT scope FROM files WHERE id=?', id);
    if (!f) return '';
    if (f.scope === 'avatar' || f.scope === 'logo') return `${SITE_API}/jobs/f/${id}`;
    const e = Date.now() + DAY;
    const s = b64u(await hmac(await this.fkey(), id + '.' + e)).slice(0, 27);
    return `${SITE_API}/jobs/f/${id}?e=${e}&s=${s}`;
  }
  async file(id, qs) {
    id = sid(id.split('/')[0]);
    const f = id && this.row('SELECT * FROM files WHERE id=?', id);
    const nf = () =>
      new Response('Fayl topilmadi yoki havola muddati tugagan', {
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', ...CORS }
      });
    if (!f) return nf();
    if (f.scope !== 'avatar' && f.scope !== 'logo') {
      const e = Number(qs.get('e')),
        s = String(qs.get('s') || '');
      if (!(e > Date.now()) || s !== b64u(await hmac(await this.fkey(), id + '.' + e)).slice(0, 27))
        return nf();
    }
    const parts = this.rows('SELECT data FROM file_chunks WHERE file=? ORDER BY n', id).map(
      r => new Uint8Array(r.data)
    );
    const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    const inline = IMG.includes(f.mime) || f.mime === 'application/pdf';
    return new Response(out, {
      headers: {
        'Content-Type': f.mime,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        'Cache-Control':
          f.scope === 'avatar' || f.scope === 'logo'
            ? 'public, max-age=31536000, immutable'
            : 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        ...CORS
      }
    });
  }
  saveFile(uid, scope, conv, name, mime, bin) {
    const used = this.row('SELECT COALESCE(SUM(size),0) AS s FROM files WHERE uid=?', uid).s;
    if (used + bin.length > USER_QUOTA)
      return {
        err: fail(
          413,
          'quota',
          'Fayllar uchun joy tugadi (60 MB). Eski suhbatlardagi fayllar o‘chirilgandan so‘ng yuklang.'
        )
      };
    const id = rand(20),
      n = Math.ceil(bin.length / CHUNK);
    for (let i = 0; i < n; i++)
      this.run(
        'INSERT INTO file_chunks(file, n, data) VALUES(?,?,?)',
        id,
        i,
        bin.slice(i * CHUNK, (i + 1) * CHUNK)
      );
    this.run(
      'INSERT INTO files(id, uid, scope, conv, name, mime, size, chunks, created) VALUES(?,?,?,?,?,?,?,?,?)',
      id,
      uid,
      scope,
      conv || '',
      name,
      mime,
      bin.length,
      n,
      Date.now()
    );
    return { id };
  }
  dropFile(id) {
    if (!id) return;
    this.run('DELETE FROM file_chunks WHERE file=?', id);
    this.run('DELETE FROM files WHERE id=?', id);
  }
  decode(b) {
    const mime = String(b.mime || '');
    if (!MIMES[mime])
      return {
        err: fail(400, 'type', 'Bu fayl turi qo‘llab-quvvatlanmaydi (JPG, PNG, WEBP, PDF, DOC, DOCX, TXT)')
      };
    let bin;
    try {
      bin = Uint8Array.from(atob(String(b.b64 || '')), c => c.charCodeAt(0));
    } catch {
      return { err: fail(400, 'bad', 'Fayl buzilgan') };
    }
    if (!bin.length) return { err: fail(400, 'bad', 'Fayl bo‘sh') };
    if (bin.length > FILE_MAX) return { err: fail(413, 'big', 'Fayl hajmi 5 MB dan oshmasin') };
    // tarkibni tekshirish: kengaytma emas, haqiqiy imzo
    const h = bin.slice(0, 12),
      is = (...a) => a.every((v, i) => h[i] === v);
    const okSig = {
      'image/jpeg': is(0xff, 0xd8, 0xff),
      'image/png': is(0x89, 0x50, 0x4e, 0x47),
      'image/webp': is(0x52, 0x49, 0x46, 0x46) && h[8] === 0x57,
      'application/pdf': is(0x25, 0x50, 0x44, 0x46),
      'application/msword': is(0xd0, 0xcf, 0x11, 0xe0),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': is(0x50, 0x4b, 0x03, 0x04),
      'text/plain': true
    }[mime];
    if (!okSig) return { err: fail(400, 'type', 'Fayl tarkibi turi bilan mos emas') };
    const base =
      clean(b.name, 80)
        .replace(/[\\/:*?"<>|]+/g, '_')
        .replace(/\.[a-z0-9]{1,5}$/i, '') || 'fayl';
    return { mime, bin, name: base + '.' + MIMES[mime] };
  }

  // ---------- ko‘rinishlar ----------
  regionName(id) {
    return REG.get(id)?.name || '';
  }
  async cardVac(v, uid, full = false) {
    const c =
      this.row(
        'SELECT id, name, logo, phone_verified, premium_until, sphere FROM companies WHERE id=?',
        v.company_id
      ) || {};
    const o = {
      id: v.id,
      title: v.title,
      category: v.category,
      region: v.region,
      regionName: this.regionName(v.region),
      district: v.district,
      salary_min: v.salary_min,
      salary_max: v.salary_max,
      negotiable: !!v.negotiable,
      currency: v.currency,
      schedule: v.schedule,
      work: v.work,
      exp: v.exp,
      published: v.published || v.created,
      vip: v.vip_until > Date.now(),
      status: v.status,
      is_test: !!v.is_test,
      company: {
        id: c.id,
        name: c.name || '',
        logo: c.logo ? await this.furl(c.logo) : '',
        verified: !!c.phone_verified,
        premium: c.premium_until > Date.now()
      },
      saved: uid ? !!this.row('SELECT 1 AS x FROM saved_jobs WHERE uid=? AND vacancy_id=?', uid, v.id) : false
    };
    if (full) {
      Object.assign(o, {
        address: v.address,
        duties: v.duties,
        reqs: v.reqs,
        benefits: v.benefits,
        views: v.views,
        created: v.created,
        updated: v.updated,
        mod_reason: v.mod_reason,
        mine: v.uid === uid
      });
      o.skills = this.rows('SELECT skill FROM vacancy_skills WHERE vacancy_id=?', v.id).map(r => r.skill);
      const app = uid
        ? this.row('SELECT id, status, created FROM applications WHERE vacancy_id=? AND uid=?', v.id, uid)
        : null;
      o.applied = app ? { id: app.id, status: app.status, created: app.created } : null;
      // aloqa ma’lumotlari faqat e’lon egasiga va ariza yuborgan nomzodga ochiladi (skreyping va spamdan himoya)
      let ct = {};
      try {
        ct = JSON.parse(v.contact || '{}');
      } catch {}
      o.contact = v.uid === uid || app ? ct : null;
      o.contactHidden = !o.contact && !!(ct.phone || ct.telegram || ct.name);
      o.company = { ...o.company, sphere: c.sphere || '' };
      o.owner = v.uid === uid;
      o.apps =
        v.uid === uid
          ? this.row('SELECT COUNT(*) AS n FROM applications WHERE vacancy_id=?', v.id).n
          : undefined;
    }
    return o;
  }
  async cardCand(p, viewer) {
    const skills = this.rows('SELECT skill FROM candidate_skills WHERE uid=? LIMIT 12', p.uid).map(
      r => r.skill
    );
    const cv = this.row('SELECT COUNT(*) AS n FROM resumes WHERE uid=? AND visible=1', p.uid).n;
    const rt = this.row(
      "SELECT AVG(stars) AS a, COUNT(*) AS n FROM reviews WHERE target_uid=? AND target_company='' AND status='visible'",
      p.uid
    );
    return {
      uid: p.uid,
      name: [p.first, p.last].filter(Boolean).join(' ') || p.tg_name,
      avatar: p.avatar ? await this.furl(p.avatar) : '',
      profession: p.profession,
      category: p.category,
      exp: p.exp,
      region: p.region,
      regionName: this.regionName(p.region),
      district: p.district,
      salary: p.salary,
      schedule: p.schedule,
      start: p.start_when,
      skills,
      hasCv: cv > 0,
      verified: !!p.phone_verified,
      rating: rt.n ? Math.round(rt.a * 10) / 10 : 0,
      reviews: rt.n,
      is_test: !!p.is_test,
      saved: viewer
        ? !!this.row('SELECT 1 AS x FROM saved_candidates WHERE uid=? AND cand=?', viewer, p.uid)
        : false
    };
  }
  myProfile(p) {
    const c = this.company(p.uid);
    return {
      uid: p.uid,
      first: p.first,
      last: p.last,
      tgName: p.tg_name,
      username: p.username,
      phone: p.phone,
      phoneVerified: !!p.phone_verified,
      region: p.region,
      district: p.district,
      goal: p.goal,
      mode: p.mode,
      profession: p.profession,
      category: p.category,
      about: p.about,
      exp: p.exp,
      salary: p.salary,
      schedule: p.schedule,
      start: p.start_when,
      visible: !!p.visible,
      showPhone: !!p.show_phone,
      notify: !!p.notify,
      onboarded: !!p.onboarded,
      skills: this.rows('SELECT skill FROM candidate_skills WHERE uid=?', p.uid).map(r => r.skill),
      hasCompany: !!c
    };
  }
  plan(uid) {
    const c = this.company(uid),
      now = Date.now();
    const sub = k =>
      !!this.row(
        "SELECT 1 AS x FROM subscriptions WHERE uid=? AND product=? AND status='active' AND until>?",
        uid,
        k,
        now
      );
    const premium = !!(c && c.premium_until > now),
      extra = !!(c && c.extra_slots_until > now);
    return {
      premium,
      slots: (premium ? PREMIUM_SLOTS : FREE_SLOTS) + (extra ? 5 : 0),
      searchPro: sub('search')
    };
  }
  counts(uid) {
    const unreadN = this.row('SELECT COUNT(*) AS n FROM notifications WHERE uid=? AND read=0', uid).n;
    const unreadM = this.row(
      `SELECT COUNT(*) AS n FROM conversations c WHERE (c.a=? AND c.last_at>c.a_read AND EXISTS(SELECT 1 FROM messages m WHERE m.conv=c.id AND m.sender<>? AND m.created>c.a_read))
        OR (c.b=? AND c.last_at>c.b_read AND EXISTS(SELECT 1 FROM messages m WHERE m.conv=c.id AND m.sender<>? AND m.created>c.b_read))`,
      uid,
      uid,
      uid,
      uid
    ).n;
    const newApps = this.row('SELECT COUNT(*) AS n FROM applications WHERE employer=? AND seen=0', uid).n;
    return { notif: unreadN, msgs: unreadM, newApps };
  }

  // ---------- CV integratsiyasi (ONE CV bazasi, server ichida) ----------
  async cvCall(uid, op) {
    if (!this.env.CV) return null;
    try {
      const st = this.env.CV.get(this.env.CV.idFromName('one-cv-1'));
      const r = await st.fetch('https://cv/' + op, { headers: { 'X-Uid': uid } });
      return r.ok ? await r.json() : null;
    } catch {
      return null;
    }
  }
  cvSummary(d) {
    d = d || {};
    const p = d.p || {};
    return {
      name: [p.first, p.last].filter(Boolean).join(' '),
      headline: p.headline || '',
      exp: (d.exp || []).length,
      edu: (d.edu || []).length
    };
  }
  syncResume(uid, doc, visible) {
    const d = doc.data || {};
    const now = Date.now();
    const ex = this.row('SELECT visible FROM resumes WHERE id=?', doc.id);
    const vis = visible === undefined ? (ex ? ex.visible : 0) : visible ? 1 : 0;
    // ko‘rinmaydigan CV nusxasi saqlanmaydi (shaxsiy ma’lumot faqat egasining ONE CV bazasida qoladi)
    const data = vis ? JSON.stringify(d) : '{}';
    this.run(
      'INSERT INTO resumes(id, uid, title, headline, visible, data, updated) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, headline=excluded.headline, visible=excluded.visible, data=excluded.data, updated=excluded.updated',
      doc.id,
      uid,
      clean(doc.title, 80),
      clean(d.p?.headline, 90),
      vis,
      data,
      now
    );
    this.run('DELETE FROM resume_experiences WHERE resume_id=?', doc.id);
    this.run('DELETE FROM resume_education WHERE resume_id=?', doc.id);
    if (vis) {
      (d.exp || [])
        .slice(0, 20)
        .forEach((e, i) =>
          this.run(
            'INSERT INTO resume_experiences(resume_id, n, company, role, period) VALUES(?,?,?,?,?)',
            doc.id,
            i,
            clean(e.company, 90),
            clean(e.role, 90),
            clean([e.start, e.now ? 'hozir' : e.end].filter(Boolean).join(' — '), 30)
          )
        );
      (d.edu || [])
        .slice(0, 20)
        .forEach((e, i) =>
          this.run(
            'INSERT INTO resume_education(resume_id, n, school, field, period) VALUES(?,?,?,?,?)',
            doc.id,
            i,
            clean(e.school, 120),
            clean(e.field, 120),
            clean([e.start, e.end].filter(Boolean).join(' — '), 30)
          )
        );
    }
  }
  indexProfile(uid) {
    const p = this.prof(uid);
    const sk = this.rows('SELECT skill FROM candidate_skills WHERE uid=?', uid)
      .map(r => r.skill)
      .join(' ');
    const rs = this.rows(
      'SELECT r.headline, e.role, e.company FROM resumes r LEFT JOIN resume_experiences e ON e.resume_id=r.id WHERE r.uid=? AND r.visible=1',
      uid
    )
      .map(r => [r.headline, r.role, r.company].join(' '))
      .join(' ');
    this.run(
      'UPDATE jobs_profiles SET search=? WHERE uid=?',
      fold(
        [
          p.first,
          p.last,
          p.profession,
          CAT.get(p.category)?.name,
          p.about.slice(0, 300),
          sk,
          rs,
          p.district
        ].join(' ')
      ),
      uid
    );
  }
  indexVac(id) {
    const v = this.row('SELECT * FROM vacancies WHERE id=?', id);
    if (!v) return;
    const c = this.row('SELECT name FROM companies WHERE id=?', v.company_id);
    const sk = this.rows('SELECT skill FROM vacancy_skills WHERE vacancy_id=?', id)
      .map(r => r.skill)
      .join(' ');
    this.run(
      'UPDATE vacancies SET search=? WHERE id=?',
      fold(
        [v.title, c?.name, CAT.get(v.category)?.name, this.regionName(v.region), v.district, sk].join(' ')
      ),
      id
    );
  }
  canPost(uid) {
    const pl = this.plan(uid);
    const active = this.row(
      "SELECT COUNT(*) AS n FROM vacancies WHERE uid=? AND status IN ('active','moderation')",
      uid
    ).n;
    return active < pl.slots
      ? null
      : fail(
          402,
          'slots',
          `Faol vakansiyalar chegarasi: ${pl.slots} ta. Eskisini to‘xtating yoki qo‘shimcha joy oling.`,
          { plan: pl }
        );
  }
  async publish(v) {
    const why = moderate(v);
    const now = Date.now();
    if (why) {
      this.run("UPDATE vacancies SET status='rejected', mod_reason=?, updated=? WHERE id=?", why, now, v.id);
      this.log('vacancy.reject', v.id, why);
      this.notify(
        v.uid,
        'moderation',
        'E’lon moderatsiyadan o‘tmadi',
        `«${v.title}»: ${why}`,
        '/vac/' + v.id
      );
      return { status: 'rejected', reason: why };
    }
    const first = !v.published;
    this.run(
      "UPDATE vacancies SET status='active', mod_reason='', published=CASE WHEN published=0 THEN ? ELSE published END, updated=? WHERE id=?",
      now,
      now,
      v.id
    );
    this.log('vacancy.approve', v.id, 'avtomatik qoidalar');
    if (first) this.fanout(v.id);
    return { status: 'active' };
  }
  fanout(id) {
    const v = this.row('SELECT * FROM vacancies WHERE id=?', id);
    if (!v || v.is_test) return;
    const c = this.row('SELECT name FROM companies WHERE id=?', v.company_id);
    const sent = new Set([v.uid]);
    const follows = this.rows('SELECT uid FROM follows WHERE company_id=? LIMIT 500', v.company_id);
    for (const f of follows) {
      if (sent.has(f.uid) || !this.limit('alert:' + f.uid, 10, DAY)) continue;
      sent.add(f.uid);
      this.notify(f.uid, 'follow', `${c?.name || 'Kompaniya'}: yangi vakansiya`, v.title, '/vac/' + id);
    }
    const al = this.rows(
      `SELECT * FROM alerts WHERE (category='' OR category=?) AND (region='' OR region=?) AND (remote=0 OR ?='remote') LIMIT 2000`,
      v.category,
      v.region,
      v.work
    );
    for (const a of al) {
      if (sent.has(a.uid)) continue;
      if (a.q && !v.search.includes(fold(a.q))) continue;
      if (!this.limit('alert:' + a.uid, 10, DAY)) continue;
      sent.add(a.uid);
      this.notify(a.uid, 'alert', 'Sizga mos yangi vakansiya', `${v.title} — ${c?.name || ''}`, '/vac/' + id);
    }
  }
  convOpen(a, b, kind, ref, vacancy) {
    const [x, y] = a < b ? [a, b] : [b, a];
    let c = this.row('SELECT * FROM conversations WHERE a=? AND b=? AND kind=? AND ref=?', x, y, kind, ref);
    if (!c) {
      const id = rand(16),
        now = Date.now();
      this.run(
        'INSERT INTO conversations(id, a, b, kind, ref, vacancy_id, created, last_at) VALUES(?,?,?,?,?,?,?,?)',
        id,
        x,
        y,
        kind,
        ref,
        vacancy || '',
        now,
        now
      );
      c = this.row('SELECT * FROM conversations WHERE id=?', id);
    }
    return c;
  }
  sysMsg(conv, sender, body) {
    const now = Date.now();
    this.run(
      'INSERT INTO messages(conv, sender, kind, body, created) VALUES(?,?,?,?,?)',
      conv.id,
      sender,
      'system',
      clean(body, 500),
      now
    );
    this.run('UPDATE conversations SET last_at=?, last_text=? WHERE id=?', now, clean(body, 120), conv.id);
    this.push(conv.a, { t: 'msg', conv: conv.id });
    this.push(conv.b, { t: 'msg', conv: conv.id });
  }
  blockedBetween(a, b) {
    return !!this.row(
      'SELECT 1 AS x FROM blocks WHERE (uid=? AND target=?) OR (uid=? AND target=?)',
      a,
      b,
      b,
      a
    );
  }
}

// ---------- amallar ----------
// ---------- qo‘shimcha ko‘rinishlar ----------
Object.assign(OneJobs.prototype, {
  ops: OPS,
  syncCompanyPhone(uid) {
    const p = this.prof(uid),
      c = this.company(uid);
    if (!c) return;
    // Tasdiq belgisi: kompaniya telefoni egasining Telegram orqali tasdiqlangan raqami bilan bir xil bo‘lsa
    const v = p.phone_verified && c.phone && c.phone === p.phone ? 1 : 0;
    if (v !== c.phone_verified) {
      this.run('UPDATE companies SET phone_verified=? WHERE id=?', v, c.id);
      this.run(
        'INSERT INTO company_verifications(id, company_id, uid, kind, status, info, created) VALUES(?,?,?,?,?,?,?)',
        rand(14),
        c.id,
        uid,
        'phone',
        v ? 'approved' : 'revoked',
        v ? c.phone : '',
        Date.now()
      );
      this.log(v ? 'company.verify' : 'company.unverify', c.id, 'telefon (Telegram contact)');
    }
  },
  async companyOut(c, uid, own = false) {
    if (!c) return null;
    let so = {};
    try {
      so = JSON.parse(c.socials || '{}');
    } catch {}
    const rt = this.row(
      "SELECT AVG(stars) AS a, COUNT(*) AS n FROM reviews WHERE target_company=? AND status='visible'",
      c.id
    );
    return {
      id: c.id,
      name: c.name,
      sphere: c.sphere,
      sphereName: CAT.get(c.sphere)?.name || '',
      about: c.about,
      region: c.region,
      regionName: this.regionName(c.region),
      district: c.district,
      address: c.address,
      phone: c.phone,
      website: c.website,
      socials: so,
      logo: c.logo ? await this.furl(c.logo) : '',
      verified: !!c.phone_verified,
      premium: c.premium_until > Date.now(),
      active: this.row("SELECT COUNT(*) AS n FROM vacancies WHERE company_id=? AND status='active'", c.id).n,
      rating: rt.n ? Math.round(rt.a * 10) / 10 : 0,
      reviews: rt.n,
      following: uid
        ? !!this.row('SELECT 1 AS x FROM follows WHERE uid=? AND company_id=?', uid, c.id)
        : false,
      followers: this.row('SELECT COUNT(*) AS n FROM follows WHERE company_id=?', c.id).n,
      own: own && c.owner === uid,
      is_test: !!c.is_test
    };
  },
  async convOut(c, uid) {
    const other = c.a === uid ? c.b : c.a,
      side = c.a === uid ? 'a' : 'b',
      os = side === 'a' ? 'b' : 'a';
    const p = this.prof(other) || {};
    const comp = this.company(other);
    // ish beruvchi tomoni kompaniya nomi bilan ko‘rinadi
    const otherIsEmployer =
      c.kind === 'offer'
        ? !!comp &&
          this.row("SELECT 1 AS x FROM messages WHERE conv=? AND sender=? AND kind='system'", c.id, other)
        : c.kind === 'app'
          ? !!this.row('SELECT 1 AS x FROM applications WHERE id=? AND employer=?', c.ref, other)
          : false;
    const v = c.vacancy_id ? this.row('SELECT title FROM vacancies WHERE id=?', c.vacancy_id) : null;
    const unread = this.row(
      'SELECT COUNT(*) AS n FROM messages WHERE conv=? AND sender<>? AND created>?',
      c.id,
      uid,
      c[side + '_read']
    ).n;
    return {
      id: c.id,
      kind: c.kind,
      ref: c.ref,
      vacancy: c.vacancy_id,
      vacancyTitle: v?.title || '',
      last: c.last_text,
      lastAt: c.last_at,
      unread,
      blockedByMe: !!c[side + '_block'],
      blockedByOther: !!c[os + '_block'],
      other: {
        uid: other,
        name:
          otherIsEmployer && comp
            ? comp.name
            : [p.first, p.last].filter(Boolean).join(' ') || p.tg_name || 'Foydalanuvchi',
        avatar:
          otherIsEmployer && comp?.logo
            ? await this.furl(comp.logo)
            : p.avatar
              ? await this.furl(p.avatar)
              : '',
        employer: !!otherIsEmployer,
        company: otherIsEmployer ? comp?.id : '',
        verified: !!(otherIsEmployer ? comp?.phone_verified : p.phone_verified),
        seen: p.seen || 0
      }
    };
  },
  async msgOut(m) {
    const o = { id: m.id, sender: m.sender, kind: m.kind, body: m.body, created: m.created };
    if (m.file) {
      const f = this.row('SELECT name, mime, size FROM files WHERE id=?', m.file);
      if (f) o.file = { url: await this.furl(m.file), name: f.name, mime: f.mime, size: f.size };
    }
    return o;
  }
});

// ONE JOBS — API amallari (OneJobs DO ichida this bilan chaqiriladi)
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

export const OPS = {
  // ---- umumiy
  async boot(uid, b, me) {
    return json({
      me: this.myProfile(me),
      company: await this.companyOut(this.company(uid), uid, true),
      counts: this.counts(uid),
      plan: this.plan(uid),
      ref: {
        regions: REGIONS.map(([id, name, d]) => ({ id, name, d })),
        categories: CATEGORIES.map(([id, name, ic]) => ({ id, name, ic })),
        schedules: SCHEDULES,
        work: WORK,
        exp: EXPERIENCE,
        start: START,
        appStatus: APP_STATUS,
        products: PRODUCTS.map(([id, name, desc, price, days]) => ({ id, name, desc, price, days }))
      },
      payments: {
        live: false,
        note: 'To‘lov tizimi hali ulanmagan — pullik xizmatlar test rejimida ko‘rsatiladi.'
      }
    });
  },
  async 'profile.save'(uid, b, me) {
    const f = {};
    if ('first' in b) f.first = clean(b.first, 40);
    if ('last' in b) f.last = clean(b.last, 40);
    if ('phone' in b) {
      const ph = b.phone ? normPhone(b.phone) : '';
      if (b.phone && !ph) return fail(400, 'phone', 'Telefon raqami noto‘g‘ri. Masalan: +998 90 123 45 67');
      if (ph !== me.phone) {
        f.phone = ph;
        f.phone_verified = 0;
      }
    }
    if ('region' in b) {
      if (b.region && !REG.has(b.region)) return fail(400, 'region', 'Hudud noto‘g‘ri');
      f.region = b.region || '';
      f.district = '';
    }
    if ('district' in b) {
      const r = REG.get(f.region ?? me.region);
      if (b.district && (!r || !r.d.has(b.district))) return fail(400, 'district', 'Tuman noto‘g‘ri');
      f.district = b.district || '';
    }
    if ('goal' in b && b.goal) {
      if (!['seek', 'hire', 'both'].includes(b.goal)) return fail(400, 'goal', 'Maqsadni tanlang');
      f.goal = b.goal;
      if (!me.onboarded) f.mode = b.goal === 'hire' ? 'hire' : 'seek';
    }
    if ('mode' in b) f.mode = b.mode === 'hire' ? 'hire' : 'seek';
    if ('profession' in b) f.profession = clean(b.profession, 80);
    if ('category' in b) {
      if (b.category && !CAT.has(b.category)) return fail(400, 'cat', 'Kategoriya noto‘g‘ri');
      f.category = b.category || '';
    }
    if ('about' in b) f.about = text(b.about, 1500);
    if ('exp' in b) f.exp = EXP.has(b.exp) ? b.exp : '';
    if ('salary' in b) f.salary = int(b.salary, 0, 500e6);
    if ('schedule' in b) f.schedule = SCH.has(b.schedule) ? b.schedule : '';
    if ('start' in b) f.start_when = STR.has(b.start) ? b.start : '';
    if ('visible' in b) f.visible = b.visible ? 1 : 0;
    if ('showPhone' in b) f.show_phone = b.showPhone ? 1 : 0;
    if ('notify' in b) f.notify = b.notify ? 1 : 0;
    if (b.onboard) {
      const first = f.first ?? me.first,
        phone = f.phone ?? me.phone,
        region = f.region ?? me.region,
        goal = f.goal ?? me.goal;
      if (!first) return fail(400, 'first', 'Ismingizni kiriting');
      if (!phone) return fail(400, 'phone', 'Telefon raqamini kiriting');
      if (!region) return fail(400, 'region', 'Hududni tanlang');
      if (!goal) return fail(400, 'goal', 'Maqsadni tanlang');
      f.onboarded = 1;
    }
    if (f.visible && !(f.profession ?? me.profession))
      return fail(400, 'profession', 'Katalogda ko‘rinish uchun kasbingizni yozing');
    const keys = Object.keys(f);
    if (keys.length)
      this.run(
        `UPDATE jobs_profiles SET ${keys.map(k => k + '=?').join(', ')}, updated=? WHERE uid=?`,
        ...keys.map(k => f[k]),
        Date.now(),
        uid
      );
    if (Array.isArray(b.skills)) {
      const sk = [...new Set(b.skills.map(s => clean(s, 40)).filter(Boolean))].slice(0, 20);
      this.run('DELETE FROM candidate_skills WHERE uid=?', uid);
      sk.forEach(s => this.run('INSERT OR IGNORE INTO candidate_skills(uid, skill) VALUES(?,?)', uid, s));
    }
    this.indexProfile(uid);
    if ('phone' in f) this.syncCompanyPhone(uid);
    return json({ ok: true, me: this.myProfile(this.prof(uid)) });
  },
  async 'profile.phone'(uid, b, me, req) {
    const phone = req.headers.get('X-Phone');
    if (!phone) return fail(400, 'contact', 'Telefon tasdiqlanmadi');
    this.run(
      'UPDATE jobs_profiles SET phone=?, phone_verified=1, updated=? WHERE uid=?',
      phone,
      Date.now(),
      uid
    );
    this.syncCompanyPhone(uid);
    return json({ ok: true, me: this.myProfile(this.prof(uid)) });
  },
  async 'profile.avatar'(uid, b, me) {
    if (b.remove) {
      this.dropFile(me.avatar);
      this.run("UPDATE jobs_profiles SET avatar='' WHERE uid=?", uid);
      return json({ ok: true, avatar: '' });
    }
    const f = this.decode(b);
    if (f.err) return f.err;
    if (!IMG.includes(f.mime)) return fail(400, 'type', 'Rasm yuklang (JPG, PNG yoki WEBP)');
    if (f.bin.length > 1.2e6) return fail(413, 'big', 'Rasm 1 MB dan kichik bo‘lsin');
    const s = this.saveFile(uid, 'avatar', '', f.name, f.mime, f.bin);
    if (s.err) return s.err;
    this.dropFile(me.avatar);
    this.run('UPDATE jobs_profiles SET avatar=? WHERE uid=?', s.id, uid);
    return json({ ok: true, avatar: await this.furl(s.id) });
  },
  async 'profile.get'(uid, b, me) {
    return json({
      me: this.myProfile(me),
      avatar: me.avatar ? await this.furl(me.avatar) : '',
      counts: this.counts(uid),
      plan: this.plan(uid),
      company: await this.companyOut(this.company(uid), uid, true)
    });
  },

  // ---- vakansiyalar (ish qidiruvchi)
  async 'vac.search'(uid, b) {
    const w = ["v.status='active'"],
      a = [];
    const q = fold(clean(b.q, 80));
    if (q) for (const t of q.split(' ').slice(0, 5)) (w.push('v.search LIKE ?'), a.push('%' + t + '%'));
    if (CAT.has(b.category)) (w.push('v.category=?'), a.push(b.category));
    if (REG.has(b.region)) {
      w.push('v.region=?');
      a.push(b.region);
      if (b.district && REG.get(b.region).d.has(b.district)) (w.push('v.district=?'), a.push(b.district));
    }
    if (b.company && sid(b.company)) (w.push('v.company_id=?'), a.push(b.company));
    const smin = int(b.salary, 0, 500e6);
    if (smin) (w.push('(v.salary_max>=? OR v.salary_min>=?)'), a.push(smin, smin));
    const f = new Set(Array.isArray(b.filters) ? b.filters : []);
    const sched = ['full', 'part', 'shift', 'daily', 'flex'].filter(s => f.has(s) || b.schedule === s);
    if (sched.length) (w.push(`v.schedule IN (${sched.map(() => '?').join(',')})`), a.push(...sched));
    if (f.has('negotiable')) w.push('v.negotiable=1');
    if (f.has('noexp') || b.exp === 'none') w.push("v.exp='none'");
    else if (EXP.has(b.exp)) (w.push('v.exp=?'), a.push(b.exp));
    if (f.has('remote') || b.work === 'remote') w.push("v.work='remote'");
    else if (WRK.has(b.work)) (w.push('v.work=?'), a.push(b.work));
    const now = Date.now();
    const order =
      b.sort === 'salary'
        ? 'COALESCE(NULLIF(v.salary_max,0), v.salary_min) DESC, v.published DESC'
        : `(v.vip_until>${now}) DESC, MAX(v.published, v.boosted) DESC`;
    const page = int(b.page, 0, 50),
      per = 20;
    const total = this.row(`SELECT COUNT(*) AS n FROM vacancies v WHERE ${w.join(' AND ')}`, ...a).n;
    const list = this.rows(
      `SELECT v.* FROM vacancies v WHERE ${w.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`,
      ...a,
      per,
      page * per
    );
    return json({
      total,
      page,
      items: await Promise.all(list.map(v => this.cardVac(v, uid))),
      more: (page + 1) * per < total
    });
  },
  async 'vac.home'(uid, b, me) {
    const now = Date.now();
    const act = "status='active'";
    const order = `(vip_until>${now}) DESC, MAX(published, boosted) DESC`;
    const card = list => Promise.all(list.map(v => this.cardVac(v, uid)));
    let rec = [];
    if (me.category || me.profession) {
      const t = fold(me.profession)
        .split(' ')
        .filter(s => s.length > 2)[0];
      rec = this.rows(
        `SELECT * FROM vacancies WHERE ${act} AND uid<>? AND (category=? ${t ? 'OR search LIKE ?' : ''}) ORDER BY (region=?) DESC, ${order} LIMIT 8`,
        uid,
        me.category,
        ...(t ? ['%' + t + '%'] : []),
        me.region
      );
    }
    const fresh = this.rows(`SELECT * FROM vacancies WHERE ${act} ORDER BY ${order} LIMIT 10`);
    const near = me.region
      ? this.rows(
          `SELECT * FROM vacancies WHERE ${act} AND region=? ORDER BY ${me.district ? '(district=?) DESC, ' : ''}${order} LIMIT 8`,
          me.region,
          ...(me.district ? [me.district] : [])
        )
      : [];
    const pop = this.rows(
      `SELECT category, COUNT(*) AS n FROM vacancies WHERE ${act} GROUP BY category ORDER BY n DESC LIMIT 8`
    );
    const comps = this.rows(
      `SELECT c.*, (SELECT COUNT(*) FROM vacancies v WHERE v.company_id=c.id AND v.status='active') AS n FROM companies c WHERE c.phone_verified=1 AND n>0 ORDER BY (c.premium_until>${now}) DESC, n DESC LIMIT 10`
    );
    const recent = this.rows(
      `SELECT v.* FROM views w JOIN vacancies v ON v.id=w.vacancy_id WHERE w.uid=? AND v.status='active' ORDER BY w.at DESC LIMIT 8`,
      uid
    );
    const stats = {
      vacancies: this.row(`SELECT COUNT(*) AS n FROM vacancies WHERE ${act}`).n,
      companies: this.row('SELECT COUNT(*) AS n FROM companies').n,
      candidates: this.row("SELECT COUNT(*) AS n FROM jobs_profiles WHERE visible=1 AND profession<>''").n
    };
    return json({
      recommended: await card(rec),
      fresh: await card(fresh),
      near: await card(near),
      recent: await card(recent),
      popular: pop.map(r => ({
        id: r.category,
        name: CAT.get(r.category)?.name,
        ic: CAT.get(r.category)?.ic,
        n: r.n
      })),
      companies: await Promise.all(comps.map(c => this.companyOut(c, uid))),
      stats,
      counts: this.counts(uid)
    });
  },
  async 'vac.get'(uid, b) {
    const v = this.row('SELECT * FROM vacancies WHERE id=?', sid(b.id));
    if (
      !v ||
      v.status === 'deleted' ||
      (v.status !== 'active' &&
        v.uid !== uid &&
        !this.row('SELECT 1 AS x FROM applications WHERE vacancy_id=? AND uid=?', v?.id, uid))
    )
      return fail(404, 'nf', 'Vakansiya topilmadi yoki yopilgan');
    if (v.uid !== uid) {
      const seen = this.row('SELECT at FROM views WHERE uid=? AND vacancy_id=?', uid, v.id);
      if (!seen || Date.now() - seen.at > 6 * 3600e3)
        this.run('UPDATE vacancies SET views=views+1 WHERE id=?', v.id);
      this.run('INSERT OR REPLACE INTO views(uid, vacancy_id, at) VALUES(?,?,?)', uid, v.id, Date.now());
      this.run(
        'DELETE FROM views WHERE uid=? AND vacancy_id NOT IN (SELECT vacancy_id FROM views WHERE uid=? ORDER BY at DESC LIMIT 30)',
        uid,
        uid
      );
    }
    const o = await this.cardVac(v, uid, true);
    const c = this.row('SELECT * FROM companies WHERE id=?', v.company_id);
    o.companyFull = await this.companyOut(c, uid);
    o.similar = await Promise.all(
      this.rows(
        "SELECT * FROM vacancies WHERE status='active' AND category=? AND id<>? ORDER BY published DESC LIMIT 4",
        v.category,
        v.id
      ).map(x => this.cardVac(x, uid))
    );
    return json({ vacancy: o });
  },
  async 'save.toggle'(uid, b) {
    const on = !!b.on,
      now = Date.now();
    if (b.kind === 'job') {
      const id = sid(b.id);
      if (!id || !this.row('SELECT 1 AS x FROM vacancies WHERE id=?', id))
        return fail(404, 'nf', 'Topilmadi');
      if (on) {
        if (this.row('SELECT COUNT(*) AS n FROM saved_jobs WHERE uid=?', uid).n >= 300)
          return fail(400, 'limit', 'Saqlanganlar ko‘payib ketdi (300). Eskilarini o‘chiring.');
        this.run('INSERT OR IGNORE INTO saved_jobs(uid, vacancy_id, created) VALUES(?,?,?)', uid, id, now);
      } else this.run('DELETE FROM saved_jobs WHERE uid=? AND vacancy_id=?', uid, id);
    } else if (b.kind === 'cand') {
      const id = uidOk(b.id);
      if (!id || id === uid || !this.row('SELECT 1 AS x FROM jobs_profiles WHERE uid=?', id))
        return fail(404, 'nf', 'Topilmadi');
      if (on) {
        const lim = this.plan(uid).searchPro ? 5000 : SAVED_CAND_FREE;
        if (this.row('SELECT COUNT(*) AS n FROM saved_candidates WHERE uid=?', uid).n >= lim)
          return fail(402, 'limit', `Bepul tarifda ${lim} ta nomzod saqlanadi`);
        this.run('INSERT OR IGNORE INTO saved_candidates(uid, cand, created) VALUES(?,?,?)', uid, id, now);
      } else this.run('DELETE FROM saved_candidates WHERE uid=? AND cand=?', uid, id);
    } else if (b.kind === 'company') {
      const id = sid(b.id);
      if (!id || !this.row('SELECT 1 AS x FROM companies WHERE id=?', id))
        return fail(404, 'nf', 'Topilmadi');
      if (on) this.run('INSERT OR IGNORE INTO follows(uid, company_id, created) VALUES(?,?,?)', uid, id, now);
      else this.run('DELETE FROM follows WHERE uid=? AND company_id=?', uid, id);
    } else return fail(400, 'bad', 'Noto‘g‘ri tur');
    return json({ ok: true, on });
  },
  async 'saved.list'(uid) {
    const jobs = this.rows(
      "SELECT v.* FROM saved_jobs s JOIN vacancies v ON v.id=s.vacancy_id WHERE s.uid=? AND v.status<>'deleted' ORDER BY s.created DESC LIMIT 300",
      uid
    );
    const cands = this.rows(
      'SELECT p.* FROM saved_candidates s JOIN jobs_profiles p ON p.uid=s.cand WHERE s.uid=? ORDER BY s.created DESC LIMIT 300',
      uid
    );
    const comps = this.rows(
      'SELECT c.* FROM follows f JOIN companies c ON c.id=f.company_id WHERE f.uid=? ORDER BY f.created DESC',
      uid
    );
    return json({
      jobs: await Promise.all(jobs.map(v => this.cardVac(v, uid))),
      candidates: await Promise.all(cands.map(p => this.cardCand(p, uid))),
      companies: await Promise.all(comps.map(c => this.companyOut(c, uid))),
      alerts: this.rows('SELECT * FROM alerts WHERE uid=? ORDER BY created DESC', uid)
    });
  },
  async 'alert.save'(uid, b) {
    if (this.row('SELECT COUNT(*) AS n FROM alerts WHERE uid=?', uid).n >= 10)
      return fail(400, 'limit', 'Ko‘pi bilan 10 ta obuna');
    const q = clean(b.q, 60),
      cat = CAT.has(b.category) ? b.category : '',
      reg = REG.has(b.region) ? b.region : '';
    if (!q && !cat && !reg && !b.remote) return fail(400, 'empty', 'Kamida bitta shart tanlang');
    const id = rand(12);
    this.run(
      'INSERT INTO alerts(id, uid, q, category, region, remote, created) VALUES(?,?,?,?,?,?,?)',
      id,
      uid,
      q,
      cat,
      reg,
      b.remote ? 1 : 0,
      Date.now()
    );
    return json({ ok: true, id });
  },
  async 'alert.del'(uid, b) {
    this.run('DELETE FROM alerts WHERE id=? AND uid=?', sid(b.id), uid);
    return json({ ok: true });
  },

  // ---- CV
  async 'cv.list'(uid) {
    const r = await this.cvCall(uid, 'list');
    if (!r) return json({ docs: [], plan: null, available: false });
    const docs = (r.docs || []).filter(d => d.kind === 'cv');
    const keep = new Set(docs.map(d => d.id));
    for (const old of this.rows('SELECT id FROM resumes WHERE uid=?', uid))
      if (!keep.has(old.id)) this.run('DELETE FROM resumes WHERE id=?', old.id);
    for (const d of docs) this.syncResume(uid, d);
    this.indexProfile(uid);
    const vis = new Map(
      this.rows('SELECT id, visible FROM resumes WHERE uid=?', uid).map(x => [x.id, !!x.visible])
    );
    return json({
      available: true,
      plan: r.plan,
      docs: docs.map(d => ({
        id: d.id,
        title: d.title,
        tpl: d.tpl,
        updated: d.updated,
        visible: vis.get(d.id) || false,
        ...this.cvSummary(d.data)
      }))
    });
  },
  async 'cv.visible'(uid, b) {
    const r = await this.cvCall(uid, 'get?id=' + encodeURIComponent(sid(b.id)));
    if (!r || !r.doc) return fail(404, 'nf', 'CV topilmadi');
    this.syncResume(uid, r.doc, !!b.on);
    this.indexProfile(uid);
    return json({ ok: true, visible: !!b.on });
  },

  // ---- arizalar
  async 'app.create'(uid, b, me) {
    const v = this.row("SELECT * FROM vacancies WHERE id=? AND status='active'", sid(b.vacancy));
    if (!v) return fail(404, 'nf', 'Vakansiya topilmadi yoki yopilgan');
    if (v.uid === uid) return fail(400, 'own', 'O‘z vakansiyangizga ariza yuborib bo‘lmaydi');
    if (this.row('SELECT 1 AS x FROM applications WHERE vacancy_id=? AND uid=?', v.id, uid))
      return fail(409, 'dup', 'Bu vakansiyaga ariza allaqachon yuborilgan');
    if (this.blockedBetween(uid, v.uid))
      return fail(403, 'blocked', 'Bu ish beruvchi bilan aloqa cheklangan');
    if (!this.limit('apply:' + uid, 40, DAY))
      return fail(429, 'rate', 'Bugun juda ko‘p ariza yubordingiz. Ertaga davom eting.');
    const phone = normPhone(b.phone || me.phone);
    if (!phone) return fail(400, 'phone', 'Telefon raqamini tasdiqlang');
    if (phone !== me.phone)
      this.run('UPDATE jobs_profiles SET phone=?, phone_verified=0 WHERE uid=?', phone, uid);
    let cv = '',
      rid = '';
    if (b.cv) {
      const r = await this.cvCall(uid, 'get?id=' + encodeURIComponent(sid(b.cv)));
      if (!r || !r.doc) return fail(404, 'cv', 'CV topilmadi. ONE CV’da qayta saqlang.');
      rid = r.doc.id;
      cv = JSON.stringify({ title: r.doc.title, tpl: r.doc.tpl, data: r.doc.data });
    }
    const id = rand(16),
      now = Date.now();
    this.run(
      'INSERT INTO applications(id, vacancy_id, uid, employer, resume_id, cv, message, phone, status, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id,
      v.id,
      uid,
      v.uid,
      rid,
      cv,
      text(b.message, 1000),
      phone,
      'new',
      now,
      now
    );
    const name = [me.first, me.last].filter(Boolean).join(' ') || me.tg_name;
    this.notify(v.uid, 'application', 'Yangi ariza', `${name} — «${v.title}»`, '/app/' + id);
    this.push(v.uid, { t: 'counts' });
    return json({ ok: true, id });
  },
  async 'app.mine'(uid) {
    const list = this.rows(
      'SELECT a.*, v.title, v.company_id FROM applications a JOIN vacancies v ON v.id=a.vacancy_id WHERE a.uid=? ORDER BY a.updated DESC LIMIT 200',
      uid
    );
    return json({
      items: await Promise.all(
        list.map(async a => {
          const c =
            this.row('SELECT name, logo, phone_verified FROM companies WHERE id=?', a.company_id) || {};
          return {
            id: a.id,
            vacancy: a.vacancy_id,
            title: a.title,
            status: a.status,
            created: a.created,
            updated: a.updated,
            company: {
              name: c.name,
              logo: c.logo ? await this.furl(c.logo) : '',
              verified: !!c.phone_verified
            }
          };
        })
      )
    });
  },
  async 'app.forEmployer'(uid, b) {
    const w = ['a.employer=?'],
      a = [uid];
    if (sid(b.vacancy)) (w.push('a.vacancy_id=?'), a.push(b.vacancy));
    if (AST.has(b.status)) (w.push('a.status=?'), a.push(b.status));
    const list = this.rows(
      `SELECT a.id, a.vacancy_id, a.uid, a.status, a.seen, a.created, a.resume_id, a.cv<>'' AS hascv, v.title FROM applications a JOIN vacancies v ON v.id=a.vacancy_id WHERE ${w.join(' AND ')} ORDER BY a.seen ASC, a.created DESC LIMIT 300`,
      ...a
    );
    return json({
      items: await Promise.all(
        list.map(async x => {
          const p = this.prof(x.uid);
          return {
            id: x.id,
            vacancy: x.vacancy_id,
            title: x.title,
            status: x.status,
            seen: !!x.seen,
            created: x.created,
            hasCv: !!x.hascv,
            cand: await this.cardCand(p, uid)
          };
        })
      )
    });
  },
  async 'app.get'(uid, b) {
    const x = this.row('SELECT * FROM applications WHERE id=?', sid(b.id));
    if (!x || (x.uid !== uid && x.employer !== uid)) return fail(404, 'nf', 'Ariza topilmadi');
    const v = this.row('SELECT * FROM vacancies WHERE id=?', x.vacancy_id);
    const isEmp = x.employer === uid;
    if (isEmp && !x.seen) {
      this.run('UPDATE applications SET seen=1 WHERE id=?', x.id);
      if (x.status === 'new') {
        this.run("UPDATE applications SET status='review', updated=? WHERE id=?", Date.now(), x.id);
        x.status = 'review';
        this.notify(x.uid, 'status', 'Arizangiz ko‘rib chiqilmoqda', `«${v.title}»`, '/myapp/' + x.id);
      }
    }
    let cv = null;
    try {
      cv = x.cv ? JSON.parse(x.cv) : null;
    } catch {}
    const conv = this.row("SELECT id FROM conversations WHERE kind='app' AND ref=?", x.id);
    const myReview = this.row(
      'SELECT stars, body, created FROM reviews WHERE application_id=? AND author=?',
      x.id,
      uid
    );
    const canReview =
      x.status === 'accepted' && x.accepted_at && Date.now() - x.accepted_at > DAY && !myReview;
    return json({
      app: {
        id: x.id,
        status: x.status,
        created: x.created,
        updated: x.updated,
        message: x.message,
        phone: isEmp ? x.phone : x.phone,
        cv,
        isEmployer: isEmp,
        vacancy: await this.cardVac(v, uid),
        cand: await this.cardCand(this.prof(x.uid), uid),
        conv: conv?.id || '',
        review: myReview,
        canReview,
        reviewWhen: x.status === 'accepted' && !myReview && !canReview ? x.accepted_at + DAY : 0
      }
    });
  },
  async 'app.status'(uid, b) {
    const x = this.row('SELECT * FROM applications WHERE id=? AND employer=?', sid(b.id), uid);
    if (!x) return fail(404, 'nf', 'Ariza topilmadi');
    if (!AST.has(b.status) || b.status === 'new') return fail(400, 'bad', 'Holat noto‘g‘ri');
    if (x.status === b.status) return json({ ok: true });
    const now = Date.now();
    this.run(
      "UPDATE applications SET status=?, seen=1, updated=?, accepted_at=CASE WHEN ?='accepted' AND accepted_at=0 THEN ? ELSE accepted_at END WHERE id=?",
      b.status,
      now,
      b.status,
      now,
      x.id
    );
    const v = this.row('SELECT title FROM vacancies WHERE id=?', x.vacancy_id);
    const label = AST.get(b.status);
    this.notify(
      x.uid,
      'status',
      `Ariza holati: ${label}`,
      `«${v.title}»${b.note ? ' — ' + clean(b.note, 200) : ''}`,
      '/myapp/' + x.id
    );
    if (b.status === 'interview' || b.note) {
      const c = this.convOpen(uid, x.uid, 'app', x.id, x.vacancy_id);
      this.sysMsg(c, uid, `${label}${b.note ? ': ' + clean(b.note, 300) : ''}`);
    }
    return json({ ok: true });
  },

  // ---- ish beruvchi
  async 'company.save'(uid, b, me) {
    const name = clean(b.name, 80);
    if (name.length < 2) return fail(400, 'name', 'Kompaniya nomini kiriting');
    if (b.region && !REG.has(b.region)) return fail(400, 'region', 'Hudud noto‘g‘ri');
    if (b.district && !REG.get(b.region)?.d.has(b.district)) return fail(400, 'district', 'Tuman noto‘g‘ri');
    if (b.sphere && !CAT.has(b.sphere)) return fail(400, 'cat', 'Soha noto‘g‘ri');
    const phone = b.phone ? normPhone(b.phone) : '';
    if (b.phone && !phone) return fail(400, 'phone', 'Telefon raqami noto‘g‘ri');
    const site = clean(b.website, 120);
    if (site && !/^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(site))
      return fail(400, 'site', 'Veb-sayt manzili noto‘g‘ri');
    const so = b.socials || {};
    const socials = JSON.stringify({
      telegram: clean(so.telegram, 60).replace(/^https?:\/\/t\.me\//, '@'),
      instagram: clean(so.instagram, 60),
      facebook: clean(so.facebook, 100)
    });
    const now = Date.now(),
      c = this.company(uid);
    const vals = [
      name,
      b.sphere || '',
      text(b.about, 2000),
      b.region || '',
      b.district || '',
      clean(b.address, 160),
      phone,
      site,
      socials
    ];
    let id = c?.id;
    if (c)
      this.run(
        'UPDATE companies SET name=?, sphere=?, about=?, region=?, district=?, address=?, phone=?, website=?, socials=?, updated=? WHERE id=?',
        ...vals,
        now,
        c.id
      );
    else {
      id = rand(14);
      this.run(
        'INSERT INTO companies(id, owner, name, sphere, about, region, district, address, phone, website, socials, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id,
        uid,
        ...vals,
        now,
        now
      );
    }
    this.syncCompanyPhone(uid);
    for (const v of this.rows('SELECT id FROM vacancies WHERE company_id=?', id)) this.indexVac(v.id);
    return json({ ok: true, company: await this.companyOut(this.company(uid), uid, true) });
  },
  async 'company.logo'(uid, b) {
    const c = this.company(uid);
    if (!c) return fail(400, 'company', 'Avval kompaniya profilini saqlang');
    if (b.remove) {
      this.dropFile(c.logo);
      this.run("UPDATE companies SET logo='' WHERE id=?", c.id);
      return json({ ok: true, logo: '' });
    }
    const f = this.decode(b);
    if (f.err) return f.err;
    if (!IMG.includes(f.mime)) return fail(400, 'type', 'Logotip rasm bo‘lsin (JPG, PNG yoki WEBP)');
    if (f.bin.length > 1.2e6) return fail(413, 'big', 'Logotip 1 MB dan kichik bo‘lsin');
    const s = this.saveFile(uid, 'logo', '', f.name, f.mime, f.bin);
    if (s.err) return s.err;
    this.dropFile(c.logo);
    this.run('UPDATE companies SET logo=? WHERE id=?', s.id, c.id);
    return json({ ok: true, logo: await this.furl(s.id) });
  },
  async 'company.get'(uid, b) {
    const c = this.row('SELECT * FROM companies WHERE id=?', sid(b.id));
    if (!c) return fail(404, 'nf', 'Kompaniya topilmadi');
    const o = await this.companyOut(c, uid, c.owner === uid);
    const list = this.rows(
      "SELECT * FROM vacancies WHERE company_id=? AND status='active' ORDER BY published DESC LIMIT 50",
      c.id
    );
    o.vacancies = await Promise.all(list.map(v => this.cardVac(v, uid)));
    o.reviewsList = this.rows(
      "SELECT r.stars, r.body, r.created, r.id, p.first, p.tg_name FROM reviews r JOIN jobs_profiles p ON p.uid=r.author WHERE r.target_company=? AND r.status='visible' ORDER BY r.created DESC LIMIT 30",
      c.id
    ).map(r => ({
      id: r.id,
      stars: r.stars,
      body: r.body,
      created: r.created,
      author: r.first || r.tg_name || 'Foydalanuvchi'
    }));
    return json({ company: o });
  },
  async 'emp.dash'(uid) {
    const c = this.company(uid);
    const n = q => this.row(q, uid).n;
    return json({
      company: await this.companyOut(c, uid, true),
      plan: this.plan(uid),
      stats: {
        active: n("SELECT COUNT(*) AS n FROM vacancies WHERE uid=? AND status='active'"),
        apps: n('SELECT COUNT(*) AS n FROM applications WHERE employer=?'),
        newApps: n('SELECT COUNT(*) AS n FROM applications WHERE employer=? AND seen=0'),
        seen: n('SELECT COUNT(*) AS n FROM applications WHERE employer=? AND seen=1'),
        saved: n('SELECT COUNT(*) AS n FROM saved_candidates WHERE uid=?'),
        msgs: this.counts(uid).msgs,
        views: this.row('SELECT COALESCE(SUM(views),0) AS n FROM vacancies WHERE uid=?', uid).n
      },
      recent: await Promise.all(
        this.rows(
          'SELECT a.id, a.uid, a.status, a.seen, a.created, v.title FROM applications a JOIN vacancies v ON v.id=a.vacancy_id WHERE a.employer=? ORDER BY a.created DESC LIMIT 5',
          uid
        ).map(async x => ({
          id: x.id,
          title: x.title,
          status: x.status,
          seen: !!x.seen,
          created: x.created,
          cand: await this.cardCand(this.prof(x.uid), uid)
        }))
      )
    });
  },
  async 'vac.mine'(uid) {
    const list = this.rows(
      "SELECT * FROM vacancies WHERE uid=? AND status<>'deleted' ORDER BY updated DESC",
      uid
    );
    return json({
      items: await Promise.all(
        list.map(async v => ({
          ...(await this.cardVac(v, uid)),
          mod_reason: v.mod_reason,
          views: v.views,
          apps: this.row('SELECT COUNT(*) AS n FROM applications WHERE vacancy_id=?', v.id).n,
          newApps: this.row('SELECT COUNT(*) AS n FROM applications WHERE vacancy_id=? AND seen=0', v.id).n
        }))
      ),
      plan: this.plan(uid)
    });
  },
  async 'vac.save'(uid, b, me) {
    const c = this.company(uid);
    if (!c) return fail(400, 'company', 'Avval kompaniya profilini yarating');
    const v = {
      title: clean(b.title, 90),
      category: b.category,
      region: b.region,
      district: b.district || '',
      address: clean(b.address, 160),
      salary_min: int(b.salary_min, 0, 1e9),
      salary_max: int(b.salary_max, 0, 1e9),
      negotiable: b.negotiable ? 1 : 0,
      schedule: b.schedule,
      work: b.work,
      exp: b.exp,
      duties: text(b.duties, 3000),
      reqs: text(b.reqs, 3000),
      benefits: text(b.benefits, 2000),
      contact: JSON.stringify({
        name: clean(b.contact?.name, 60),
        phone: b.contact?.phone ? normPhone(b.contact.phone) : '',
        telegram: clean(b.contact?.telegram, 40)
      })
    };
    if (v.title.length < 3) return fail(400, 'title', 'Lavozim nomini kiriting');
    if (!CAT.has(v.category)) return fail(400, 'category', 'Kategoriyani tanlang');
    if (!REG.has(v.region)) return fail(400, 'region', 'Viloyatni tanlang');
    if (v.district && !REG.get(v.region).d.has(v.district)) return fail(400, 'district', 'Tuman noto‘g‘ri');
    if (!SCH.has(v.schedule)) return fail(400, 'schedule', 'Ish jadvalini tanlang');
    if (!WRK.has(v.work)) return fail(400, 'work', 'Ish turini tanlang');
    if (!EXP.has(v.exp)) return fail(400, 'exp', 'Tajriba talabini tanlang');
    if (v.duties.length < 20) return fail(400, 'duties', 'Vazifalarni batafsilroq yozing (kamida 20 belgi)');
    if (!v.negotiable && !v.salary_min && !v.salary_max)
      return fail(400, 'salary', 'Maoshni kiriting yoki «Kelishiladi»ni belgilang');
    if (b.contact?.phone && !JSON.parse(v.contact).phone)
      return fail(400, 'cphone', 'Aloqa telefoni noto‘g‘ri');
    const skills = Array.isArray(b.skills)
      ? [...new Set(b.skills.map(s => clean(s, 40)).filter(Boolean))].slice(0, 15)
      : [];
    const now = Date.now();
    const draft = !!b.draft;
    let id = sid(b.id),
      prev = id
        ? this.row("SELECT * FROM vacancies WHERE id=? AND uid=? AND status<>'deleted'", id, uid)
        : null;
    if (id && !prev) return fail(404, 'nf', 'Vakansiya topilmadi');
    if (!draft && (!prev || !['active', 'moderation'].includes(prev.status))) {
      const bad = this.canPost(uid);
      if (bad) return bad;
    }
    if (!draft && !me.phone_verified)
      return fail(
        403,
        'verify',
        'E’lon joylashtirish uchun telefon raqamingizni Telegram orqali tasdiqlang (soxta e’lonlardan himoya).'
      );
    if (!draft && !this.limit('post:' + uid, 10, DAY))
      return fail(429, 'rate', 'Bugun juda ko‘p e’lon joylashtirildi. Ertaga davom eting.');
    const cols = [
      'title',
      'category',
      'region',
      'district',
      'address',
      'salary_min',
      'salary_max',
      'negotiable',
      'schedule',
      'work',
      'exp',
      'duties',
      'reqs',
      'benefits',
      'contact'
    ];
    if (prev)
      this.run(
        `UPDATE vacancies SET ${cols.map(k => k + '=?').join(', ')}, company_id=?, status=?, updated=? WHERE id=?`,
        ...cols.map(k => v[k]),
        c.id,
        draft ? 'draft' : 'moderation',
        now,
        id
      );
    else {
      id = rand(14);
      this.run(
        `INSERT INTO vacancies(id, company_id, uid, ${cols.join(', ')}, status, created, updated) VALUES(?,?,?,${cols.map(() => '?').join(',')},?,?,?)`,
        id,
        c.id,
        uid,
        ...cols.map(k => v[k]),
        draft ? 'draft' : 'moderation',
        now,
        now
      );
    }
    this.run('DELETE FROM vacancy_skills WHERE vacancy_id=?', id);
    skills.forEach(s =>
      this.run('INSERT OR IGNORE INTO vacancy_skills(vacancy_id, skill) VALUES(?,?)', id, s)
    );
    this.indexVac(id);
    if (draft) return json({ ok: true, id, status: 'draft' });
    const res = await this.publish(this.row('SELECT * FROM vacancies WHERE id=?', id));
    return json({ ok: true, id, ...res });
  },
  async 'vac.status'(uid, b) {
    const v = this.row("SELECT * FROM vacancies WHERE id=? AND uid=? AND status<>'deleted'", sid(b.id), uid);
    if (!v) return fail(404, 'nf', 'Vakansiya topilmadi');
    const now = Date.now();
    if (b.action === 'pause') {
      if (v.status !== 'active') return fail(400, 'bad', 'Faqat faol e’lon to‘xtatiladi');
      this.run("UPDATE vacancies SET status='paused', updated=? WHERE id=?", now, v.id);
    } else if (b.action === 'resume') {
      if (!['paused', 'closed'].includes(v.status))
        return fail(400, 'bad', 'Bu e’lonni qayta yoqib bo‘lmaydi');
      const bad = this.canPost(uid);
      if (bad) return bad;
      return json({ ok: true, ...(await this.publish(v)) });
    } else if (b.action === 'close') {
      this.run("UPDATE vacancies SET status='closed', updated=? WHERE id=?", now, v.id);
    } else if (b.action === 'delete') {
      this.run("UPDATE vacancies SET status='deleted', updated=? WHERE id=?", now, v.id);
      this.run('DELETE FROM saved_jobs WHERE vacancy_id=?', v.id);
    } else return fail(400, 'bad', 'Noma’lum amal');
    return json({ ok: true });
  },

  // ---- ishchilar katalogi
  async 'cand.search'(uid, b) {
    const w = ['p.visible=1', "p.profession<>''", 'p.blocked=0', 'p.uid<>?'],
      a = [uid];
    const q = fold(clean(b.q, 80));
    if (q) for (const t of q.split(' ').slice(0, 5)) (w.push('p.search LIKE ?'), a.push('%' + t + '%'));
    if (CAT.has(b.category)) (w.push('p.category=?'), a.push(b.category));
    if (REG.has(b.region)) {
      w.push('p.region=?');
      a.push(b.region);
      if (b.district && REG.get(b.region).d.has(b.district)) (w.push('p.district=?'), a.push(b.district));
    }
    if (EXP.has(b.exp)) (w.push('p.exp=?'), a.push(b.exp));
    if (SCH.has(b.schedule)) (w.push('p.schedule=?'), a.push(b.schedule));
    if (STR.has(b.start)) (w.push('p.start_when=?'), a.push(b.start));
    const smax = int(b.salary, 0, 500e6);
    if (smax) (w.push('p.salary>0 AND p.salary<=?'), a.push(smax));
    const sk = Array.isArray(b.skills)
      ? b.skills
          .map(s => clean(s, 40))
          .filter(Boolean)
          .slice(0, 5)
      : [];
    for (const s of sk)
      (w.push('EXISTS(SELECT 1 FROM candidate_skills cs WHERE cs.uid=p.uid AND cs.skill LIKE ?)'),
        a.push('%' + s + '%'));
    if (b.hasCv) w.push('EXISTS(SELECT 1 FROM resumes r WHERE r.uid=p.uid AND r.visible=1)');
    if (b.verified) w.push('p.phone_verified=1');
    const page = int(b.page, 0, 50),
      per = 20;
    const total = this.row(`SELECT COUNT(*) AS n FROM jobs_profiles p WHERE ${w.join(' AND ')}`, ...a).n;
    const list = this.rows(
      `SELECT p.* FROM jobs_profiles p WHERE ${w.join(' AND ')} ORDER BY p.phone_verified DESC, p.updated DESC LIMIT ? OFFSET ?`,
      ...a,
      per,
      page * per
    );
    return json({
      total,
      page,
      more: (page + 1) * per < total,
      items: await Promise.all(list.map(p => this.cardCand(p, uid)))
    });
  },
  async 'cand.get'(uid, b) {
    const id = uidOk(b.uid);
    const p = id && this.prof(id);
    // nomzod profili: katalogda ochiq bo‘lsa, yoki sizning vakansiyangizga ariza yuborgan bo‘lsa, yoki o‘zingiz
    const applied = p
      ? this.row('SELECT id FROM applications WHERE uid=? AND employer=? ORDER BY created DESC', id, uid)
      : null;
    if (!p || (p.uid !== uid && !(p.visible && p.profession) && !applied))
      return fail(404, 'nf', 'Profil topilmadi yoki yashirilgan');
    const o = await this.cardCand(p, uid);
    o.about = p.about;
    o.phone = p.uid === uid || p.show_phone || applied ? p.phone : '';
    o.phoneHidden = !o.phone && !!p.phone;
    o.username = p.show_phone || applied ? p.username : '';
    o.applied = applied?.id || '';
    o.resumes = this.rows(
      'SELECT id, title, headline, updated FROM resumes WHERE uid=? AND visible=1 ORDER BY updated DESC',
      id
    ).map(r => ({
      ...r,
      exp: this.rows(
        'SELECT company, role, period FROM resume_experiences WHERE resume_id=? ORDER BY n',
        r.id
      ),
      edu: this.rows('SELECT school, field, period FROM resume_education WHERE resume_id=? ORDER BY n', r.id)
    }));
    o.reviewsList = this.rows(
      "SELECT r.stars, r.body, r.created, r.id, c.name AS company FROM reviews r LEFT JOIN companies c ON c.owner=r.author WHERE r.target_uid=? AND r.target_company='' AND r.status='visible' ORDER BY r.created DESC LIMIT 30",
      id
    ).map(r => ({
      id: r.id,
      stars: r.stars,
      body: r.body,
      created: r.created,
      author: r.company || 'Ish beruvchi'
    }));
    const conv = this.row(
      'SELECT id FROM conversations WHERE ((a=? AND b=?) OR (a=? AND b=?)) ORDER BY last_at DESC',
      uid,
      id,
      id,
      uid
    );
    o.conv = conv?.id || '';
    return json({ cand: o });
  },
  async 'cand.cv'(uid, b) {
    const r = this.row('SELECT * FROM resumes WHERE id=? AND visible=1', sid(b.id));
    if (!r) return fail(404, 'nf', 'CV yashirilgan yoki o‘chirilgan');
    let data = {};
    try {
      data = JSON.parse(r.data);
    } catch {}
    return json({ cv: { title: r.title, data } });
  },
  async 'cand.invite'(uid, b, me) {
    const id = uidOk(b.uid);
    const p = id && this.prof(id);
    if (!p || !p.visible || id === uid) return fail(404, 'nf', 'Nomzod topilmadi');
    const c = this.company(uid);
    if (!c) return fail(400, 'company', 'Taklif yuborish uchun kompaniya profilini yarating');
    if (this.blockedBetween(uid, id)) return fail(403, 'blocked', 'Bu foydalanuvchi bilan aloqa cheklangan');
    const lim = this.plan(uid).searchPro ? INVITES_PRO : INVITES_FREE;
    if (!this.limit('invite:' + uid, lim, DAY))
      return fail(429, 'rate', `Kuniga ${lim} ta taklif yuborish mumkin`);
    const v = sid(b.vacancy)
      ? this.row("SELECT id, title FROM vacancies WHERE id=? AND uid=? AND status='active'", b.vacancy, uid)
      : null;
    const conv = this.convOpen(uid, id, 'offer', v ? v.id : c.id, v?.id || '');
    const msg = `${c.name} sizni ${v ? `«${v.title}» lavozimi bo‘yicha ` : ''}suhbatga taklif qildi.${b.text ? '\n' + clean(b.text, 400) : ''}`;
    this.sysMsg(conv, uid, msg);
    this.notify(id, 'invite', 'Suhbatga taklif', `${c.name}${v ? ' — ' + v.title : ''}`, '/chat/' + conv.id);
    return json({ ok: true, conv: conv.id });
  },

  // ---- chat
  async 'conv.list'(uid) {
    const list = this.rows(
      'SELECT * FROM conversations WHERE a=? OR b=? ORDER BY last_at DESC LIMIT 200',
      uid,
      uid
    );
    return json({
      items: await Promise.all(list.map(c => this.convOut(c, uid))),
      counts: this.counts(uid)
    });
  },
  async 'conv.get'(uid, b) {
    const c = this.row('SELECT * FROM conversations WHERE id=?', sid(b.id));
    if (!c || (c.a !== uid && c.b !== uid)) return fail(404, 'nf', 'Suhbat topilmadi');
    const before = int(b.before, 0, 9e15);
    const msgs = this.rows(
      `SELECT * FROM messages WHERE conv=? AND hidden=0 ${before ? 'AND id<?' : ''} ORDER BY id DESC LIMIT 60`,
      c.id,
      ...(before ? [before] : [])
    ).reverse();
    const side = c.a === uid ? 'a' : 'b',
      other = c.a === uid ? 'b' : 'a';
    const now = Date.now();
    if (!before) {
      this.run(`UPDATE conversations SET ${side}_read=? WHERE id=?`, now, c.id);
      this.push(c[other], { t: 'read', conv: c.id, at: now });
    }
    return json({
      conv: await this.convOut(this.row('SELECT * FROM conversations WHERE id=?', c.id), uid),
      messages: await Promise.all(msgs.map(m => this.msgOut(m))),
      otherRead: c[other + '_read'],
      more: msgs.length === 60
    });
  },
  async 'conv.open'(uid, b) {
    // Aloqa faqat vakansiya/ariza/taklif bilan bog‘liq bo‘lsa boshlanadi
    if (b.app) {
      const x = this.row('SELECT * FROM applications WHERE id=?', sid(b.app));
      if (!x || (x.uid !== uid && x.employer !== uid)) return fail(404, 'nf', 'Ariza topilmadi');
      const other = x.uid === uid ? x.employer : x.uid;
      if (this.blockedBetween(uid, other)) return fail(403, 'blocked', 'Aloqa cheklangan');
      const c = this.convOpen(uid, other, 'app', x.id, x.vacancy_id);
      return json({ ok: true, conv: c.id });
    }
    return fail(400, 'bad', 'Suhbat faqat ariza yoki taklif orqali boshlanadi');
  },
  async 'msg.send'(uid, b, me) {
    const c = this.row('SELECT * FROM conversations WHERE id=?', sid(b.conv));
    if (!c || (c.a !== uid && c.b !== uid)) return fail(404, 'nf', 'Suhbat topilmadi');
    const other = c.a === uid ? c.b : c.a;
    if (c.a_block || c.b_block || this.blockedBetween(uid, other))
      return fail(403, 'blocked', 'Bu suhbat bloklangan');
    if (!this.limit('msg:' + uid, 30, 60e3)) return fail(429, 'rate', 'Juda tez yozyapsiz. Biroz kuting.');
    // Taklif suhbatida nomzod javob bermaguncha ish beruvchi ko‘p xabar yubora olmaydi (spamdan himoya)
    if (c.kind === 'offer') {
      const mine = this.row(
        "SELECT COUNT(*) AS n FROM messages WHERE conv=? AND sender=? AND kind<>'system'",
        c.id,
        uid
      ).n;
      const theirs = this.row('SELECT COUNT(*) AS n FROM messages WHERE conv=? AND sender=?', c.id, other).n;
      if (!theirs && mine >= 2)
        return fail(403, 'wait', 'Nomzod javob bermaguncha yana xabar yuborib bo‘lmaydi');
    }
    let kind = 'text',
      body = text(b.text, 3000),
      file = '';
    if (b.file) {
      const f = this.decode(b.file);
      if (f.err) return f.err;
      const s = this.saveFile(uid, 'chat', c.id, f.name, f.mime, f.bin);
      if (s.err) return s.err;
      file = s.id;
      kind = IMG.includes(f.mime) ? 'image' : 'file';
    } else if (!body) return fail(400, 'empty', 'Xabar bo‘sh');
    const now = Date.now();
    this.run(
      'INSERT INTO messages(conv, sender, kind, body, file, created) VALUES(?,?,?,?,?,?)',
      c.id,
      uid,
      kind,
      body,
      file,
      now
    );
    const mid = this.row('SELECT last_insert_rowid() AS id').id;
    const preview = kind === 'image' ? '📷 Rasm' : kind === 'file' ? '📎 Fayl' : body.slice(0, 120);
    const side = c.a === uid ? 'a' : 'b';
    this.run(
      `UPDATE conversations SET last_at=?, last_text=?, ${side}_read=? WHERE id=?`,
      now,
      preview,
      now,
      c.id
    );
    const m = await this.msgOut(this.row('SELECT * FROM messages WHERE id=?', mid));
    this.push(other, { t: 'msg', conv: c.id, m });
    this.push(uid, { t: 'msg', conv: c.id, m });
    // Telegram xabarnomasi: suhbatda yangi xabar (5 daqiqada bir martadan ko‘p emas)
    if (this.limit(`msgn:${other}:${c.id}`, 1, 5 * 60e3)) {
      const name = [me.first, me.last].filter(Boolean).join(' ') || me.tg_name;
      const comp = this.company(uid);
      this.notify(
        other,
        'message',
        `Yangi xabar: ${comp && c.kind !== 'app' ? comp.name : name}`,
        preview,
        '/chat/' + c.id
      );
    }
    return json({ ok: true, m });
  },
  async 'conv.block'(uid, b) {
    const c = this.row('SELECT * FROM conversations WHERE id=?', sid(b.id));
    if (!c || (c.a !== uid && c.b !== uid)) return fail(404, 'nf', 'Suhbat topilmadi');
    const other = c.a === uid ? c.b : c.a,
      side = c.a === uid ? 'a' : 'b';
    this.run(`UPDATE conversations SET ${side}_block=? WHERE id=?`, b.on ? 1 : 0, c.id);
    if (b.on)
      this.run('INSERT OR IGNORE INTO blocks(uid, target, created) VALUES(?,?,?)', uid, other, Date.now());
    else this.run('DELETE FROM blocks WHERE uid=? AND target=?', uid, other);
    this.push(other, { t: 'msg', conv: c.id });
    return json({ ok: true });
  },

  // ---- ishonch
  async report(uid, b, me) {
    const kinds = ['vacancy', 'user', 'message', 'review', 'company'];
    if (!kinds.includes(b.kind)) return fail(400, 'bad', 'Noto‘g‘ri');
    const target = clean(b.id, 30);
    const reason = clean(b.reason, 60);
    if (!target || !reason) return fail(400, 'bad', 'Sababni tanlang');
    if (!this.limit('report:' + uid, 20, DAY)) return fail(429, 'rate', 'Bugun juda ko‘p shikoyat yuborildi');
    const ok = {
      vacancy: () => this.row('SELECT uid FROM vacancies WHERE id=?', target),
      user: () => this.row('SELECT uid FROM jobs_profiles WHERE uid=?', target),
      company: () => this.row('SELECT owner AS uid FROM companies WHERE id=?', target),
      review: () => this.row('SELECT author AS uid FROM reviews WHERE id=?', target),
      message: () =>
        this.row(
          'SELECT m.sender AS uid FROM messages m JOIN conversations c ON c.id=m.conv WHERE m.id=? AND (c.a=? OR c.b=?)',
          Number(target) || 0,
          uid,
          uid
        )
    }[b.kind]();
    if (!ok) return fail(404, 'nf', 'Topilmadi');
    if (ok.uid === uid) return fail(400, 'own', 'O‘zingizga shikoyat qilib bo‘lmaydi');
    try {
      this.run(
        'INSERT INTO reports(id, uid, kind, target, reason, body, created) VALUES(?,?,?,?,?,?,?)',
        rand(14),
        uid,
        b.kind,
        target,
        reason,
        text(b.text, 1000),
        Date.now()
      );
    } catch {
      return json({ ok: true, dup: true });
    }
    // avtomatik chora: faqat telefoni tasdiqlangan turli foydalanuvchilar shikoyati hisoblanadi
    const n = this.row(
      'SELECT COUNT(*) AS n FROM reports r JOIN jobs_profiles p ON p.uid=r.uid WHERE r.kind=? AND r.target=? AND p.phone_verified=1',
      b.kind,
      target
    ).n;
    if (n >= REPORT_HIDE) {
      if (b.kind === 'vacancy') {
        const v = this.row("SELECT * FROM vacancies WHERE id=? AND status='active'", target);
        if (v) {
          this.run(
            "UPDATE vacancies SET status='hidden', mod_reason=?, updated=? WHERE id=?",
            'Bir nechta foydalanuvchi shikoyati sababli vaqtincha yashirildi',
            Date.now(),
            target
          );
          this.log('vacancy.hide', target, `${n} ta shikoyat`);
          this.notify(
            v.uid,
            'moderation',
            'E’lon yashirildi',
            `«${v.title}» shikoyatlar sababli yashirildi. Matnni qoidalarga moslab qayta joylashtiring.`,
            '/vac/' + target
          );
        }
      } else if (b.kind === 'review') {
        this.run("UPDATE reviews SET status='hidden' WHERE id=?", target);
        this.log('review.hide', target, `${n} ta shikoyat`);
      } else if (b.kind === 'user' || b.kind === 'message' || b.kind === 'company') {
        const total = this.row(
          "SELECT COUNT(DISTINCT r.uid) AS n FROM reports r JOIN jobs_profiles p ON p.uid=r.uid WHERE p.phone_verified=1 AND ((r.kind='user' AND r.target=?) OR (r.kind='company' AND r.target IN (SELECT id FROM companies WHERE owner=?)) OR (r.kind='message' AND r.target IN (SELECT CAST(id AS TEXT) FROM messages WHERE sender=?)))",
          ok.uid,
          ok.uid,
          ok.uid
        ).n;
        if (total >= 5) {
          this.run('UPDATE jobs_profiles SET blocked=1 WHERE uid=?', ok.uid);
          this.run(
            "UPDATE vacancies SET status='hidden', mod_reason='Hisob shikoyatlar sababli cheklandi' WHERE uid=? AND status='active'",
            ok.uid
          );
          this.log('user.block', ok.uid, `${total} ta foydalanuvchi shikoyati`);
        }
      }
    }
    return json({ ok: true });
  },
  async 'review.create'(uid, b) {
    const x = this.row('SELECT * FROM applications WHERE id=?', sid(b.app));
    if (!x || (x.uid !== uid && x.employer !== uid)) return fail(404, 'nf', 'Ariza topilmadi');
    if (x.status !== 'accepted' || !x.accepted_at)
      return fail(403, 'status', 'Baho faqat ishga qabul qilingandan keyin beriladi');
    if (Date.now() - x.accepted_at < DAY)
      return fail(403, 'wait', 'Baho ishga qabul qilingandan kamida 1 kun o‘tib beriladi');
    const stars = int(b.stars, 0, 5);
    if (stars < 1) return fail(400, 'stars', '1 dan 5 gacha yulduz tanlang');
    const isEmp = x.employer === uid;
    const comp = isEmp
      ? null
      : this.row(
          'SELECT c.id FROM vacancies v JOIN companies c ON c.id=v.company_id WHERE v.id=?',
          x.vacancy_id
        );
    try {
      this.run(
        'INSERT INTO reviews(id, application_id, author, target_uid, target_company, stars, body, created) VALUES(?,?,?,?,?,?,?,?)',
        rand(14),
        x.id,
        uid,
        isEmp ? x.uid : x.employer,
        isEmp ? '' : comp?.id || '',
        stars,
        text(b.text, 800),
        Date.now()
      );
    } catch {
      return fail(409, 'dup', 'Siz bu ish bo‘yicha baho bergansiz');
    }
    this.notify(
      isEmp ? x.uid : x.employer,
      'review',
      'Sizga yangi baho berildi',
      '★'.repeat(stars),
      isEmp ? '/profile' : '/company/' + (comp?.id || '')
    );
    return json({ ok: true });
  },

  // ---- bildirishnomalar
  async 'notif.list'(uid) {
    const items = this.rows('SELECT * FROM notifications WHERE uid=? ORDER BY id DESC LIMIT 100', uid);
    return json({ items, counts: this.counts(uid) });
  },
  async 'notif.read'(uid, b) {
    if (b.all) this.run('UPDATE notifications SET read=1 WHERE uid=?', uid);
    else this.run('UPDATE notifications SET read=1 WHERE uid=? AND id=?', uid, int(b.id, 0, 9e15));
    return json({ ok: true, counts: this.counts(uid) });
  },

  // ---- monetizatsiya (test rejimi)
  async 'pay.start'(uid, b) {
    const pr = PROD.get(b.product);
    if (!pr) return fail(400, 'bad', 'Xizmat topilmadi');
    if (!this.limit('pay:' + uid, 20, DAY)) return fail(429, 'rate', 'Keyinroq urinib ko‘ring');
    this.run(
      'INSERT INTO payments(id, uid, product, ref, amount, provider, status, created) VALUES(?,?,?,?,?,?,?,?)',
      rand(14),
      uid,
      pr.id,
      clean(b.ref, 30),
      pr.price,
      'none',
      'test',
      Date.now()
    );
    return json({
      ok: false,
      test: true,
      message: 'To‘lov tizimi hali ulanmagan. Bu TEST rejimi: pul yechilmadi va xizmat yoqilmadi.'
    });
  }
};

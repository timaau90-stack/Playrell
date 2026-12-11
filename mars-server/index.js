// PlayRell MARS — Cloudflare Worker + Durable Object (bitta umumiy Mars dunyosi)
// /mars          → WebSocket (o'yin)
// /mars/health   → holat
// Saqlash: Durable Object SQLite xotirasi (bepul rejimda ishlaydi). Sir: TELEGRAM_BOT_TOKEN (ixtiyoriy, Telegram kirishi uchun).

const CELL = 34, PLOT = 26, LIMIT = 330;
const SPAWN = [0, 12];
const HUB = new Set(['-1,-1', '-1,0', '0,-1', '0,0']);
const SHOPS = {
  land: { name: 'Yer idorasi', x: -22, z: -22 },
  garage: { name: 'Garaj', x: 22, z: -22 },
  furniture: { name: 'Mebel do‘koni', x: -22, z: 22 },
  jobs: { name: 'Ish markazi', x: 22, z: 22 },
};
const r50 = v => Math.round(v / 50) * 50;
const LAYOUT = {};
for (let i = -5; i < 5; i++) for (let j = -5; j < 5; j++) {
  if (HUB.has(`${i},${j}`)) continue;
  const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL, d = Math.hypot(x, z);
  LAYOUT[`p${i}_${j}`] = { x, z, price: Math.max(300, r50(300 + Math.max(0, 1500 - d * 8))) };
}
const CATALOG = {
  houses: { dome: { name: 'Gumbaz uy', price: 400 }, module: { name: 'Modul uy', price: 700 }, tower: { name: 'Minora', price: 1100 }, villa: { name: 'Mars villa', price: 1800 }, palace: { name: 'Mars saroyi', price: 0, owner_only: true } },
  furniture: {
    bed: { name: 'Karavot', price: 120 }, sofa: { name: 'Divan', price: 150 }, table: { name: 'Stol', price: 80 }, chair: { name: 'Stul', price: 40 },
    lamp: { name: 'Chiroq', price: 35 }, plant: { name: 'Gul', price: 30 }, tv: { name: 'Televizor', price: 200 }, rug: { name: 'Gilam', price: 50 },
    shelf: { name: 'Javon', price: 70 }, aquarium: { name: 'Akvarium', price: 260 }, painting: { name: 'Rasm', price: 60 }, fridge: { name: 'Muzlatkich', price: 140 },
    telescope: { name: 'Teleskop', price: 300 }, robot: { name: 'Uy roboti', price: 450 },
  },
  exterior: {
    garden: { name: 'Bog‘', price: 90 }, solar: { name: 'Quyosh paneli', price: 120 }, streetlamp: { name: 'Fonar', price: 40 }, flag: { name: 'Bayroq', price: 30 },
    antenna: { name: 'Antenna', price: 80 }, fence: { name: 'Panjara', price: 60 }, greenhouse: { name: 'Issiqxona', price: 220 }, statue: { name: 'Haykal', price: 350 },
  },
  vehicles: { rover: { name: 'Rover', price: 900, speed: 16 }, moto: { name: 'Mars moto', price: 1300, speed: 22 }, hover: { name: 'Hoverkar', price: 2600, speed: 28 } },
  walk_speed: 7, start_coins: 1500, daily: 150, mine_reward: 12, upgrade: { 2: 0.6, 3: 1.0 },
};
const ROOM_CELLS = 7, EXT_SLOTS = 6;
// O'yin egasi: maxfiy havola kaliti xeshi (kalitning o'zi bu yerda yo'q)
const OWNER_HASH = '307b13525e24ec17fe6d4bb6d53f79b6ff8e4070b869fa93c6c667eb106aed3c';
const OWNER_COINS = 1000000000;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().replace(/\s+/g, ' ').slice(0, n);
const color = (v, d) => (typeof v === 'string' && COLOR.test(v) ? v : d);
const int = v => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? n : NaN; };
const today = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randHex = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return hex(a); };
async function sha256(s) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }
async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? new TextEncoder().encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data));
}
async function codeOf(pid) {
  let h = BigInt('0x' + (await sha256('mars-code:' + pid)).slice(0, 12));
  const alpha = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; let s = '';
  for (let i = 0; i < 6; i++) { s += alpha[Number(h % 32n)]; h /= 32n; }
  return s;
}
async function verifyTelegram(initData, token) {
  if (!token || typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  try {
    const p = new URLSearchParams(initData); const hash = p.get('hash');
    if (!/^[0-9a-f]{64}$/.test(hash || '')) return null;
    p.delete('hash');
    const check = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = await hmac('WebAppData', token);
    const exp = hex(await hmac(new Uint8Array(secret), check));
    if (exp !== hash) return null;
    const auth = Number(p.get('auth_date')); const now = Date.now() / 1000;
    if (!Number.isFinite(auth) || auth > now + 30 || now - auth > 86400) return null;
    const u = JSON.parse(p.get('user') || 'null');
    if (!u || !Number.isSafeInteger(u.id) || u.id <= 0) return null;
    return { id: String(u.id), name: u.first_name || '' };
  } catch { return null; }
}

// ---------------------------------------------------------------- Worker
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/mars' || url.pathname === '/mars/health') {
      const stub = env.WORLD.get(env.WORLD.idFromName('mars-world-1'));
      return stub.fetch(req);
    }
    if (url.pathname === '/' || url.pathname === '/health') return Response.json({ service: 'playrell-mars', ok: true });
    return new Response('Not found', { status: 404 });
  },
};

// ---------------------------------------------------------------- Durable Object
export class MarsWorld {
  constructor(state, env) {
    this.state = state; this.storage = state.storage; this.env = env;
    this.online = new Map(); this.plots = {}; this.players = new Map(); this.trades = new Map(); this.chatlog = [];
    this.ready = state.blockConcurrencyWhile(() => this.init());
    this.timer = null;
  }
  async init() {
    const stored = await this.storage.list({ prefix: 'plot:' });
    for (const id of Object.keys(LAYOUT)) this.plots[id] = stored.get('plot:' + id) || {};
    this.nodes = (await this.storage.get('nodes')) || null;
    if (!this.nodes) {
      let s = 4242; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      this.nodes = []; for (let n = 0; n < 70; n++) { const a = rnd() * Math.PI * 2, d = 262 + rnd() * 56; this.nodes.push({ id: n, x: Math.round(Math.cos(a) * d * 10) / 10, z: Math.round(Math.sin(a) * d * 10) / 10, ready: 0 }); }
      await this.storage.put('nodes', this.nodes.map(n => ({ ...n, ready: 0 })));
    }
    this.chatlog = (await this.storage.get('chatlog')) || [];
    this.owners = new Set((await this.storage.get('owners')) || []);
  }
  async fetch(req) {
    await this.ready;
    const url = new URL(req.url);
    if (url.pathname === '/mars/health') return Response.json({ service: 'playrell-mars', online: this.online.size, storage: 'durable-object', owned: Object.values(this.plots).filter(p => p.owner).length }, { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('WebSocket kerak', { status: 426 });
    const pair = new WebSocketPair(); const [client, server] = Object.values(pair);
    server.accept();
    this.handle(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ------------------------------------------------------------ yordamchilar
  sendRaw(c, s) { try { c.ws.send(s); } catch {} }
  send(c, o) { this.sendRaw(c, JSON.stringify(o)); }
  bcast(o, skip) { const s = JSON.stringify(o); for (const c of this.online.values()) if (c !== skip) this.sendRaw(c, s); }
  toast(c, text, ok = true) { this.send(c, { t: 'toast', text, ok }); }
  plotPub(id) {
    const p = this.plots[id] || {}, L = LAYOUT[id];
    const out = { id, x: L.x, z: L.z, price: L.price };
    if (p.owner) Object.assign(out, { owner: p.owner, oname: p.oname || '', house: p.house || null, ext: p.ext || Array(EXT_SLOTS).fill(null) });
    return out;
  }
  savePlot(id) { this.storage.put('plot:' + id, this.plots[id]); }
  savePlayer(d) { this.players.set(d.id, d); this.storage.put('player:' + d.id, d); }
  plotChanged(id) { this.savePlot(id); this.bcast({ t: 'plot', plot: this.plotPub(id) }); }
  ownedBy(pid) { return Object.keys(this.plots).filter(id => this.plots[id].owner === pid); }
  freeCount(d, item) {
    let used = 0;
    for (const id of this.ownedBy(d.id)) { const p = this.plots[id]; used += (p.items || []).filter(i => i[0] === item).length + (p.ext || []).filter(e => e === item).length; }
    return (d.inv[item] || 0) - used;
  }
  async getPlayer(pid) {
    if (this.players.has(pid)) return this.players.get(pid);
    const d = await this.storage.get('player:' + pid);
    if (d) this.players.set(pid, d);
    return d || null;
  }
  me(c) {
    const d = c.doc, own = this.ownedBy(d.id), used = {};
    for (const id of own) { const p = this.plots[id]; for (const it of p.items || []) used[it[0]] = (used[it[0]] || 0) + 1; for (const e of p.ext || []) if (e) used[e] = (used[e] || 0) + 1; }
    const free = {}; for (const [k, v] of Object.entries(d.inv)) if (v - (used[k] || 0) > 0) free[k] = v - (used[k] || 0);
    const friends = d.friends.slice(0, 100).map(f => ({ id: f, name: this.players.get(f)?.name || this.names?.[f] || 'Do‘st', online: this.online.has(f) }));
    return { t: 'me', owner: !!c.owner, id: d.id, name: d.name, av: d.av, coins: d.coins, inv: d.inv, free, veh: d.veh, cur: c.v, code: d.code, plots: own, friends, daily: d.daily !== today(),
      job: c.job && { x: c.job.x, z: c.job.z, reward: c.job.reward, label: c.job.label } };
  }
  pinfo(c) { return { id: c.pid, name: (c.owner ? '👑 ' : '') + c.doc.name, av: c.doc.av, v: c.v || '', o: c.owner ? 1 : 0 }; }
  startTick() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.online.size) { clearInterval(this.timer); this.timer = null; return; }
      const snap = []; for (const c of this.online.values()) if (!c.house) snap.push([c.pid, +c.x.toFixed(2), +c.z.toFixed(2), +c.ry.toFixed(2), c.v || '', c.a]);
      const s = JSON.stringify({ t: 's', p: snap });
      for (const c of this.online.values()) this.sendRaw(c, s);
      const now = Date.now(); for (const [k, t] of this.trades) if (t.exp < now) this.trades.delete(k);
    }, 125);
  }

  // ------------------------------------------------------------ ulanish
  handle(ws) {
    let c = null, helloT = setTimeout(() => { if (!c) try { ws.close(1008, 'hello'); } catch {} }, 15000);
    let queue = Promise.resolve();
    ws.addEventListener('message', ev => {
      queue = queue.then(async () => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (!m || typeof m !== 'object') return;
        if (!c) {
          if (m.t !== 'hello') return;
          clearTimeout(helloT);
          c = await this.hello(ws, m);
          return;
        }
        const now = Date.now();
        c.bucket = Math.min(40, c.bucket + (now - c.bucketT) / 1000 * 25); c.bucketT = now;
        if (c.bucket < 1) return; c.bucket -= 1;
        try { await this.on(c, m); } catch (e) { console.log('msg err', e?.message); }
      });
    });
    const bye = () => {
      clearTimeout(helloT);
      if (c && this.online.get(c.pid) === c) {
        this.online.delete(c.pid);
        this.bcast({ t: 'pleave', id: c.pid });
        this.notifyFriends(c);
      }
    };
    ws.addEventListener('close', bye); ws.addEventListener('error', bye);
  }
  async hello(ws, m) {
    let pid, name = '';
    const tg = await verifyTelegram(m.init_data, this.env.TELEGRAM_BOT_TOKEN);
    if (tg) { pid = 't' + tg.id; name = tg.name; }
    else {
      const tok = String(m.guest || '');
      if (!/^[0-9a-f]{32}$/.test(tok)) { ws.send(JSON.stringify({ t: 'fatal', text: 'Kirish xatosi. Sahifani yangilang.' })); ws.close(); return null; }
      pid = 'g' + (await sha256(tok)).slice(0, 14);
    }
    if (this.online.size >= 300 && !this.online.has(pid)) { ws.send(JSON.stringify({ t: 'fatal', text: 'Mars hozir to‘la. Birozdan so‘ng kiring.' })); ws.close(); return null; }
    let doc = await this.getPlayer(pid);
    if (!doc) {
      doc = { id: pid, name: clean(name, 20) || 'Marslik', av: null, coins: CATALOG.start_coins, inv: {}, veh: [], friends: [], code: await codeOf(pid), daily: '', created: Math.floor(Date.now() / 1000) };
      this.savePlayer(doc); this.storage.put('code:' + doc.code, pid);
    }
    const old = this.online.get(pid);
    if (old) { try { old.ws.send(JSON.stringify({ t: 'fatal', text: 'Siz boshqa oynada kirdingiz.' })); old.ws.close(); } catch {} this.online.delete(pid); }
    const c = { owner: this.owners.has(pid), ws, pid, doc, x: SPAWN[0] + (Math.random() - 0.5) * 8, z: SPAWN[1] + Math.random() * 5 - 2, ry: 0, v: null, a: 0, t: Date.now(), house: null, chatT: 0, job: null, mineT: 0, bucket: 40, bucketT: Date.now() };
    this.online.set(pid, c);
    if (c.owner) doc.coins = OWNER_COINS;
    // do'stlar ismlari
    for (const f of doc.friends) if (!this.players.has(f)) await this.getPlayer(f);
    this.send(c, { t: 'welcome', guest: !tg, catalog: CATALOG, shops: SHOPS, spawn: [c.x, c.z], plots: Object.keys(LAYOUT).map(id => this.plotPub(id)), nodes: this.nodes, now: Date.now() / 1000,
      players: [...this.online.values()].filter(o => o !== c).map(o => this.pinfo(o)), chat: this.chatlog.slice(-20) });
    this.send(c, this.me(c));
    this.bcast({ t: 'pjoin', ...this.pinfo(c) }, c);
    this.notifyFriends(c);
    this.startTick();
    return c;
  }
  notifyFriends(c) { for (const f of c.doc.friends) { const o = this.online.get(f); if (o) this.send(o, this.me(o)); } }

  // ------------------------------------------------------------ xabarlar
  async on(c, m) {
    const d = c.doc, cat = CATALOG, t = m.t;
    if (c.owner) d.coins = OWNER_COINS;
    try { await this.handleMsg(c, m, d, cat, t); } finally { if (c.owner && d.coins !== OWNER_COINS) { d.coins = OWNER_COINS; this.savePlayer(d); } }
  }
  async handleMsg(c, m, d, cat, t) {
    switch (t) {
      case 'claim': {
        const key = String(m.key || '').slice(0, 100);
        if (!key || (await sha256(key)) !== OWNER_HASH) return this.toast(c, 'Havola noto‘g‘ri.', false);
        this.owners.add(c.pid);
        this.storage.put('owners', [...this.owners].slice(-10));
        c.owner = true; d.coins = OWNER_COINS; this.savePlayer(d);
        this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
        return this.toast(c, '👑 Siz Mars egasisiz! Tangalar cheksiz, «Mars saroyi» faqat siz uchun ochildi.');
      }
      case 'mv': {
        const x = Number(m.x), z = Number(m.z); if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        const now = Date.now(), dt = Math.min(2, (now - c.t) / 1000);
        let v = m.v || null; if (v && !d.veh.includes(v)) v = null;
        const sp = v ? cat.vehicles[v].speed : cat.walk_speed;
        if (Math.hypot(x - c.x, z - c.z) > sp * dt * 1.6 + 2.5 || Math.abs(x) > LIMIT || Math.abs(z) > LIMIT) { c.t = now; return this.send(c, { t: 'pos', x: c.x, z: c.z }); }
        c.x = x; c.z = z; c.t = now; c.ry = ((Number(m.ry) || 0) % (Math.PI * 2)); c.a = m.a ? 1 : 0;
        if (v !== c.v) { c.v = v; this.bcast({ t: 'pupd', ...this.pinfo(c) }); }
        return;
      }
      case 'tp': {
        const to = String(m.to || ''); let x = null, z = null;
        if (to === 'hub') [x, z] = SPAWN;
        else if (to.startsWith('shop:') && SHOPS[to.slice(5)]) { const s = SHOPS[to.slice(5)]; x = s.x * 0.55; z = s.z * 0.55; }
        else if (to.startsWith('plot:') && LAYOUT[to.slice(5)]) { const L = LAYOUT[to.slice(5)]; x = L.x; z = L.z + PLOT / 2 + 3; }
        else if (to.startsWith('friend:') && d.friends.includes(to.slice(7))) { const f = this.online.get(to.slice(7)); if (f && !f.house) { x = f.x + 2; z = f.z + 2; } else return this.toast(c, 'Do‘stingiz hozir ko‘chada emas.', false); }
        else if (to.startsWith('node:')) { const n = this.nodes[(int(to.slice(5)) || 0) % this.nodes.length]; x = n.x + 3; z = n.z + 3; }
        if (x === null) return;
        c.x = x; c.z = z; c.t = Date.now(); c.house = null;
        return this.send(c, { t: 'pos', x, z, tp: 1 });
      }
      case 'avatar': {
        const av = m.av || {};
        d.av = { body: av.body === 'f' ? 'f' : 'm', suit: color(av.suit, '#f2efe9'), visor: color(av.visor, '#e8a060'), helmet: av.helmet === 'tall' ? 'tall' : 'round' };
        const nm = clean(m.name, 20);
        if (nm) { d.name = nm; for (const id of this.ownedBy(d.id)) { this.plots[id].oname = nm; this.plotChanged(id); } }
        this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
        return;
      }
      case 'chat': {
        const ega = String(m.text || '').trim().match(/^\/ega\s+(\S+)$/i);
        if (ega) return this.handleMsg(c, { t: 'claim', key: ega[1] }, d, cat, 'claim');
        const text = clean(m.text, 140), now = Date.now();
        if (!text || now - c.chatT < 1000) return;
        c.chatT = now;
        const item = { t: 'chat', id: c.pid, name: (c.owner ? '👑 ' : '') + d.name, text };
        this.chatlog = [...this.chatlog, item].slice(-40); this.storage.put('chatlog', this.chatlog);
        return this.bcast(item);
      }
      case 'buy_plot': {
        const id = String(m.plot); if (!LAYOUT[id]) return;
        if (this.plots[id].owner) return this.toast(c, 'Bu yer allaqachon sotilgan.', false);
        if (this.ownedBy(d.id).length >= 3) return this.toast(c, 'Bir kishi ko‘pi bilan 3 ta yerga ega bo‘la oladi.', false);
        const price = LAYOUT[id].price; if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price;
        this.plots[id] = { owner: d.id, oname: d.name, house: null, ext: Array(EXT_SLOTS).fill(null), items: [], since: Math.floor(Date.now() / 1000) };
        this.savePlayer(d); this.plotChanged(id); this.send(c, this.me(c));
        return this.toast(c, 'Tabriklaymiz! Endi bu yer sizniki.');
      }
      case 'build': {
        const id = String(m.plot), p = this.plots[id], style = m.style;
        if (!p || p.owner !== d.id || !cat.houses[style]) return;
        if (cat.houses[style].owner_only && !c.owner) return this.toast(c, 'Bu uy faqat Mars egasi uchun.', false);
        let price = cat.houses[style].price;
        if (p.house) price = Math.max(0, price - Math.floor(cat.houses[p.house.style].price / 2));
        if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price;
        const prev = p.house || {};
        p.house = { style, color: color(m.color, prev.color || '#e8a060'), name: clean(m.name, 24) || prev.name || d.name + ' uyi', level: style === 'palace' ? 3 : (prev.level || 1) };
        this.savePlayer(d); this.plotChanged(id); this.send(c, this.me(c));
        return this.toast(c, 'Uy qurildi!');
      }
      case 'house_edit': {
        const id = String(m.plot), p = this.plots[id];
        if (!p || p.owner !== d.id || !p.house) return;
        const nm = clean(m.name, 24); if (nm) p.house.name = nm;
        p.house.color = color(m.color, p.house.color);
        return this.plotChanged(id);
      }
      case 'upgrade': {
        const id = String(m.plot), p = this.plots[id];
        if (!p || p.owner !== d.id || !p.house) return;
        const lvl = p.house.level || 1; if (lvl >= 3) return this.toast(c, 'Uy eng yuqori darajada.', false);
        const price = Math.floor(cat.houses[p.house.style].price * cat.upgrade[lvl + 1]);
        if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price; p.house.level = lvl + 1;
        this.savePlayer(d); this.plotChanged(id); this.send(c, this.me(c));
        return this.toast(c, `Uy ${lvl + 1}-darajaga ko‘tarildi!`);
      }
      case 'buy': {
        const kind = m.kind, item = m.item, n = Math.max(1, Math.min(10, int(m.n) || 1));
        if (!['furniture', 'exterior'].includes(kind) || !cat[kind][item]) return;
        const price = cat[kind][item].price * n; if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price; d.inv[item] = (d.inv[item] || 0) + n;
        this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, cat[kind][item].name + ' sotib olindi.');
      }
      case 'buy_vehicle': {
        const item = m.item; if (!cat.vehicles[item]) return;
        if (d.veh.includes(item)) return this.toast(c, 'Bu sizda bor.', false);
        const price = cat.vehicles[item].price; if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price; d.veh.push(item);
        this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, cat.vehicles[item].name + ' sizniki! Pastdagi 🚗 tugmasini bosing.');
      }
      case 'visit': {
        const id = String(m.plot), p = this.plots[id]; if (!p || !p.house) return;
        const L = LAYOUT[id]; if (Math.hypot(c.x - L.x, c.z - L.z) > PLOT) return this.toast(c, 'Uyga yaqinroq boring.', false);
        c.house = id;
        return this.send(c, { t: 'interior', plot: id, items: p.items || [], owner: p.owner, oname: p.oname || '', house: p.house, mine: p.owner === d.id });
      }
      case 'leave_house': {
        if (!c.house) return; const L = LAYOUT[c.house]; c.house = null;
        c.x = L.x; c.z = L.z + 9; c.t = Date.now();
        return this.send(c, { t: 'pos', x: c.x, z: c.z, tp: 1 });
      }
      case 'place': {
        const p = c.house && this.plots[c.house], item = m.item;
        if (!p || p.owner !== d.id || !cat.furniture[item]) return;
        const cx = int(m.cx), cz = int(m.cz), r = ((int(m.r) || 0) % 4 + 4) % 4;
        if (!(cx >= 0 && cx < ROOM_CELLS && cz >= 0 && cz < ROOM_CELLS) || (p.items || []).length >= 40) return;
        p.items = p.items || [];
        if (p.items.some(i => i[1] === cx && i[2] === cz)) return this.toast(c, 'Bu joy band.', false);
        if (this.freeCount(d, item) <= 0) return this.toast(c, 'Avval mebel do‘konidan sotib oling.', false);
        p.items.push([item, cx, cz, r]); this.savePlot(c.house);
        this.send(c, { t: 'items', plot: c.house, items: p.items }); return this.send(c, this.me(c));
      }
      case 'unplace': case 'rotate': {
        const p = c.house && this.plots[c.house]; if (!p || p.owner !== d.id) return;
        const cx = int(m.cx), cz = int(m.cz), i = (p.items || []).findIndex(it => it[1] === cx && it[2] === cz);
        if (i >= 0) { if (t === 'unplace') p.items.splice(i, 1); else p.items[i][3] = (p.items[i][3] + 1) % 4; }
        this.savePlot(c.house); this.send(c, { t: 'items', plot: c.house, items: p.items || [] }); return this.send(c, this.me(c));
      }
      case 'ext': {
        const id = String(m.plot), p = this.plots[id], slot = int(m.slot), item = m.item || null;
        if (!p || p.owner !== d.id || !(slot >= 0 && slot < EXT_SLOTS)) return;
        p.ext = p.ext || Array(EXT_SLOTS).fill(null);
        if (item !== null && (!cat.exterior[item] || (p.ext[slot] !== item && this.freeCount(d, item) <= 0))) return this.toast(c, 'Avval mebel do‘konidan sotib oling.', false);
        p.ext[slot] = item; this.plotChanged(id); return this.send(c, this.me(c));
      }
      case 'daily': {
        if (d.daily === today()) return this.toast(c, 'Bugungi bonus olingan. Ertaga qayting!', false);
        const lv = this.ownedBy(d.id).reduce((s, id) => s + (this.plots[id].house?.level || 0), 0);
        const bonus = cat.daily + 50 * Math.min(lv, 9);
        d.coins += bonus; d.daily = today(); this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, `Kunlik bonus: +${bonus} tanga`);
      }
      case 'mine': {
        const id = int(m.node); if (!(id >= 0 && id < this.nodes.length)) return;
        const n = this.nodes[id], now = Date.now() / 1000;
        if (n.ready > now || now - c.mineT < 1.2 || Math.hypot(c.x - n.x, c.z - n.z) > 6) return;
        c.mineT = now; n.ready = now + 45; d.coins += cat.mine_reward;
        this.savePlayer(d); this.bcast({ t: 'node', id, ready: n.ready }); this.send(c, this.me(c));
        return this.toast(c, `Kristall topildi: +${cat.mine_reward}`);
      }
      case 'job_take': {
        const j = SHOPS.jobs; if (Math.hypot(c.x - j.x, c.z - j.z) > 16) return this.toast(c, 'Ish markaziga boring.', false);
        if (c.job) return this.toast(c, 'Avval joriy yukni yetkazing.', false);
        const houses = Object.keys(this.plots).filter(id => this.plots[id].house && this.plots[id].owner !== d.id);
        let tx, tz, label;
        if (houses.length) { const id = houses[Math.floor(Math.random() * houses.length)], L = LAYOUT[id]; tx = L.x; tz = L.z + PLOT / 2; label = '“' + this.plots[id].house.name + '”'; }
        else { const ids = Object.keys(LAYOUT), L = LAYOUT[ids[Math.floor(Math.random() * ids.length)]]; tx = L.x; tz = L.z; label = 'belgilangan yer'; }
        c.job = { x: tx, z: tz, reward: Math.floor(20 + Math.hypot(tx - c.x, tz - c.z) / 6), label, t: Date.now() };
        this.send(c, this.me(c)); return this.toast(c, `Yukni ${label} ga olib boring.`);
      }
      case 'job_done': {
        const j = c.job; if (!j) return;
        if (Math.hypot(c.x - j.x, c.z - j.z) > 8) return this.toast(c, 'Manzilga yetib boring.', false);
        if (Date.now() - j.t < 8000) return;
        c.job = null; d.coins += j.reward; this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, `Yetkazildi! +${j.reward} tanga`);
      }
      case 'job_cancel': c.job = null; return this.send(c, this.me(c));
      case 'friend_add': case 'friend_add_id': {
        let target = null;
        if (t === 'friend_add_id') { target = this.online.has(String(m.id)) ? String(m.id) : null; if (!target) return this.toast(c, 'O‘yinchi chiqib ketgan.', false); }
        else {
          const code = clean(m.code, 8).toUpperCase();
          for (const o of this.online.values()) if (o.doc.code === code) { target = o.pid; break; }
          if (!target) target = (await this.storage.get('code:' + code)) || null;
        }
        if (!target || target === d.id) return this.toast(c, 'Bunday kod topilmadi.', false);
        if (d.friends.includes(target)) return this.toast(c, 'U allaqachon do‘stingiz.', false);
        const td = await this.getPlayer(target); if (!td) return this.toast(c, 'Bunday kod topilmadi.', false);
        d.friends = [...d.friends, target].slice(-100);
        if (!td.friends.includes(d.id)) td.friends = [...td.friends, d.id].slice(-100);
        this.savePlayer(d); this.savePlayer(td); this.send(c, this.me(c));
        const o = this.online.get(target); if (o) { this.send(o, this.me(o)); this.toast(o, d.name + ' sizni do‘st qilib qo‘shdi.'); }
        return this.toast(c, td.name + ' do‘stlarga qo‘shildi.');
      }
      case 'friend_remove': {
        const f = String(m.id); if (!d.friends.includes(f)) return;
        d.friends = d.friends.filter(x => x !== f); this.savePlayer(d); return this.send(c, this.me(c));
      }
      case 'trade_offer': {
        const to = this.online.get(String(m.to)), kind = m.kind, what = String(m.what), price = int(m.price);
        if (!to || to === c || !(price >= 0 && price <= 1e6)) return;
        if (kind === 'item' && ((!cat.furniture[what] && !cat.exterior[what]) || this.freeCount(d, what) <= 0)) return this.toast(c, 'Sotish uchun bo‘sh buyum yo‘q.', false);
        if (kind === 'vehicle' && !d.veh.includes(what)) return;
        if (kind === 'plot' && this.plots[what]?.owner !== d.id) return;
        if (kind === 'plot' && this.plots[what].house?.style === 'palace') return this.toast(c, 'Mars saroyini sotib bo‘lmaydi.', false);
        if (!['item', 'vehicle', 'plot'].includes(kind)) return;
        let label = (cat.furniture[what] || cat.exterior[what] || cat.vehicles[what] || {}).name || 'Uchastka';
        if (kind === 'plot' && this.plots[what].house) label = 'Uy “' + this.plots[what].house.name + '” va yeri';
        const id = randHex(6);
        this.trades.set(id, { from: c.pid, to: to.pid, kind, what, price, exp: Date.now() + 90000, label });
        this.send(to, { t: 'trade_in', id, from: d.name, label, price });
        return this.toast(c, 'Taklif yuborildi.');
      }
      case 'trade_reply': {
        const tid = String(m.id), tr = this.trades.get(tid); if (!tr || tr.to !== c.pid) return;
        this.trades.delete(tid);
        const seller = this.online.get(tr.from);
        if (!m.ok) { if (seller) this.toast(seller, d.name + ' taklifni rad etdi.', false); return; }
        if (!seller) return this.toast(c, 'Sotuvchi chiqib ketgan.', false);
        const sd = seller.doc;
        if (d.coins < tr.price) return this.toast(c, 'Tanga yetmaydi.', false);
        const { kind, what } = tr;
        if (kind === 'item') {
          if (this.freeCount(sd, what) <= 0) return this.toast(c, 'Buyum endi mavjud emas.', false);
          sd.inv[what] -= 1; d.inv[what] = (d.inv[what] || 0) + 1;
        } else if (kind === 'vehicle') {
          if (!sd.veh.includes(what) || d.veh.includes(what)) return this.toast(c, 'Savdo amalga oshmadi.', false);
          sd.veh = sd.veh.filter(v => v !== what); d.veh.push(what);
          if (seller.v === what) { seller.v = null; this.bcast({ t: 'pupd', ...this.pinfo(seller) }); }
        } else {
          const p = this.plots[what];
          if (!p || p.owner !== sd.id) return this.toast(c, 'Savdo amalga oshmadi.', false);
          if (this.ownedBy(d.id).length >= 3) return this.toast(c, 'Sizda allaqachon 3 ta yer bor.', false);
          for (const it of p.items || []) { sd.inv[it[0]] = (sd.inv[it[0]] || 1) - 1; d.inv[it[0]] = (d.inv[it[0]] || 0) + 1; }
          for (const e of p.ext || []) if (e) { sd.inv[e] = (sd.inv[e] || 1) - 1; d.inv[e] = (d.inv[e] || 0) + 1; }
          p.owner = d.id; p.oname = d.name; this.plotChanged(what);
        }
        d.coins -= tr.price; sd.coins += tr.price;
        for (const k of Object.keys(sd.inv)) if (sd.inv[k] <= 0) delete sd.inv[k];
        this.savePlayer(d); this.savePlayer(sd); this.send(c, this.me(c)); this.send(seller, this.me(seller));
        this.toast(c, 'Savdo bajarildi: ' + tr.label); return this.toast(seller, `Sotildi: ${tr.label} (+${tr.price})`);
      }
      case 'ping': return this.send(c, { t: 'pong', n: m.n });
    }
  }
}

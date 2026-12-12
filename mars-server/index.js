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
  furniture: { name: 'Mars Market', x: -22, z: 22 },
  jobs: { name: 'Ish markazi', x: 22, z: 22 },
};
const r50 = v => Math.round(v / 50) * 50;
// Tumanlar: markaz (maydon atrofi) + 4 chorak + poyga (shahar shimolida, uchastkasiz)
const DISTRICTS = {
  hub: { name: 'Markaz', icon: '🏛️', color: '#e6b18a', tp: [0, 12], k: 1, allow: ['dome', 'module', 'duplex', 'tower', 'custom'] },
  lux: { name: 'Hashamat tumani', icon: '💎', color: '#f0c46b', tp: [184, -90], k: 1.6, allow: ['module', 'duplex', 'villa', 'tower', 'mansion', 'custom'] },
  green: { name: 'Yashil vodiy', icon: '🌿', color: '#6cc58a', tp: [-184, -90], k: 0.9, allow: ['dome', 'module', 'duplex', 'villa', 'custom'] },
  biz: { name: 'Biznes tumani', icon: '💼', color: '#5d9bd8', tp: [184, 90], k: 1.2, allow: ['module', 'duplex', 'tower', 'custom'] },
  social: { name: 'Ijtimoiy markaz', icon: '🎉', color: '#d070c0', tp: [-184, 90], k: 1, allow: ['dome', 'module', 'duplex', 'tower', 'custom'] },
  race: { name: 'Poyga tumani', icon: '🏁', color: '#c0443a', tp: [0, -182], k: 1, allow: [] },
};
const districtOf = (i, j) => (i >= -2 && i <= 1 && j >= -2 && j <= 1) ? 'hub' : (i >= 0 ? (j < 0 ? 'lux' : 'biz') : (j < 0 ? 'green' : 'social'));
const LAYOUT = {};
{ let no = 0;
  for (let j = -5; j < 5; j++) for (let i = -5; i < 5; i++) {
    if (HUB.has(`${i},${j}`)) continue;
    const x = (i + 0.5) * CELL, z = (j + 0.5) * CELL, d = Math.hypot(x, z), dist = districtOf(i, j);
    LAYOUT[`p${i}_${j}`] = { x, z, no: ++no, d: dist, price: Math.max(900, r50((300 + Math.max(0, 1500 - d * 8)) * DISTRICTS[dist].k * 3)) };
  } }
// Poyga trassasi (server tomonda tekshiriladi): oval markazi (0,-235), to'g'ri qismlar ±90, radius 42
const RACE = { cps: [[0, -193], [132, -235], [0, -277], [-132, -235]], r: 11, lapCoins: 15, maxLaps: 10, pb: 25, record: 200 };
const PIECES = { wall: { name: 'Devor', price: 15 }, floor: { name: 'Pol', price: 10 }, ceiling: { name: 'Shift', price: 10 }, door: { name: 'Eshik', price: 25 }, window: { name: 'Deraza', price: 20 }, roof: { name: 'Tom', price: 30 }, stairs: { name: 'Zinapoya', price: 35 }, column: { name: 'Ustun', price: 12 }, balcony: { name: 'Balkon', price: 40 }, garage: { name: 'Garaj', price: 120 }, yardwall: { name: 'Hovli devori', price: 12 } };
const MAX_PIECES = 200;
const ROOMS = [{ k: 'living', name: 'Mehmonxona', icon: '🛋️' }, { k: 'bed', name: 'Yotoqxona', icon: '🛏️' }, { k: 'kitchen', name: 'Oshxona', icon: '🍳' }, { k: 'bath', name: 'Hammom', icon: '🛁' }, { k: 'study', name: 'Kabinet', icon: '📚', fl: 2 }, { k: 'kids', name: 'Bolalar xonasi', icon: '🧸', fl: 2 }, { k: 'gym', name: 'Sport zali', icon: '🏋️', fl: 3 }, { k: 'terrace', name: 'Terrasa', icon: '🌇', fl: 3 }];
const roomMax = p => (p?.house?.style === 'palace' ? 8 : 4 + 2 * ((p?.house?.level || 1) - 1));
// hayvonlar, dron, hovli kengaytirish, yer birlashtirish
const PETS = { dog: { name: 'Mars iti', icon: '🐕', price: 3500, about: 'Sodiq Mars iti — orqangizdan yuguradi, uyingizda yashaydi.' }, robocat: { name: 'Robot-mushuk', icon: '🐈', price: 4800, about: 'Ko‘zlari yonib turadigan aqlli robot-mushuk.' } };
const DRONE = { name: 'Dron «Burgut»', icon: '🛸', price: 6000, range: 160, about: 'Shahar ustidan va uyingiz ichida uchib ko‘ring, havodan surat oling.' };
const YARD_UP = [{ cap: 40 }, { cap: 60, price: 2500 }, { cap: 80, price: 6000 }];
const MERGE_FEE = 2000;
// ovqat va energiya (yengil: faqat eslatma va tezlik biroz pasayadi, to'q bo'lsa ishdan +10%)
const FOOD = { choy: { name: 'Mars choyi', icon: '🍵', price: 20, en: 20 }, kofe: { name: 'Kofe', icon: '☕', price: 35, en: 35 }, energ: { name: 'Mars energetigi', icon: '⚡', price: 60, en: 60 },
  sendvich: { name: 'Sendvich', icon: '🥪', price: 40, hun: 35 }, pizza: { name: 'Pitsa', icon: '🍕', price: 70, hun: 55 }, osh: { name: 'Mars oshi', icon: '🍛', price: 90, hun: 75, en: 10 } };
const CAFES = [[12, -12]]; // bitta kafe — shahar markazida
// o'yinchilar do'konlari: hovliga kiosk qo'yiladi, farm hosili sotiladi
const SHOPX = { robot: 3000, tax: 0.05, mult: 4, stock: 200, prize: 1000, buyMax: 20, r: 9 };
const CROP_HUN = { lettuce: 8, potato: 12, cucumber: 10, tomato: 14, strawberry: 18, melon: 35 };
const GUARD = { price: 6000, max: 4, half: 13.5 }; // uy qorovullari
const SNOW = true; // Marsda qor (qish)
const SLED = { top: [-100, 282], speed: 26 }; // chana tepaligi (shimolda)
const VIT = { hunMin: 0.4, enMin: 0.3, jobEn: 3, cook: 45, rest: 60, cd: 240000, bonus: 0.1, low: 15 };
// shahar transporti (botlar haydaydi)
const TAXI = { base: 30, perM: 0.25, speed: 22 }, BUS_FARE = 10;
// sovg'a (buyum/kiyim) — kuniga 5 ta
const GIFT_ITEMS_DAY = 5;
const VCOLORS = ['#c0443a', '#e8a060', '#f0c46b', '#efe6da', '#2b2b33', '#5d7dbb', '#3f8f6b', '#9a6bd1'];
// Ish joylari (Biznes tumani binolari old tomoni, Ish markazi, issiqxonalar)
const PLACES = { service: { name: 'Avto servis', x: 213, z: 96 }, company: { name: 'Qurilish kompaniyasi', x: 250, z: 96 }, studio: { name: 'Dizayn studiyasi', x: 213, z: 148 }, jobs: { name: 'Ish markazi', x: 22 * 0.62, z: 22 * 0.62 }, bazaar: { name: 'Ferma bozori', x: -199, z: -40 }, bank: { name: 'PlayRell Bank', x: 246, z: 148 } };
const GREENHOUSES = [[-206, -152], [-262, -152], [-232, -160]];
const STOPS = [[7, -27], [27, 7], [-7, 27], [-27, -7], [188, -22], [188, 22], [-188, -22], [-188, 22], [10, -181]];
const JOBS = {
  courier: { name: 'Yetkazib beruvchi', icon: '📦', about: 'Ish markazidan yukni olib, shahar bo‘ylab uylarga yetkazasiz.' },
  driver: { name: 'Haydovchi', icon: '🚕', about: 'Bekatdan yo‘lovchini olib, kerakli bekatga yetkazasiz. Transport kerak.' },
  builder: { name: 'Quruvchi', icon: '🏗️', about: 'Qurilish kompaniyasi buyurtmasi bilan uchastkalarda poydevor, devor va tom qurasiz.' },
  mechanic: { name: 'Mexanik', icon: '🔧', about: 'Avto servisda mashinalarni tekshirasiz va ta’mirlaysiz.' },
  designer: { name: 'Interyer dizayner', icon: '🎨', about: 'Dizayn studiyasida mijoz xonasi uchun to‘g‘ri mebel va ranglarni tanlaysiz.' },
  farmer: { name: 'Fermer', icon: '🌾', about: 'Issiqxonada urug‘ ekib, sug‘orib, hosil yig‘asiz va bozorda sotasiz.' },
};
const JOB_LV = [0, 60, 150, 300, 500, 800, 1200, 1700, 2400, 3200];
const jobLevel = xp => { let l = 1; for (let i = 1; i < JOB_LV.length; i++) if (xp >= JOB_LV[i]) l = i + 1; return l; };
const SEEDS = {
  lettuce: { name: 'Salat', price: 4, min: 2, sell: 5, xp: 2 }, potato: { name: 'Mars kartoshkasi', price: 6, min: 4, sell: 8, xp: 3 },
  cucumber: { name: 'Bodring', price: 10, min: 8, sell: 13, xp: 5 }, tomato: { name: 'Pomidor', price: 14, min: 12, sell: 18, xp: 7 },
  strawberry: { name: 'Qulupnay', price: 24, min: 25, sell: 32, xp: 12 }, melon: { name: 'Qovun', price: 45, min: 60, sell: 62, xp: 25 },
};
const FARM = { base: 2, per_gh: 4, max_gh: 2, tech: [{ name: 'Oddiy issiqxona', cut: 0 }, { name: 'UV lampalar', cut: 0.2, price: 600 }, { name: 'Gidroponika', cut: 0.4, price: 1800 }] };
// Tadbirlar: har 30 daqiqada yangi tadbir, birinchi 15 daqiqasi faol. Qatnashganlarga har daqiqada mukofot.
const EVENTS = [
  { k: 'konsert', name: '🎤 Konsert', where: 'Ijtimoiy markaz sahnasi', x: -244, z: 95, r: 22 },
  { k: 'xazina', name: '💎 Xazina qidirish', where: 'Butun shahar bo‘ylab', x: 0, z: 14, r: 0, hunt: 1, about: 'Shahar bo‘ylab 8 ta xazina sandig‘i yashirildi — topganga +40 tanga! Xaritada 💎 belgilarini qidiring.' },
  { k: 'piknik', name: '🧺 Piknik', where: 'Yashil vodiy, dam olish maskani', x: -205, z: -112, r: 16 },
  { k: 'poyga', name: '🏁 Katta poyga', where: 'Poyga trassasi', x: 0, z: -235, r: 140, veh: true, about: 'Trassada bo‘ling — har daqiqada +5 tanga, guruh poygalarida mukofot ikki baravar!' },
  { k: 'festival', name: '🎆 Mars festivali', where: 'Kosmoport maydoni', x: 0, z: 232, r: 26 },
  { k: 'uylar', name: '🏡 Uylar tanlovi', where: 'Barcha tumanlar', x: 0, z: 14, r: 0, vote: 1, about: 'Eng chiroyli uy yoniga borib 🗳️ ovoz bering. G‘olib uy egasi +400 tanga oladi!' },
  { k: 'raqs', name: '💃 Raqs kechasi', where: 'Raqs maydonchasi', x: -225, z: 95, r: 13 },
  { k: 'avto', name: '🚘 Avtomobil ko‘rgazmasi', where: 'Hashamat tumani parkovkasi', x: 264, z: -140, r: 28, veh: true, about: 'Mashinangizda ko‘rgazmaga keling — har daqiqada +5 tanga!' },
  { k: 'dostlar', name: '🤝 Do‘stlar kuni', where: 'Istalgan joyda, do‘stingiz yonida', x: 0, z: 14, r: 0, friends: 1, about: 'Do‘stingiz yonida (15 m) bo‘ling — har daqiqada +5 tanga!' },
  { k: 'yarmarka', name: '🎪 Yarmarka', where: 'Markaziy maydon', x: 0, z: 14, r: 20 },
  { k: 'qurilish', name: '🧱 Qurilish musobaqasi', where: 'O‘z uchastkangizda (Erkin qurilish)', x: 0, z: 14, r: 0, build: 1, about: 'Eng ko‘p qism qurgan +400 tanga, 10+ qism qurganlar +60 tanga oladi!' },
];
const EV_SLOT = 1800, EV_LEN = 900, EV_PAY = 5;
const CATALOG = {
  houses: { dome: { name: 'Kichik uy', price: 400 }, module: { name: 'Zamonaviy uy', price: 700 }, duplex: { name: 'Ikki qavatli uy', price: 1100 }, villa: { name: 'Villa', price: 1800 }, tower: { name: 'Futuristik uy', price: 1500 }, mansion: { name: 'Katta saroy', price: 5000 }, custom: { name: 'Erkin qurilish', price: 0, free: true }, palace: { name: 'Mars saroyi', price: 0, owner_only: true } },
  shopx: SHOPX, crop_hun: CROP_HUN, pieces: PIECES, max_pieces: MAX_PIECES, districts: DISTRICTS, plot_area: PLOT * PLOT, race: RACE, rooms: ROOMS, pets: PETS, drone: DRONE, yard_up: YARD_UP, merge_fee: MERGE_FEE, food: FOOD, guard: GUARD, snow: SNOW, sled: SLED, cafes: CAFES, vit: VIT, taxi: TAXI, bus_fare: BUS_FARE, stops: STOPS, gift_day: GIFT_ITEMS_DAY, vcolors: VCOLORS, places: PLACES, greenhouses: GREENHOUSES,
  jobs: JOBS, job_lv: JOB_LV, seeds: SEEDS, farm: FARM, events: EVENTS, ev_slot: EV_SLOT, ev_len: EV_LEN, ev_pay: EV_PAY,
  furniture: {
    sofa: { name: 'Divan', price: 150, sec: 'mebel', room: 'living' }, tv: { name: 'Televizor', price: 200, sec: 'mebel', room: 'living' }, table: { name: 'Stol', price: 80, sec: 'mebel', room: 'living' }, shelf: { name: 'Javon', price: 70, sec: 'mebel', room: 'living' },
    bed: { name: 'Karavot', price: 120, sec: 'mebel', room: 'bed' }, wardrobe: { name: 'Shkaf', price: 130, sec: 'mebel', room: 'bed' }, dresser: { name: 'Komod', price: 90, sec: 'mebel', room: 'bed' },
    fridge: { name: 'Muzlatkich', price: 140, sec: 'mebel', room: 'kitchen' }, stove: { name: 'Gaz plitasi', price: 120, sec: 'mebel', room: 'kitchen' }, kcabinet: { name: 'Oshxona shkafi', price: 110, sec: 'mebel', room: 'kitchen' }, dining: { name: 'Stol va stullar', price: 160, sec: 'mebel', room: 'kitchen' }, chair: { name: 'Stul', price: 40, sec: 'mebel', room: 'kitchen' },
    bath: { name: 'Vanna', price: 180, sec: 'mebel', room: 'bath' }, shower: { name: 'Dush', price: 150, sec: 'mebel', room: 'bath' }, sink: { name: 'Rakovina', price: 70, sec: 'mebel', room: 'bath' },
    rug: { name: 'Gilam', price: 50, sec: 'dekor', room: 'living' }, lamp: { name: 'Chiroq', price: 35, sec: 'dekor', room: 'bed' }, painting: { name: 'Rasm', price: 60, sec: 'dekor', room: 'living' }, plant: { name: 'O‘simlik', price: 30, sec: 'dekor', room: 'living' },
    mirror: { name: 'Ko‘zgu', price: 55, sec: 'dekor', room: 'bath' }, vase: { name: 'Guldon', price: 40, sec: 'dekor' }, clock: { name: 'Devor soati', price: 45, sec: 'dekor' }, aquarium: { name: 'Akvarium', price: 260, sec: 'dekor', room: 'living' },
    telescope: { name: 'Teleskop', price: 300, sec: 'maxsus' }, robot: { name: 'Uy roboti', price: 450, sec: 'maxsus' }, rocket: { name: 'Raketa maketi', price: 520, sec: 'maxsus' }, globe: { name: 'Mars globusi', price: 240, sec: 'maxsus' }, meteor: { name: 'Meteorit', price: 380, sec: 'maxsus' }, arcade: { name: 'O‘yin avtomati', price: 600, sec: 'maxsus' },
    cup_gold: { name: 'Oltin kubok', price: 0, sec: 'maxsus', noshop: 1 }, cup_silver: { name: 'Kumush kubok', price: 0, sec: 'maxsus', noshop: 1 }, cup_bronze: { name: 'Bronza kubok', price: 0, sec: 'maxsus', noshop: 1 }, cup_champ: { name: 'Chempion kubogi', price: 0, sec: 'maxsus', noshop: 1 },
  },
  exterior: {
    lawn: { name: 'Maysazor', price: 40 }, tree: { name: 'Daraxt', price: 60 }, flowers: { name: 'Gullar', price: 35 }, garden: { name: 'Bog‘', price: 90 }, pool: { name: 'Hovuz', price: 600 }, fountain: { name: 'Favvora', price: 420 },
    garage: { name: 'Garaj', price: 500 }, bench: { name: 'O‘rindiq', price: 45 }, streetlamp: { name: 'Hovli chirog‘i', price: 40 }, statue: { name: 'Haykal', price: 350 }, playground: { name: 'Bolalar maydonchasi', price: 380 }, bbq: { name: 'Barbekyu zonasi', price: 260 },
    greenhouse: { name: 'Issiqxona', price: 220 }, solar: { name: 'Quyosh paneli', price: 120 }, fence: { name: 'Panjara', price: 60 }, shop: { name: 'Do‘kon (kiosk)', price: 1500 }, flag: { name: 'Bayroq', price: 30 }, antenna: { name: 'Antenna', price: 80 },
  },
  wear: {
    o_tee: { name: 'Mars futbolkasi', price: 90, slot: 'outfit', sec: 'kiyim', c: '#efe6da', t: '#e8a060', st: 'tee' }, o_sport: { name: 'Sport kostyum', price: 180, slot: 'outfit', sec: 'kiyim', c: '#2b5fb8', t: '#f2efe9', st: 'stripes' },
    o_work: { name: 'Ish kombinezoni', price: 120, slot: 'outfit', sec: 'kiyim', c: '#e87a2a', t: '#f0c46b', st: 'vest' }, o_jacket: { name: 'Kosmik kurtka', price: 260, slot: 'outfit', sec: 'kiyim', c: '#c0443a', t: '#2b2b33', st: 'jacket' }, o_gala: { name: 'Bayram libosi', price: 450, slot: 'outfit', sec: 'kiyim', c: '#1b1b22', t: '#f0c46b', st: 'gala' },
    s_boot: { name: 'Mars etigi', price: 80, slot: 'shoes', sec: 'oyoq', c: '#6b3a22', t: '#3a2a24' }, s_sneak: { name: 'Krossovka', price: 110, slot: 'shoes', sec: 'oyoq', c: '#f2efe9', t: '#c0443a' }, s_jet: { name: 'Reaktiv etik', price: 340, slot: 'shoes', sec: 'oyoq', c: '#2b2b33', t: '#5fe3ff', glow: 1 }, s_gold: { name: 'Oltin tufli', price: 500, slot: 'shoes', sec: 'oyoq', c: '#f0c46b', t: '#c98a2e' },
    a_cat: { name: 'Mushuk quloqlari', price: 120, slot: 'head', sec: 'aks' }, a_hat: { name: 'Shlyapa', price: 160, slot: 'head', sec: 'aks' }, a_halo: { name: 'Nur halqa', price: 700, slot: 'head', sec: 'aks' }, a_crown: { name: 'Toj', price: 900, slot: 'head', sec: 'aks' },
    a_pack: { name: 'Ryukzak', price: 140, slot: 'back', sec: 'aks' }, a_cape: { name: 'Plashch', price: 300, slot: 'back', sec: 'aks' }, a_wings: { name: 'Qanotlar', price: 650, slot: 'back', sec: 'aks' }, a_jet: { name: 'Jetpak', price: 800, slot: 'back', sec: 'aks' },
  },
  vehicles: {
    sedan: { name: 'Oddiy avtomobil «Qadam»', sec: 'avto', type: 'Oddiy', price: 800, speed: 17, acc: 9, handle: 7, seats: 3 },
    rover: { name: 'Mars rover', sec: 'avto', type: 'Yo‘ltanlamas', price: 900, speed: 16, acc: 7, handle: 6, seats: 3 },
    ev: { name: 'Elektromobil «Volt»', sec: 'avto', type: 'Elektr', price: 1200, speed: 19, acc: 15, handle: 8, seats: 3 },
    suv: { name: 'SUV «Qum bo‘roni»', sec: 'avto', type: 'SUV', price: 1600, speed: 19, acc: 8, handle: 6, seats: 4 },
    hover: { name: 'Hoverkar', sec: 'avto', type: 'Kelajak', price: 2600, speed: 28, acc: 12, handle: 8, seats: 2 },
    sport: { name: 'Sport avtomobil «Feniks»', sec: 'avto', type: 'Sport', price: 3200, speed: 28, acc: 17, handle: 9, seats: 1 },
    quad: { name: 'Kvadratsikl', sec: 'moto', type: 'Kvadratsikl', price: 1000, speed: 18, acc: 12, handle: 8, seats: 1 },
    moto: { name: 'Mars moto', sec: 'moto', type: 'Mototsikl', price: 1300, speed: 22, acc: 14, handle: 9, seats: 1 },
    jetbike: { name: 'Reaktiv mototsikl', sec: 'moto', type: 'Kelajak', price: 4200, speed: 32, acc: 16, handle: 9, seats: 1 },
  },
  repaint: 60, tune: { max: 3, speed: 0.06, acc: 0.12, k: 0.25 },
  walk_speed: 7, start_coins: 1500, daily: 150, mine_reward: 12, upgrade: { 2: 0.6, 3: 1.0 },
};
// ---- 16–29: darajalar, topshiriqlar, musobaqalar, savdo, bank, garaj, tadbirlar
const LEVELS = [[1, 'Yangi kelgan'], [5, 'Mars fuqarosi'], [10, 'Uy egasi'], [20, 'Tajribali fuqaro'], [30, 'Mars tadbirkori'], [50, 'Mars afsonasi']];
const MAX_LV = 50, xpNeed = l => 40 + 20 * l;
const lvlOf = xp0 => { let l = 1, xp = xp0 || 0; while (l < MAX_LV && xp >= xpNeed(l)) { xp -= xpNeed(l); l++; } return { l, in: xp, need: l < MAX_LV ? xpNeed(l) : 0 }; };
const titleOf = l => { let t = LEVELS[0][1]; for (const [a, n] of LEVELS) if (l >= a) t = n; return t; };
const LV_GATE = { houses: { tower: 3, villa: 5, mansion: 10 }, vehicles: { ev: 3, suv: 4, moto: 5, sport: 8, hover: 12, jetbike: 20 }, furniture: { robot: 5, arcade: 8, rocket: 10, meteor: 12 }, exterior: { shop: 3, playground: 4, pool: 5, fountain: 5, statue: 8 }, wear: { o_gala: 6, a_wings: 10, s_gold: 12, a_halo: 15, a_jet: 20, a_crown: 25 } };
for (const [g, o] of Object.entries(LV_GATE)) for (const [k, l] of Object.entries(o)) if (CATALOG[g][k]) CATALOG[g][k].lv = l;
DISTRICTS.lux.lv = 5;
const QUESTS = {
  job: { name: 'Kasbda 2 ta ish bajaring', goal: 2, coins: 80, xp: 40 },
  harvest: { name: 'Issiqxonada 3 marta hosil yig‘ing', goal: 3, coins: 70, xp: 40 },
  lap: { name: 'Poyga trassasida 2 davra yuring', goal: 2, coins: 60, xp: 35 },
  race: { name: 'Bitta guruh poygasida qatnashing', goal: 1, coins: 90, xp: 50 },
  mine: { name: '5 ta kristall toping', goal: 5, coins: 50, xp: 30 },
  visit: { name: 'Kimningdir uyiga mehmonga boring', goal: 1, coins: 50, xp: 30 },
  place: { name: 'Uyingiz yoki hovlingizga 2 ta buyum qo‘ying', goal: 2, coins: 40, xp: 30 },
  event: { name: 'Tadbirda 3 daqiqa qatnashing', goal: 3, coins: 60, xp: 40 },
  explore: { name: 'Yangi joy kashf qiling', goal: 1, coins: 40, xp: 30 },
  chat: { name: 'Chatda salom yozing', goal: 1, coins: 20, xp: 15 },
  sell: { name: 'Bozorda hosil soting', goal: 1, coins: 40, xp: 25 },
};
const Q_ALL = { coins: 100, xp: 80 };
const ECON = { cap: 15000, loanCut: 0.5, loanMin: 500, loanMax: 3000, fee: 0.05, giftMin: 10, giftMax: 2000, giftDay: 3000, recvDay: 4000, rateWin: 300000, rateMax: 1200 };
const LOAN_LIMIT = 2; // birinchi kredit + to'langach yana bitta
const loanMaxOf = l => Math.min(ECON.loanMax, ECON.loanMin + 250 * (l - 1));
const GARAGE = { base: 2, exp: [400, 900, 1800, 3500], kit: 45, kitHp: 50, wearM: 300, decals: { none: { name: 'Oddiy', price: 0 }, stripe: { name: 'Poyga chizig‘i', price: 120 }, twin: { name: 'Qo‘sh chiziq', price: 160 }, flame: { name: 'Olov naqshi', price: 220 }, gold: { name: 'Oltin bezak', price: 400 } } };
// narxlar qimmatroq: uylar, transport va buyumlar tez olinib qolmasin
{ const r10 = v => Math.max(10, Math.round(v / 10) * 10);
  for (const [g, k] of Object.entries({ houses: 5, vehicles: 5, furniture: 3, exterior: 3, wear: 3, pieces: 2 })) for (const it of Object.values(CATALOG[g] || {})) if (it.price) it.price = r10(it.price * k);
  GARAGE.exp = GARAGE.exp.map(v => v * 2); for (const D of Object.values(GARAGE.decals)) D.price *= 2; CATALOG.repaint *= 2;
  for (const T of FARM.tech) if (T.price) T.price *= 2; }
const RACE2 = { laps: 2, max: 8, lobbyMs: 15000, countMs: 5000, runMs: 300000, tailMs: 60000, pay: [120, 70, 40], xp: [80, 60, 45], xpRest: 30, week: [600, 350, 200], champ: [1500, 900, 500], pts: [10, 6, 4], ptsRest: 1 };
const POIS = [
  ['hub', 'Markaziy maydon', 0, 0, 30], ['lux', 'Hashamat tumani', 200, -90, 45], ['green', 'Yashil vodiy', -200, -90, 45], ['biz', 'Biznes tumani', 200, 90, 45], ['social', 'Ijtimoiy markaz', -200, 90, 45],
  ['race', 'Poyga trassasi', 0, -235, 60], ['bank', 'PlayRell Bank', 252, 148, 26], ['port', 'Kosmoport', 0, 240, 26], ['lake', 'Ko‘l', -240, -110, 30], ['stage', 'Konsert sahnasi', -262, 95, 20],
  ['dance', 'Raqs maydonchasi', -225, 95, 14], ['service', 'Avto servis', 213, 96, 16], ['studio', 'Dizayn studiyasi', 213, 148, 16], ['company', 'Qurilish kompaniyasi', 250, 96, 16],
  ['bazaar', 'Ferma bozori', -199, -40, 16], ['park', 'Qimmat mashinalar parkovkasi', 264, -140, 25], ['bigg', 'Katta garaj', 266, -44, 18], ['gh', 'Issiqxonalar', -232, -155, 25],
];
const NY = { k: 'yangiyil', name: '🎄 Yangi yil bayrami', where: 'Markaziy maydon, archa yonida', x: -20, z: -14, r: 24, about: 'Archa yoniga keling — har daqiqada +5 tanga va bayram kayfiyati!' };
const nySeason = () => { const m = new Date(Date.now() + 5 * 3600e3); return m.getUTCMonth() === 11 || (m.getUTCMonth() === 0 && m.getUTCDate() <= 10); };
const wkOf = ms => Math.floor((ms + 5 * 3600e3 + 3 * 86400e3) / (7 * 86400e3));
const wkEnd = w => (w + 1) * 7 * 86400e3 - 3 * 86400e3 - 5 * 3600e3;
const champOn = () => [6, 0].includes(new Date(Date.now() + 5 * 3600e3).getUTCDay());
Object.assign(CATALOG, { levels: LEVELS, max_lv: MAX_LV, quests: QUESTS, q_all: Q_ALL, econ: ECON, garage: GARAGE, race2: RACE2, pois: POIS, ev_ny: NY });
const vSpeed = (d, v) => CATALOG.vehicles[v].speed * (1 + CATALOG.tune.speed * ((d.vtune || {})[v] || 0));
// Chat moderatsiyasi
const BAD = ['jalab', 'qanjiq', 'itvachcha', 'sikay', 'sikam', 'siktir', 'qotoq', 'onangni', 'dalbayob', 'dolbayob', 'blyat', 'blya', 'suka', 'pidor', 'pidar', 'nahuy', 'naxuy', 'pizd', 'yeban', 'yebat', 'mudak', 'gandon', 'fuck', 'bitch', 'asshole', 'nigger', 'nigga', 'faggot', 'ahmoq', 'haromi', 'xaromi'];
const ILLEGAL = ['narkot', 'geroin', 'kokain', 'marixuana', 'nasha ', 'zakladka', 'porno', 'porn', 'intim xizmat', 'qurol sot', 'pul ishlash havola'];
function moderate(text) {
  const norm = text.toLowerCase().replace(/[0@]/g, m => (m === '0' ? 'o' : 'a')).replace(/1/g, 'i').replace(/3/g, 'e').replace(/[‘’ʻʼ'`]/g, '');
  if (/(https?:\/\/|www\.|t\.me\/|\b[a-z0-9-]+\.(com|ru|uz|net|org|io|me|xyz)\b|@[a-z0-9_]{4,})/i.test(text)) return { block: 'Havola va reklama yuborib bo‘lmaydi.' };
  if (/(\d[\s-]?){9,}/.test(text)) return { block: 'Telefon raqam yuborib bo‘lmaydi.' };
  if (ILLEGAL.some(w => norm.includes(w))) return { block: 'Bu mavzu Marsda taqiqlangan.' };
  let out = text, bad = false;
  for (const w of BAD) {
    const re = new RegExp(w.split('').join('[^a-zа-я]?'), 'gi');
    if (re.test(norm)) { bad = true; out = out.replace(new RegExp(w.split('').join('\\W?'), 'gi'), m => '*'.repeat(m.length)); }
  }
  if (bad && !/\*{2,}/.test(out)) out = '***';
  return { text: out, bad };
}
const ROOM_CELLS = 7, EXT_SLOTS = 6, ROOM_MAX = 40, YARD_MAX = 40;
const EXT_POS = [[-9.5, 7], [9.5, 7], [-9.5, -7], [9.5, -7], [-5, 10.5], [5, 10.5]];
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

// Vercel /api/mars-auth bergan chipta (Ed25519). Faqat ochiq kalit shu yerda.
const TICKET_PUB = 'ILhU5HYw9Yl8xW/jI1gyxYoOgA2Edtm/Ajve8NvhpwI=';
let ticketKey = null;
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), ch => ch.charCodeAt(0));
async function verifyTicket(t) {
  try {
    if (typeof t !== 'string' || t.length > 600) return null;
    const [p, sg] = t.split('.'); if (!p || !sg) return null;
    if (!ticketKey) ticketKey = await crypto.subtle.importKey('raw', unb64(TICKET_PUB), { name: 'Ed25519' }, false, ['verify']);
    if (!(await crypto.subtle.verify({ name: 'Ed25519' }, ticketKey, unb64(sg), new TextEncoder().encode(p)))) return null;
    const j = JSON.parse(new TextDecoder().decode(unb64(p)));
    if (!/^[0-9]{1,15}$/.test(String(j.u)) || !(j.e > Date.now() / 1000)) return null;
    return { id: String(j.u), name: String(j.n || '') };
  } catch (e) { console.log('ticket', e?.message); return null; }
}

// ---------------------------------------------------------------- Worker
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/mars' || url.pathname === '/mars/health') {
      const stub = env.WORLD.get(env.WORLD.idFromName('mars-world-1'));
      return stub.fetch(req);
    }
    if (url.pathname === '/' || url.pathname === '/health') return Response.json({ service: 'playrell-mars', ok: true, tg: !!env.TELEGRAM_BOT_TOKEN });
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
    // Yangi dunyo: v2 — hamma narsa noldan (faqat o'yin egasi ro'yxati saqlanadi)
    if ((await this.storage.get('ver')) !== 2) {
      const owners = await this.storage.get('owners');
      await this.storage.deleteAll();
      if (owners) await this.storage.put('owners', owners);
      await this.storage.put('ver', 2);
    }
    const stored = await this.storage.list({ prefix: 'plot:' });
    for (const id of Object.keys(LAYOUT)) this.plots[id] = stored.get('plot:' + id) || {};
    this.nodes = (await this.storage.get('nodes2')) || null;
    if (!this.nodes) {
      let s = 4242; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      this.nodes = []; for (let n = 0; n < 70; n++) { const a = rnd() * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a), q = Math.pow(cx ** 4 + cz ** 4, 0.25), d = (306 + rnd() * 14) / q; this.nodes.push({ id: n, x: Math.round(Math.max(-322, Math.min(322, cx * d)) * 10) / 10, z: Math.round(Math.max(-322, Math.min(322, cz * d)) * 10) / 10, ready: 0 }); }
      await this.storage.put('nodes2', this.nodes.map(n => ({ ...n, ready: 0 })));
    }
    this.events = (await this.storage.get('events')) || [];
    this.raceTop = (await this.storage.get('racetop')) || [];
    this.chatlog = (await this.storage.get('chatlog')) || [];
    this.owners = new Set((await this.storage.get('owners')) || []);
    // eski 6 ta hovli joyi → erkin hovli (yard)
    for (const id of Object.keys(LAYOUT)) { const p = this.plots[id]; if (p.ext && p.ext.some(Boolean)) { p.yard = p.yard || []; p.ext.forEach((k, i) => { if (k) p.yard.push([k, EXT_POS[i][0], EXT_POS[i][1], 0]); }); p.ext = []; this.savePlot(id); } }
    this.reports = new Map(); this.evAnn = -1; this.evT = 0;
    this.lst = (await this.storage.get('lst')) || [];
    this.histlog = (await this.storage.get('hist')) || [];
    this.week = (await this.storage.get('week')) || { wk: wkOf(Date.now()), top: [] };
    this.champ = (await this.storage.get('champ')) || { wk: wkOf(Date.now()), pts: {} };
    this.wins = (await this.storage.get('racewins')) || [];
    this.susLog = (await this.storage.get('sus')) || [];
    this.rs = new Map(); this.chests = []; this.evRun = null; this.ledX = new Map(); this.wkT = 0;
    this.shopWk = (await this.storage.get('shopwk')) || { wk: wkOf(Date.now()), s: {} };
    this.shopCr = (await this.storage.get('shopcr')) || { wk: -1, plot: '' };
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
    const out = { id, x: L.x, z: L.z, price: L.price, no: L.no, d: L.d };
    if (p.owner) Object.assign(out, { owner: p.owner, oname: p.oname || '', house: p.house || null, yard: p.yard || [], access: p.access || 'all', sale: p.sale || 0, build: p.house?.style === 'custom' ? (p.build || []) : undefined, pets: p.pets?.length ? p.pets : undefined, yx: p.yx || 0, mg: p.mg?.length ? p.mg : undefined, mt: p.mt || undefined, guards: p.guards || undefined });
    if (p.owner && p.shop) out.shop = this.shopPub(id);
    return out;
  }
  savePlot(id) { this.storage.put('plot:' + id, this.plots[id]); }
  // ---- o'yinchi do'konlari
  shopAt(id) { const p = this.plots[id], L = LAYOUT[id]; if (!p?.owner || !p.shop || !L) return null; const y = (p.yard || []).find(e => e[0] === 'shop'); return y ? { p, x: L.x + y[1], z: L.z + y[2] } : null; }
  shopPub(id) { const p = this.plots[id], S = p.shop, wk = wkOf(Date.now()); return { n: S.n, it: S.it || {}, rb: S.rb ? 1 : 0, cr: this.shopCr.wk === wk && this.shopCr.plot === id ? 1 : 0, on: !!this.shopAt(id) }; }
  shopOpen(id) { const p = this.plots[id]; return !!(p?.shop && (p.shop.rb || this.online.has(p.owner))); }
  // qorovul: begona o'yinchini uy hududiga kiritmaydi
  guardBlock(c, d, x, z) {
    if (c.owner || c.npc) return null;
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), id = `p${i}_${j}`, L = LAYOUT[id]; if (!L) return null;
    if (Math.abs(x - L.x) > GUARD.half || Math.abs(z - L.z) > GUARD.half) return null;
    let p = this.plots[id]; if (!p?.owner) return null; const mid = p.mt || id; p = this.plots[mid] || p;
    if (!p.guards || p.owner === d.id || (d.friends || []).includes(p.owner)) return null;
    { const A = this.shopAt(mid); if (A && Math.hypot(x - A.x, z - A.z) < 8) return null; } // do'kon kioski yoniga xaridorlar kira oladi
    const st = c.job && c.job.steps[c.job.i]; if (st && Math.abs(st.x - L.x) < 15 && Math.abs(st.z - L.z) < 15) return null;
    const dx = x - L.x, dz = z - L.z, o = GUARD.half + 1.2;
    return Math.abs(dx) > Math.abs(dz) ? [L.x + Math.sign(dx || 1) * o, z] : [x, L.z + Math.sign(dz || 1) * o];
  }
  event(text) { this.events.push({ text, at: Math.floor(Date.now() / 1000) }); this.events = this.events.slice(-25); this.storage.put('events', this.events); }
  // Poyga: davra serverda, mv kelganda nazorat nuqtalari bo'yicha hisoblanadi
  raceStep(c, d) {
    const near = k => Math.hypot(c.x - RACE.cps[k][0], c.z - RACE.cps[k][1]) < RACE.r;
    const now = Date.now();
    if (!c.v) { if (c.race) { c.race = null; this.send(c, { t: 'race', s: 'stop' }); } return; }
    const R = c.race;
    if (R && now - R.t > 240000) { c.race = null; this.send(c, { t: 'race', s: 'stop' }); return; }
    if (R && R.n === 3 && near(0)) {
      const ms = now - R.t; c.race = { t: now, n: 0, dir: 0 };
      if (ms < 15000) return this.send(c, { t: 'race', s: 'start' });
      d.laps = d.lapDay === today() ? (d.laps || 0) : 0; d.lapDay = today();
      let reward = 0, msg = `Davra: ${(ms / 1000).toFixed(2)} s`;
      if (d.laps < RACE.maxLaps) { reward += RACE.lapCoins; d.laps++; }
      this.gainXp(c, d, d.laps <= RACE.maxLaps ? 10 : 4); this.qInc(c, d, 'lap');
      { const W = this.week; if (W.wk === wkOf(now)) { const wi = W.top.findIndex(r => r.id === d.id); if (wi < 0 || ms < W.top[wi].ms) { W.top = W.top.filter(r => r.id !== d.id); W.top.push({ id: d.id, name: d.name, ms }); W.top.sort((a, b) => a.ms - b.ms); W.top = W.top.slice(0, 20); this.storage.put('week', W); } } }
      const pb = !d.raceBest || ms < d.raceBest;
      if (pb) { if (d.raceBest) reward += RACE.pb; d.raceBest = ms; msg += ' · shaxsiy rekord!'; }
      const rec = !this.raceTop.length || ms < this.raceTop[0].ms;
      if (pb) {
        this.raceTop = this.raceTop.filter(r => r.id !== d.id); this.raceTop.push({ id: d.id, name: d.name, ms }); this.raceTop.sort((a, b) => a.ms - b.ms); this.raceTop = this.raceTop.slice(0, 10);
        this.storage.put('racetop', this.raceTop);
      }
      if (rec) { reward += RACE.record; msg += ' · 🏆 TRASSA REKORDI!'; this.event(`🏁 ${d.name} trassa rekordini o‘rnatdi: ${(ms / 1000).toFixed(2)} s`); this.bcast({ t: 'chat', name: '🏁 Poyga', text: `${d.name} yangi trassa rekordi: ${(ms / 1000).toFixed(2)} s`, at: Math.floor(now / 1000) }); }
      const net = this.earn(d, reward, 'work', c); this.savePlayer(d); this.send(c, this.me(c));
      this.send(c, { t: 'race', s: 'lap', ms, reward: net, pb, rec });
      this.rsLap(c, d);
      return this.toast(c, msg + (net ? ` (${this.coinTxt(net)})` : ''));
    }
    if (!R) { if (near(0)) { c.race = { t: now, n: 0, dir: 0 }; this.send(c, { t: 'race', s: 'start' }); } return; }
    const next = R.dir === 0 ? null : (R.dir > 0 ? [1, 2, 3] : [3, 2, 1])[R.n];
    if (R.dir === 0) { if (near(1)) { R.dir = 1; R.n = 1; this.send(c, { t: 'race', s: 'cp', n: 1 }); } else if (near(3)) { R.dir = -1; R.n = 1; this.send(c, { t: 'race', s: 'cp', n: 1 }); } else if (near(0)) R.t = now; }
    else if (next !== undefined && R.n < 3 && near(next)) { R.n++; this.send(c, { t: 'race', s: 'cp', n: R.n }); }
  }
  savePlayer(d) { this.players.set(d.id, d); this.storage.put('player:' + d.id, d); }
  plotChanged(id) { this.savePlot(id); this.bcast({ t: 'plot', plot: this.plotPub(id) }); }
  ownedBy(pid) { return Object.keys(this.plots).filter(id => this.plots[id].owner === pid); }
  plotGrp(id) { return [id, ...(this.plots[id]?.mg || [])]; }
  yardCap(p) { return (YARD_UP[p.yx || 0] || YARD_UP[0]).cap + (p.mg?.length ? 40 : 0); }
  yardB(id) { const b = [-12, 12, -12, 12], A = LAYOUT[id]; for (const g of this.plots[id]?.mg || []) { const B = LAYOUT[g]; if (!B) continue; const dx = B.x - A.x, dz = B.z - A.z; b[0] = Math.min(b[0], dx - 12); b[1] = Math.max(b[1], dx + 12); b[2] = Math.min(b[2], dz - 12); b[3] = Math.max(b[3], dz + 12); } return b; }
  // uy hayvonlari: orqangizdan yurmayotganlari asosiy uyingizda yashaydi
  syncPets(d) {
    const home = (d.pets || []).filter(k => k !== d.pet); let put = false;
    for (const id of this.ownedBy(d.id)) {
      const p = this.plots[id], want = !put && p.house && home.length ? home : null; if (want) put = true;
      if (JSON.stringify(p.pets || null) !== JSON.stringify(want)) { if (want) p.pets = want; else delete p.pets; this.plotChanged(id); }
    }
  }
  // yer egasini almashtirish (birlashtirilgan yerlar birga o'tadi)
  xferPlots(id, sd, d) {
    const p = this.plots[id];
    for (const it of p.items || []) { sd.inv[it[0]] = (sd.inv[it[0]] || 1) - 1; d.inv[it[0]] = (d.inv[it[0]] || 0) + 1; }
    for (const e of p.yard || []) { sd.inv[e[0]] = (sd.inv[e[0]] || 1) - 1; d.inv[e[0]] = (d.inv[e[0]] || 0) + 1; }
    for (const k of Object.keys(sd.inv)) if (sd.inv[k] <= 0) delete sd.inv[k];
    for (const g of this.plotGrp(id)) { const q = this.plots[g]; if (q?.shop) { const f = this.farmDoc(sd); for (const [k, v] of Object.entries(q.shop.it || {})) if (v[0] > 0) f.crops[k] = (f.crops[k] || 0) + v[0]; delete q.shop; } }
    for (const g of this.plotGrp(id)) { const q = this.plots[g]; q.owner = d.id; q.oname = d.name; delete q.sale; delete q.pets; q.since = Math.floor(Date.now() / 1000); this.plotChanged(g); }
    this.syncPets(sd); this.syncPets(d);
  }
  freeCount(d, item) {
    let used = 0;
    for (const id of this.ownedBy(d.id)) { const p = this.plots[id]; used += (p.items || []).filter(i => i[0] === item).length + (p.yard || []).filter(e => e[0] === item).length; }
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
    for (const id of own) { const p = this.plots[id]; for (const it of [...(p.items || []), ...(p.yard || [])]) used[it[0]] = (used[it[0]] || 0) + 1; }
    const free = {}; for (const [k, v] of Object.entries(d.inv)) if (v - (used[k] || 0) > 0) free[k] = v - (used[k] || 0);
    const friends = d.friends.slice(0, 100).map(f => ({ id: f, name: this.players.get(f)?.name || this.names?.[f] || 'Do‘st', online: this.online.has(f) }));
    const j = c.job, st = j && j.steps[j.i];
    const f = this.farmDoc(d);
    return { t: 'me', owner: !!c.owner, id: d.id, name: d.name, av: d.av, coins: d.coins, inv: d.inv, free, veh: d.veh, vcol: d.vcol || {}, vtune: d.vtune || {}, wear: d.wear || [], cur: c.v, code: d.code, plots: own, friends, daily: d.daily !== today(),
      jobs: d.jobs || {}, farm: { beds: f.beds, n: this.farmBeds(d), seeds: f.seeds, crops: f.crops, tech: f.tech }, mute: Math.max(0, Math.ceil(((d.muteUntil || 0) - Date.now()) / 1000)), ride: c.ride || null,
      job: j && { k: j.k, i: j.i, n: j.steps.length, x: st.x, z: st.z, act: st.act, hold: st.hold, r: st.r, veh: !!st.veh, label: st.label || '', quiz: st.quiz ? j.order : null, reward: j.reward },
      lv: lvlOf(d.xp), xp: d.xp || 0, q: this.qDoc(d), loan: d.loan || null, loanMax: loanMaxOf(lvlOf(d.xp).l), loanN: d.loanN || 0, loanLim: LOAN_LIMIT, owe: this.debtList(d.owe), lent: this.debtList(d.lent),
      gslots: this.gslots(d), vcount: this.vehCount(d), gx: d.gx || 0, kits: d.kits || 0, vhp: d.vhp || {}, vdec: d.vdec || {}, seen: d.seen || [], earned: d.eDay === today() ? (d.earned || 0) : 0,
      wins: d.wins || 0, pets: d.pets || [], pet: d.pet || '', drone: !!d.drone, hun: Math.round(d.hun ?? 100), en: Math.round(d.en ?? 100), npc: c.npc?.k || '', tut: d.tut || 0, giftN: d.giDay === today() ? (d.giN || 0) : 0, rs: c.rsid || null, hold: Math.max(0, Math.ceil(((d.hold || 0) - Date.now()) / 60000)) };
  }
  pinfo(c) { const v = c.v || (c.npc ? c.npc.k : ''); return { id: c.pid, name: (c.owner ? '👑 ' : '') + c.doc.name, av: c.doc.av, v, vc: v ? (c.doc.vcol || {})[v] || '' : '', vd: v ? (c.doc.vdec || {})[v] || '' : '', ride: c.ride || '', o: c.owner ? 1 : 0, lv: lvlOf(c.doc.xp).l, pet: c.doc.pet || '' }; }
  debtList(o) { const r = {}; for (const [k, v] of Object.entries(o || {})) if (v > 0) r[k] = [v, this.players.get(k)?.name || 'Do‘st']; return r; }
  // ---- iqtisod: daromad (kunlik limit, kredit 50%), tarix, shubhali faollik
  led(d, n, why) { n = Math.round(n); if (!n || this.owners.has(d.id)) return; d.led = [...(d.led || []).slice(-59), [Math.floor(Date.now() / 1000), n, why]]; this.ledX.set(d.id, (this.ledX.get(d.id) || 0) + n); }
  sus(d, why, n) { this.susLog = [...this.susLog.slice(-199), [Math.floor(Date.now() / 1000), d.id, d.name, why, n]]; this.storage.put('sus', this.susLog); }
  earn(d, n, kind, c) {
    n = Math.max(0, Math.round(n)); this.lastPaid = 0; this.lastCap = false; if (!n) return 0;
    if (this.owners.has(d.id)) return n;
    const now = Date.now();
    if (kind === 'work') {
      if ((d.hold || 0) > now) { if (c) this.toast(c, 'Shubhali faollik aniqlandi: daromad vaqtincha to‘xtatilgan.', false); return 0; }
      if (d.eDay !== today()) { d.eDay = today(); d.earned = 0; }
      const room = Math.max(0, ECON.cap - (d.earned || 0));
      if (n > room) { n = room; this.lastCap = true; if (c) this.toast(c, `Bugungi ish daromadi limiti (${ECON.cap}) to‘ldi. Ertaga davom eting!`, false); }
      if (!n) return 0;
      d.earned = (d.earned || 0) + n;
      if (!d.rw || now - d.rw[0] > ECON.rateWin) d.rw = [now, 0];
      d.rw[1] += n; if (d.rw[1] > ECON.rateMax) { d.hold = now + 30 * 60000; this.sus(d, 'rate', d.rw[1]); }
    }
    let paid = 0;
    if (d.loan && d.loan.left > 0) { paid = Math.min(d.loan.left, Math.ceil(n * ECON.loanCut)); d.loan.left -= paid; if (d.loan.left <= 0) { d.loan = null; if (c) this.toast(c, '🏦 Bank krediti to‘liq yopildi!'); } }
    this.lastPaid = paid; d.coins += n - paid;
    return n - paid;
  }
  coinTxt(net) { return `+${net} tanga` + (this.lastPaid ? ` (kreditga ${this.lastPaid})` : ''); }
  lvOk(c, n) { return !n || c.owner || lvlOf(c.doc.xp).l >= n; }
  gainXp(c, d, n) {
    n = Math.round(n); if (!(n > 0)) return; const a = lvlOf(d.xp).l; d.xp = (d.xp || 0) + n; const b = lvlOf(d.xp).l;
    if (b <= a) return;
    const un = []; for (const g of ['houses', 'vehicles', 'furniture', 'exterior', 'wear']) for (const it of Object.values(CATALOG[g])) if (it.lv > a && it.lv <= b) un.push(it.name);
    for (const D of Object.values(DISTRICTS)) if (D.lv > a && D.lv <= b) un.push(D.name + ' (maxsus hudud)');
    if (loanMaxOf(b) > loanMaxOf(a)) un.push(`Bank krediti ${loanMaxOf(b)} tangagacha`);
    if (c) { this.send(c, { t: 'lvup', l: b, title: titleOf(b), un }); this.bcast({ t: 'pupd', ...this.pinfo(c) }); }
    if (LEVELS.some(x => x[0] > a && x[0] <= b)) this.event(`⭐ ${d.name} ${b}-darajaga chiqdi — ${titleOf(b)}`);
  }
  // ---- kundalik topshiriqlar
  qDoc(d) {
    if (d.q?.day !== today()) { const pool = Object.keys(QUESTS).filter(k => k !== 'explore' || (d.seen || []).length < POIS.length).sort(() => Math.random() - 0.5).slice(0, 4); d.q = { day: today(), l: pool.map(k => [k, 0, 0]), all: 0 }; }
    return d.q;
  }
  qInc(c, d, k, n = 1) {
    const e = this.qDoc(d).l.find(x => x[0] === k); if (!e || e[1] >= QUESTS[k].goal) return;
    e[1] = Math.min(QUESTS[k].goal, e[1] + n);
    if (e[1] >= QUESTS[k].goal && c) this.toast(c, `✅ Topshiriq bajarildi: ${QUESTS[k].name}. Mukofotni “📋 Topshiriqlar”dan oling!`);
  }
  explore(c, d) {
    d.seen = d.seen || [];
    for (const [k, name, x, z, r] of POIS) {
      if (d.seen.includes(k) || Math.hypot(c.x - x, c.z - z) > r) continue;
      d.seen.push(k); const b = d.coins; this.earn(d, 10, 'work', c); this.led(d, d.coins - b, 'explore');
      this.gainXp(c, d, 25); this.qInc(c, d, 'explore'); this.savePlayer(d); this.send(c, this.me(c));
      return this.send(c, { t: 'disc', k, name, n: d.seen.length, of: POIS.length });
    }
  }
  async prize(pid, coins, xp, ann, note, item) {
    const d = await this.getPlayer(pid); if (!d) return;
    const c = this.online.get(pid), b = d.coins; this.earn(d, coins, 'prize'); if (item) d.inv[item] = (d.inv[item] || 0) + 1;
    this.led(d, d.coins - b, 'prize'); this.gainXp(c || null, d, xp); this.savePlayer(d);
    if (ann) { this.event(ann); this.bcast({ t: 'chat', name: '🏆 Mars', ch: 'all', text: ann, at: Math.floor(Date.now() / 1000) }); }
    if (c) { if (c.owner) d.coins = OWNER_COINS; this.send(c, this.me(c)); this.toast(c, `${note || ann} · +${coins} tanga${item ? ' · ' + CATALOG.furniture[item].name : ''}`); }
  }
  placeXp(c, d) { if (d.pxDay !== today()) { d.pxDay = today(); d.pxN = 0; } if (d.pxN < 20) { d.pxN++; this.gainXp(c, d, 3); } this.qInc(c, d, 'place'); this.savePlayer(d); }
  // ---- garaj
  gslots(d) { let g = 0; for (const id of this.ownedBy(d.id)) g += (this.plots[id].yard || []).filter(y => y[0] === 'garage').length; return GARAGE.base + (d.gx || 0) + Math.min(2, g); }
  vehCount(d) { return d.veh.length + this.lst.filter(l => l.s === d.id && l.k === 'veh').length; }
  // ---- savdo (foydalanuvchilar o'rtasida)
  lstLabel(l) { const cat = CATALOG; return (l.k === 'veh' ? cat.vehicles[l.w] : l.k === 'wear' ? cat.wear[l.w] : (cat.furniture[l.w] || cat.exterior[l.w]))?.name || '?'; }
  floorOf(k, w) { const cat = CATALOG; const it = k === 'veh' ? cat.vehicles[w] : k === 'wear' ? cat.wear[w] : (cat.furniture[w] || cat.exterior[w]); return Math.max(1, Math.round((it?.price || 0) * 0.25)); }
  plotFloor(id) { const p = this.plots[id]; return Math.max(1, Math.round(LAYOUT[id].price * 0.3 + (p.house ? (CATALOG.houses[p.house.style]?.price || 0) * 0.3 : 0) + (p.mg || []).reduce((a, g) => a + (LAYOUT[g]?.price || 0) * 0.3, 0))); }
  hist(e) { this.histlog = [...this.histlog.slice(-299), e]; this.storage.put('hist', this.histlog); }
  lstReturn(d, L) {
    if (L.k === 'item') d.inv[L.w] = (d.inv[L.w] || 0) + 1;
    else if (L.k === 'wear') { d.wear = d.wear || []; if (!d.wear.includes(L.w)) d.wear.push(L.w); }
    else if (!d.veh.includes(L.w)) { d.veh.push(L.w); d.vcol = { ...(d.vcol || {}), [L.w]: L.col || VCOLORS[0] }; d.vtune = { ...(d.vtune || {}), [L.w]: L.tune || 0 }; d.vdec = { ...(d.vdec || {}), [L.w]: L.dec || '' }; d.vhp = { ...(d.vhp || {}), [L.w]: L.hp ?? 100 }; }
  }
  sendLst(c) {
    const me = c.doc.id;
    this.send(c, { t: 'lst', l: this.lst, fee: ECON.fee,
      plots: Object.keys(LAYOUT).filter(id => this.plots[id].owner && this.plots[id].sale).map(id => { const p = this.plots[id]; return { id, no: LAYOUT[id].no, d: LAYOUT[id].d, price: p.sale, s: p.owner, sn: p.oname || '', house: p.house ? p.house.name : '', style: p.house?.style || '' }; }),
      hist: this.histlog.filter(h => h[1] === me || h[3] === me).slice(-30).reverse(), all: this.histlog.slice(-15).reverse() });
  }
  // ---- uy xavfsizligi
  canEnter(o, p, id) {
    const acc = p.access || 'all', inv = o.hinv && o.hinv[id] > Date.now();
    if (p.owner === o.doc.id || inv) return true;
    if (acc === 'none' || acc === 'invite') return false;
    if (acc === 'friends') return o.doc.friends.includes(p.owner) || o.owner;
    return true;
  }
  kickOut(o, id) { const L = LAYOUT[id]; o.house = null; o.x = L.x; o.z = L.z + PLOT / 2 + 3; o.t = Date.now(); this.send(o, { t: 'house_out' }); this.send(o, { t: 'pos', x: o.x, z: o.z, tp: 1 }); this.toast(o, 'Uy egasi kirishni chekladi.', false); }
  // ---- poyga musobaqalari (guruh / do'stlar / haftalik turnir / chempionat)
  rsPub(S) { return { id: S.id, mode: S.mode, host: S.host, hname: S.hname, st: S.st, ps: S.ps.map(p => [p, this.online.get(p)?.doc.name || '—', S.laps[p] || 0]), fin: S.fin, goAt: S.goAt || 0, t: S.t, laps: RACE2.laps, x2: !!S.x2, champ: !!S.champ, endAt: S.endAt || 0 }; }
  rsSend(S) { const o = JSON.stringify({ t: 'rs', s: this.rsPub(S) }); for (const p of S.ps) { const c = this.online.get(p); if (c) this.sendRaw(c, o); } }
  rsLeave(c, silent) {
    const S = c.rsid && this.rs.get(c.rsid); c.rsid = null; c.grid = null; if (!silent) this.send(c, { t: 'rs', s: null });
    if (!S) return;
    S.ps = S.ps.filter(p => p !== c.pid);
    if (!S.ps.length) return this.rs.delete(S.id);
    if (S.host === c.pid) { S.host = S.ps[0]; S.hname = this.online.get(S.host)?.doc.name || ''; }
    if (S.st === 'lobby' && S.ps.length < 2) S.goAt = 0;
    if (S.st === 'run' && S.ps.every(p => S.fin.some(f => f.id === p))) return this.rsEnd(S);
    this.rsSend(S);
  }
  rsTick() {
    const now = Date.now();
    for (const S of [...this.rs.values()]) {
      S.ps = S.ps.filter(p => this.online.get(p)?.rsid === S.id);
      if (!S.ps.length) { this.rs.delete(S.id); continue; }
      if (S.st === 'lobby' && S.goAt && now >= S.goAt) {
        if (S.ps.length < 2) { S.goAt = 0; this.rsSend(S); continue; }
        const E = this.evNow(); S.st = 'count'; S.t = now + RACE2.countMs; S.x2 = E.active && E.e.k === 'poyga'; S.champ = S.mode === 'normal' && champOn();
        S.ps.forEach((p, i) => { const c = this.online.get(p); if (!c) return; if (c.ride) this.rideOff(c, true); c.house = null; c.x = -4 - Math.floor(i / 2) * 6; c.z = -196 + (i % 2) * 6; c.t = now; c.race = null; c.grid = [c.x, c.z]; this.send(c, { t: 'pos', x: c.x, z: c.z, tp: 1, ry: Math.PI / 2 }); });
        this.rsSend(S);
      } else if (S.st === 'count' && now >= S.t) {
        S.st = 'run'; S.t = now;
        S.ps.forEach(p => { const c = this.online.get(p); if (c) { c.grid = null; c.race = { t: now, n: 0, dir: 0 }; this.send(c, { t: 'race', s: 'start' }); } });
        this.rsSend(S);
      } else if (S.st === 'run' && (now - S.t > RACE2.runMs || (S.endAt && now > S.endAt))) this.rsEnd(S);
    }
  }
  rsLap(c, d) {
    const S = c.rsid && this.rs.get(c.rsid); if (!S || S.st !== 'run' || S.fin.some(f => f.id === c.pid)) return;
    S.laps[c.pid] = (S.laps[c.pid] || 0) + 1;
    if (S.laps[c.pid] >= RACE2.laps) { S.fin.push({ id: c.pid, name: d.name, ms: Date.now() - S.t }); this.toast(c, `🏁 Marra! Siz ${S.fin.length}-o‘rindasiz.`); if (S.fin.length === 1) S.endAt = Date.now() + RACE2.tailMs; }
    if (S.ps.every(p => S.fin.some(f => f.id === p))) return this.rsEnd(S);
    this.rsSend(S);
  }
  rsEnd(S) {
    if (S.st === 'done') return; S.st = 'done'; this.rs.delete(S.id);
    const N = new Set([...S.ps, ...S.fin.map(f => f.id)]).size, out = [];
    S.fin.forEach((f, i) => {
      const c = this.online.get(f.id); if (!c) return; const d = c.doc;
      let coins = i < 3 ? RACE2.pay[i] : 10; if (N < 3) coins = Math.round(coins * 0.6); if (S.mode === 'friends') coins = Math.round(coins * 0.5); if (S.x2) coins *= 2;
      const b = d.coins, net = this.earn(d, coins, 'work', c); this.led(d, d.coins - b, 'race');
      this.gainXp(c, d, i < 3 ? RACE2.xp[i] : RACE2.xpRest); this.qInc(c, d, 'race');
      if (i === 0 && N >= 2) this.addWin(d);
      if (S.champ && N >= 2) this.champAdd(d, i < 3 ? RACE2.pts[i] : RACE2.ptsRest);
      this.savePlayer(d); this.send(c, this.me(c)); out.push({ ...f, coins: net, pts: S.champ && N >= 2 ? (i < 3 ? RACE2.pts[i] : RACE2.ptsRest) : 0 });
    });
    for (const p of S.ps) {
      const c = this.online.get(p); if (!c) continue;
      if (!S.fin.some(f => f.id === p)) { this.gainXp(c, c.doc, 15); this.qInc(c, c.doc, 'race'); this.savePlayer(c.doc); this.send(c, this.me(c)); }
      c.rsid = null; c.grid = null; this.send(c, { t: 'rs', s: null, res: { fin: out, mode: S.mode, champ: S.champ, x2: S.x2, n: N } });
    }
    if (S.fin[0] && N >= 2) this.event(`🏁 ${S.fin[0].name} ${S.mode === 'friends' ? 'do‘stlar poygasida' : 'guruh poygasida'} g‘olib bo‘ldi`);
  }
  addWin(d) { d.wins = (d.wins || 0) + 1; this.wins = this.wins.filter(w => w.id !== d.id); this.wins.push({ id: d.id, name: d.name, w: d.wins }); this.wins.sort((a, b) => b.w - a.w); this.wins = this.wins.slice(0, 20); this.storage.put('racewins', this.wins); }
  champAdd(d, n) { const wk = wkOf(Date.now()); if (this.champ.wk !== wk) return; const e = this.champ.pts[d.id] || [d.name, 0]; e[0] = d.name; e[1] += n; this.champ.pts[d.id] = e; this.storage.put('champ', this.champ); }
  async checkWeek() {
    const wk = wkOf(Date.now());
    if (this.shopWk.wk !== wk) {
      const old = this.shopWk; this.shopWk = { wk, s: {} }; this.storage.put('shopwk', this.shopWk);
      const best = Object.entries(old.s).sort((a, b) => b[1][2] - a[1][2])[0], prev = this.shopCr.plot;
      this.shopCr = { wk, plot: best && best[1][2] > 0 && this.plots[best[0]]?.owner === best[1][0] ? best[0] : '' }; this.storage.put('shopcr', this.shopCr);
      if (this.shopCr.plot) await this.prize(best[1][0], SHOPX.prize, 150, `🏪 Haftaning eng yaxshi do‘koni: “${best[1][1]}” (${best[1][2]} tanga savdo)`, '👑 Do‘koningiz haftaning eng yaxshisi bo‘ldi!', 'cup_gold');
      for (const id of new Set([prev, this.shopCr.plot])) if (id && this.plots[id]?.owner) this.plotChanged(id);
    }
    if (this.week.wk !== wk) {
      const old = this.week; this.week = { wk, top: [] }; this.storage.put('week', this.week);
      for (let i = 0; i < 3 && i < old.top.length; i++) { const r = old.top[i]; await this.prize(r.id, RACE2.week[i], 120 - i * 30, i === 0 ? `🏆 Haftalik turnir g‘olibi: ${r.name} (${(r.ms / 1000).toFixed(2)} s)` : null, `🏆 Haftalik turnir: ${i + 1}-o‘rin`, ['cup_gold', 'cup_silver', 'cup_bronze'][i]); }
    }
    if (this.champ.wk !== wk) {
      const old = this.champ; this.champ = { wk, pts: {} }; this.storage.put('champ', this.champ);
      const top = Object.entries(old.pts).sort((a, b) => b[1][1] - a[1][1]).slice(0, 3);
      for (let i = 0; i < top.length; i++) { const [id, [name, pt]] = top[i]; await this.prize(id, RACE2.champ[i], 200 - i * 50, i === 0 ? `🏆 Maxsus chempionat g‘olibi: ${name} (${pt} ochko)` : null, `🏆 Maxsus chempionat: ${i + 1}-o‘rin`, ['cup_champ', 'cup_silver', 'cup_bronze'][i]); }
    }
  }
  // ---- fermerlik
  farmDoc(d) { d.farm = d.farm || { beds: [], seeds: {}, crops: {}, tech: 0 }; return d.farm; }
  farmBeds(d) { let gh = 0; for (const id of this.ownedBy(d.id)) gh += (this.plots[id].yard || []).filter(y => y[0] === 'greenhouse').length; return FARM.base + FARM.per_gh * Math.min(FARM.max_gh, gh); }
  nearFarm(c, d) {
    if (GREENHOUSES.some(([x, z]) => Math.hypot(c.x - x, c.z - z) < 13)) return true;
    for (const id of this.ownedBy(d.id)) { const L = LAYOUT[id]; for (const y of this.plots[id].yard || []) if (y[0] === 'greenhouse' && Math.hypot(c.x - (L.x + y[1]), c.z - (L.z + y[2])) < 7) return true; }
    return false;
  }
  growMs(d, s) { return SEEDS[s].min * 60000 * (1 - FARM.tech[this.farmDoc(d).tech || 0].cut); }
  // ---- kasblar
  addXp(c, d, k, xp) {
    d.jobs = d.jobs || {}; const before = jobLevel(d.jobs[k] || 0); d.jobs[k] = (d.jobs[k] || 0) + Math.round(xp); this.gainXp(c, d, xp);
    const after = jobLevel(d.jobs[k]); if (after > before) { this.toast(c, `🎉 ${JOBS[k].name}: ${after}-daraja! Mukofotlar +${(after - 1) * 10}%`); this.event(`${JOBS[k].icon} ${d.name} ${JOBS[k].name.toLowerCase()} kasbida ${after}-darajaga chiqdi`); }
  }
  newJob(c, d, k) {
    const lv = jobLevel((d.jobs || {})[k] || 0), mult = 1 + 0.1 * (lv - 1), pick = a => a[Math.floor(Math.random() * a.length)];
    let steps = [], base = 0;
    if (k === 'courier') {
      const P = PLACES.jobs, houses = Object.keys(this.plots).filter(id => this.plots[id].house && this.plots[id].owner !== d.id);
      const id = houses.length ? pick(houses) : pick(Object.keys(LAYOUT)), L = LAYOUT[id], tx = L.x, tz = L.z + PLOT / 2;
      const label = this.plots[id].house ? '“' + this.plots[id].house.name + '”' : `№${L.no} uchastka`;
      steps = [{ x: P.x, z: P.z, act: '📦 Yukni olish', hold: 1200, r: 9, label: 'Ish markazi' }, { x: tx, z: tz, act: '📦 Yetkazish', hold: 800, r: 8, label }];
      base = 20 + Math.hypot(tx - P.x, tz - P.z) / 6;
    } else if (k === 'driver') {
      if (!d.veh.length) return this.toast(c, 'Haydovchi bo‘lish uchun transport kerak. Mars Market yoki Garajdan oling.', false);
      const a = STOPS.slice().sort((p, q) => Math.hypot(p[0] - c.x, p[1] - c.z) - Math.hypot(q[0] - c.x, q[1] - c.z))[Math.floor(Math.random() * 3)];
      const far = STOPS.filter(b => Math.hypot(b[0] - a[0], b[1] - a[1]) > 60), b = pick(far.length ? far : STOPS);
      steps = [{ x: a[0], z: a[1], act: '🧍 Yo‘lovchini olish', hold: 1500, r: 7, veh: 1, label: 'Bekat' }, { x: b[0], z: b[1], act: '🏁 Yo‘lovchini tushirish', hold: 1000, r: 7, veh: 1, label: 'Manzil bekati' }];
      base = 18 + Math.hypot(b[0] - a[0], b[1] - a[1]) / 5;
    } else if (k === 'builder') {
      const sites = Object.keys(LAYOUT).filter(id => !this.plots[id].owner || (this.plots[id].owner !== d.id && (!this.plots[id].house || this.plots[id].house.style === 'custom')));
      const id = pick(sites.length ? sites : Object.keys(LAYOUT)), L = LAYOUT[id], x = L.x + 6, z = L.z + 4;
      const label = `№${L.no} uchastka`;
      steps = [{ x, z, act: '🧱 Poydevor quyish', hold: 2500, r: 7, label, site: 0 }, { x, z, act: '🧱 Devor terish', hold: 2500, r: 7, label, site: 1 }, { x, z, act: '🔺 Tom yopish', hold: 2500, r: 7, label, site: 2 }];
      base = 42 + Math.hypot(x - c.x, z - c.z) / 10;
    } else if (k === 'mechanic') {
      const P = PLACES.service;
      steps = [{ x: P.x, z: P.z, act: '🔍 Diagnostika', hold: 2000, r: 9, label: 'Avto servis' }, { x: P.x, z: P.z, act: '🔧 Ta’mirlash', hold: 3000, r: 9, label: 'Avto servis' }, { x: P.x, z: P.z, act: '🛢️ Moy almashtirish', hold: 2000, r: 9, label: 'Avto servis' }];
      base = 38;
    } else if (k === 'designer') {
      const P = PLACES.studio, room = pick(ROOMS.slice(0, 4)), n = lv >= 5 ? 4 : 3, F = CATALOG.furniture;
      const good = Object.keys(F).filter(f => F[f].room === room.k).sort(() => Math.random() - 0.5).slice(0, n);
      const bad = Object.keys(F).filter(f => F[f].room && F[f].room !== room.k).sort(() => Math.random() - 0.5).slice(0, 8 - n + (lv >= 5 ? 2 : 0));
      const moods = [['calm', 'tinch va sokin'], ['warm', 'iliq va qulay'], ['fresh', 'yangi va tabiiy'], ['lux', 'hashamatli']], mood = pick(moods);
      steps = [{ x: P.x, z: P.z, act: '🎨 Buyurtmani bajarish', hold: 600, r: 9, label: 'Dizayn studiyasi', quiz: 1 }];
      c.job = { k, steps, i: 0, t: Date.now(), reward: Math.round(45 * mult), order: { room: room.k, n, mood: mood[0], moodName: mood[1], items: [...good, ...bad].sort(() => Math.random() - 0.5) }, good, mood: mood[0] };
      return this.send(c, this.me(c));
    } else return;
    c.job = { k, steps, i: 0, t: Date.now(), reward: Math.round(base * mult) };
    this.send(c, this.me(c));
  }
  // ---- tadbirlar
  evNow() { const t = Date.now() / 1000, slot = Math.floor(t / EV_SLOT); return { slot, e: nySeason() && slot % 3 === 0 ? NY : EVENTS[slot % EVENTS.length], active: t - slot * EV_SLOT < EV_LEN }; }
  evStart(E) {
    if (!E.e.hunt) return;
    let sd = (E.slot * 7919 + 13) % 2147483647; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
    this.chests = []; let guard = 0;
    while (this.chests.length < 8 && guard++ < 500) {
      const x = Math.round((rnd() - 0.5) * 540), z = Math.round((rnd() - 0.5) * 540);
      if (Math.pow(x ** 4 + z ** 4, 0.25) > 285 || Math.hypot(x, z) < 25) continue;
      const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
      if (i >= -5 && i < 5 && j >= -5 && j < 5 && !HUB.has(`${i},${j}`) && Math.abs(x - (i + 0.5) * CELL) < 14 && Math.abs(z - (j + 0.5) * CELL) < 14) continue;
      this.chests.push([this.chests.length, x, z]);
    }
    this.bcast({ t: 'tr', l: this.chests });
  }
  async evSettle(r) {
    const e = r.e;
    if (e.hunt) { this.chests = []; this.bcast({ t: 'tr', l: [] }); }
    if (e.vote) { const best = Object.entries(r.votes).sort((a, b) => b[1] - a[1])[0]; const p = best && this.plots[best[0]]; if (p?.owner) await this.prize(p.owner, 400, 150, `🏡 Uylar tanlovi g‘olibi: “${p.house?.name || ''}” — ${p.oname || ''} (${best[1]} ovoz)`, '🏡 Uylar tanlovida g‘olib bo‘ldingiz!'); }
    if (e.build) {
      const arr = Object.entries(r.bc).sort((a, b) => b[1] - a[1]);
      for (const [pid, n] of arr.slice(1)) if (n >= 10) await this.prize(pid, 60, 40, null, '🧱 Qurilish musobaqasida qatnashdingiz');
      if (arr[0] && arr[0][1] >= 5) { const w = await this.getPlayer(arr[0][0]); await this.prize(arr[0][0], 400, 150, `🧱 Qurilish musobaqasi g‘olibi: ${w?.name || ''} (${arr[0][1]} qism)`, '🧱 Qurilish musobaqasida g‘olib bo‘ldingiz!'); }
    }
  }
  async eventTick() {
    for (const c of this.online.values()) {
      const d = c.doc, h0 = Math.round(d.hun ?? 100), e0 = Math.round(d.en ?? 100);
      d.hun = Math.max(0, (d.hun ?? 100) - VIT.hunMin); d.en = Math.max(0, (d.en ?? 100) - VIT.enMin);
      const h = Math.round(d.hun), e = Math.round(d.en);
      if (h !== h0 || e !== e0) this.send(c, { t: 'vit', h, e });
      if ((h0 > 30 && h <= 30) || (h0 > 10 && h <= 10)) this.toast(c, '🍽️ Qorningiz ochdi — kafe yoki uyingiz oshxonasida ovqatlaning.', false);
      if ((e0 > 30 && e <= 30) || (e0 > 10 && e <= 10)) this.toast(c, '⚡ Energiya kamaydi — kofe iching yoki uyda dam oling.', false);
      if (c.npc && Date.now() - c.npc.t > 6 * 60000) c.npc = null;
    }
    const E = this.evNow();
    if (this.evRun && (this.evRun.slot !== E.slot || !E.active)) { const r = this.evRun; this.evRun = null; await this.evSettle(r); }
    if (!E.active) return;
    if (!this.evRun) { this.evRun = { slot: E.slot, e: E.e, votes: {}, by: {}, bc: {} }; this.evStart(E); }
    if (this.evAnn !== E.slot) { this.evAnn = E.slot; this.bcast({ t: 'chat', name: '🎉 Tadbir', ch: 'all', text: `${E.e.name} boshlandi — ${E.e.where}. ${E.e.about || `Qatnashganlarga har daqiqada +${EV_PAY} tanga!`}`, at: Math.floor(Date.now() / 1000) }); this.bcast({ t: 'ev' }); }
    const e = E.e;
    for (const c of this.online.values()) {
      if (c.house) continue;
      let ok = false;
      if (e.friends) ok = c.doc.friends.some(f => { const o = this.online.get(f); return o && !o.house && Math.hypot(o.x - c.x, o.z - c.z) < 15; });
      else if (e.r) ok = Math.hypot(c.x - e.x, c.z - e.z) <= e.r && (!e.veh || c.v || c.ride);
      if (!ok) continue;
      if (c.evPaid?.slot !== E.slot) c.evPaid = { slot: E.slot, n: 0 };
      if (c.evPaid.n >= 15) continue;
      c.evPaid.n++; const b = c.doc.coins; this.earn(c.doc, EV_PAY, 'work', c); this.led(c.doc, c.doc.coins - b, 'event'); this.gainXp(c, c.doc, 3); this.qInc(c, c.doc, 'event');
      if (c.owner) c.doc.coins = OWNER_COINS; this.savePlayer(c.doc); this.send(c, this.me(c));
      if (c.evPaid.n === 1) this.toast(c, `${e.name}: siz qatnashyapsiz! Har daqiqada +${EV_PAY} tanga va +3 XP.`);
    }
  }
  // ---- birga haydash
  rideOff(p, silent) {
    if (!p.ride) return; const drv = this.online.get(p.ride); p.ride = null; p.seat = 0;
    if (drv) { p.x = drv.x + 2.5; p.z = drv.z + 2.5; }
    p.t = Date.now(); this.send(p, { t: 'pos', x: p.x, z: p.z }); this.send(p, { t: 'ride', s: 'off' }); this.send(p, this.me(p));
    this.bcast({ t: 'pupd', ...this.pinfo(p) }); if (!silent) this.toast(p, 'Mashinadan tushdingiz.');
  }
  dropPassengers(c) { for (const p of this.online.values()) if (p.ride === c.pid) this.rideOff(p); }
  startTick() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.online.size) { clearInterval(this.timer); this.timer = null; return; }
      const houses = new Map();
      for (const c of this.online.values()) {
        if (c.ride) { const drv = this.online.get(c.ride); if (!drv || drv.house || !drv.v) this.rideOff(c); else { c.x = drv.x; c.z = drv.z; c.ry = drv.ry; c.t = Date.now(); } }
        if (c.house) { if (!houses.has(c.house)) houses.set(c.house, []); houses.get(c.house).push(c); }
      }
      const snap = []; for (const c of this.online.values()) if (!c.house) { if (!Number.isFinite(c.x) || !Number.isFinite(c.z)) { c.x = SPAWN[0]; c.z = SPAWN[1]; } snap.push([c.pid, +c.x.toFixed(2), +c.z.toFixed(2), +(c.ry || 0).toFixed(2), c.v || '', c.a, c.ride || '', c.seat || 0]); }
      const s = JSON.stringify({ t: 's', p: snap, on: this.online.size });
      for (const c of this.online.values()) this.sendRaw(c, s);
      for (const list of houses.values()) { const hs = JSON.stringify({ t: 'hs', p: list.map(o => [o.pid, +(o.rx || 0).toFixed(2), +(o.rz || 5).toFixed(2), +(o.rry || 0).toFixed(2), o.rroom || 0, o.ra || 0]) }); for (const o of list) this.sendRaw(o, hs); }
      if (Date.now() - this.evT > 60000) { this.evT = Date.now(); this.eventTick().catch(e => console.log('ev', e?.message)); this.checkWeek().catch(e => console.log('wk', e?.message)); }
      try { this.rsTick(); } catch (e) { console.log('rs', e?.message); }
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
        this.dropPassengers(c); this.rsLeave(c, true);
        this.bcast({ t: 'pleave', id: c.pid });
        this.notifyFriends(c);
      }
    };
    ws.addEventListener('close', bye); ws.addEventListener('error', bye);
  }
  async hello(ws, m) {
    let pid, name = '';
    const tok = String(m.guest || '');
    const gpid = /^[0-9a-f]{32}$/.test(tok) ? 'g' + (await sha256(tok)).slice(0, 14) : null;
    const tg = (await verifyTicket(m.ticket)) || (await verifyTelegram(m.init_data, this.env.TELEGRAM_BOT_TOKEN));
    if (tg) { pid = 't' + tg.id; name = tg.name; }
    else {
      if (!gpid) { ws.send(JSON.stringify({ t: 'fatal', text: 'Kirish xatosi. Sahifani yangilang.' })); ws.close(); return null; }
      pid = gpid;
    }
    if (tg && gpid) await this.migrateGuest(gpid, pid);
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
    for (const f of [...doc.friends, ...Object.keys(doc.owe || {}), ...Object.keys(doc.lent || {})]) if (!this.players.has(f)) await this.getPlayer(f);
    this.send(c, { t: 'welcome', guest: !tg, catalog: CATALOG, shops: SHOPS, spawn: [c.x, c.z], plots: Object.keys(LAYOUT).map(id => this.plotPub(id)), nodes: this.nodes, now: Date.now() / 1000,
      players: [...this.online.values()].filter(o => o !== c).map(o => this.pinfo(o)), chat: this.chatlog.slice(-20), tr: this.chests || [] });
    this.send(c, this.me(c));
    this.bcast({ t: 'pjoin', ...this.pinfo(c) }, c);
    this.notifyFriends(c);
    this.startTick();
    return c;
  }
  // Mehmon sifatida o'ynalgan mulkni Telegram hisobiga bir marta ko'chirish
  async migrateGuest(gpid, tpid) {
    if (this.online.has(gpid) || this.players.has(tpid) || (await this.storage.get('player:' + tpid))) return;
    const g = await this.getPlayer(gpid);
    if (!g || g.movedTo) return;
    const t = { ...g, id: tpid, code: await codeOf(tpid) };
    for (const id of this.ownedBy(gpid)) { this.plots[id].owner = tpid; this.plotChanged(id); }
    for (const f of g.friends) { const fd = await this.getPlayer(f); if (fd) { fd.friends = fd.friends.map(x => (x === gpid ? tpid : x)); this.savePlayer(fd); } }
    if (this.owners.has(gpid)) { this.owners.add(tpid); this.storage.put('owners', [...this.owners].slice(-10)); }
    this.savePlayer(t); this.storage.put('code:' + t.code, tpid);
    this.savePlayer({ id: gpid, movedTo: tpid, name: g.name, av: g.av, coins: 0, inv: {}, veh: [], friends: [], code: g.code, daily: '' });
  }
  enterHouse(c, id) {
    const p = this.plots[id]; c.house = id; c.rx = 0; c.rz = 5.2; c.rroom = 0; c.rry = Math.PI;
    if (c.v) { c.v = null; this.dropPassengers(c); this.bcast({ t: 'pupd', ...this.pinfo(c) }); }
    return this.send(c, { t: 'interior', plot: id, items: p.items || [], owner: p.owner, oname: p.oname || '', house: p.house, mine: p.owner === c.doc.id, access: p.access || 'all', pets: p.pets || [], rooms: roomMax(p) });
  }
  houseItems(id) { const p = this.plots[id], s = JSON.stringify({ t: 'items', plot: id, items: p.items || [] }); for (const o of this.online.values()) if (o.house === id) this.sendRaw(o, s); }
  notifyFriends(c) { for (const f of c.doc.friends) { const o = this.online.get(f); if (o) this.send(o, this.me(o)); } }

  // ------------------------------------------------------------ xabarlar
  async on(c, m) {
    const d = c.doc, cat = CATALOG, t = m.t;
    if (c.owner) d.coins = OWNER_COINS;
    const before = d.coins; this.ledX.set(d.id, 0);
    try { await this.handleMsg(c, m, d, cat, t); } finally {
      if (c.owner) { if (d.coins !== OWNER_COINS) { d.coins = OWNER_COINS; this.savePlayer(d); } }
      else { const diff = d.coins - before - (this.ledX.get(d.id) || 0); if (diff) { this.led(d, diff, c.ledTag || t); this.savePlayer(d); } }
      c.ledTag = null; this.ledX.delete(d.id);
    }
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
        if (c.ride) return;
        const x = Number(m.x), z = Number(m.z); if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        const now = Date.now(), dt = Math.min(2, (now - c.t) / 1000);
        if (c.grid && Math.hypot(x - c.grid[0], z - c.grid[1]) > 4) { c.t = now; return this.send(c, { t: 'pos', x: c.grid[0], z: c.grid[1] }); }
        let v = m.v || null; const sled = v === 'sled' && SNOW; if (v && !sled && (!d.veh.includes(v) || !cat.vehicles[v])) v = null;
        if (c.npc) v = null;
        const sp = c.npc ? 26 : sled ? SLED.speed : v ? vSpeed(d, v) : cat.walk_speed;
        if (Math.hypot(x - c.x, z - c.z) > sp * dt * 1.6 + 2.5 || Math.abs(x) > LIMIT || Math.abs(z) > LIMIT) { c.t = now; return this.send(c, { t: 'pos', x: c.x, z: c.z }); }
        { const gb = this.guardBlock(c, d, x, z); if (gb) { c.x = gb[0]; c.z = gb[1]; c.t = now; if (!c.gT || now - c.gT > 4000) { c.gT = now; this.toast(c, '🛡️ Qorovul: “To‘xtang! Bu xususiy hudud — faqat egasi va do‘stlari kiradi.”', false); } return this.send(c, { t: 'pos', x: gb[0], z: gb[1], guard: 1 }); } }
        if (v && !sled) { c.vd = (c.vd || 0) + Math.hypot(x - c.x, z - c.z); if (c.vd >= GARAGE.wearM) { c.vd -= GARAGE.wearM; d.vhp = d.vhp || {}; const hp = Math.max(0, (d.vhp[v] ?? 100) - 1); d.vhp[v] = hp; this.savePlayer(d); if (hp % 5 === 0) this.send(c, this.me(c)); if (hp === 30) this.toast(c, '🔧 Mashina eskirdi va sekinlashdi. Garajda yoki Avto servisda ta’mirlang.', false); } }
        c.x = x; c.z = z; c.t = now; c.ry = ((Number(m.ry) || 0) % (Math.PI * 2)); c.a = m.a ? 1 : 0;
        if (!c.expT || now - c.expT > 1500) { c.expT = now; this.explore(c, d); }
        if (v !== c.v) { c.v = v; if (!v) this.dropPassengers(c); this.bcast({ t: 'pupd', ...this.pinfo(c) }); }
        if (z < -180 || c.race) this.raceStep(c, d);
        return;
      }
      case 'tp': {
        const to = String(m.to || ''); let x = null, z = null;
        if (to === 'hub') [x, z] = SPAWN;
        else if (to === 'sled' && SNOW) [x, z] = SLED.top;
        else if (to.startsWith('d:') && DISTRICTS[to.slice(2)]) [x, z] = DISTRICTS[to.slice(2)].tp;
        else if (to.startsWith('shop:') && SHOPS[to.slice(5)]) { const s = SHOPS[to.slice(5)]; x = s.x * 0.55; z = s.z * 0.55; }
        else if (to.startsWith('plot:') && LAYOUT[to.slice(5)]) { const L = LAYOUT[to.slice(5)]; x = L.x; z = L.z + PLOT / 2 + 3; }
        else if (to.startsWith('friend:') && d.friends.includes(to.slice(7))) { const f = this.online.get(to.slice(7)); if (f && !f.house) { x = f.x + 2; z = f.z + 2; } else return this.toast(c, 'Do‘stingiz hozir ko‘chada emas.', false); }
        else if (to.startsWith('place:') && PLACES[to.slice(6)]) { const P = PLACES[to.slice(6)]; x = P.x; z = P.z + 8; }
        else if (to === 'ev') { const E = this.evNow().e; x = E.x + 4; z = E.z + 4; }
        else if (to === 'bank') { x = PLACES.bank.x - 4; z = PLACES.bank.z; }
        else if (to.startsWith('tr:')) { const ch = (this.chests || []).find(q => q[0] === int(to.slice(3))); if (!ch) return; x = ch[1] + 10; z = ch[2] + 10; }
        else if (to.startsWith('gh:') && GREENHOUSES[int(to.slice(3))]) { const G2 = GREENHOUSES[int(to.slice(3))]; x = G2[0]; z = G2[1] + 7; }
        else if (to.startsWith('node:')) { const n = this.nodes[(int(to.slice(5)) || 0) % this.nodes.length]; x = n.x + 3; z = n.z + 3; }
        if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        if (c.rsid && this.rs.get(c.rsid)?.st !== 'lobby') this.rsLeave(c);
        if (c.ride) this.rideOff(c, true);
        c.x = x; c.z = z; c.t = Date.now(); c.house = null;
        return this.send(c, { t: 'pos', x, z, tp: 1 });
      }
      case 'avatar': {
        const av = m.av || {};
        d.av = { body: av.body === 'f' ? 'f' : 'm', suit: color(av.suit, '#f2efe9'), visor: color(av.visor, '#e8a060'), helmet: av.helmet === 'tall' ? 'tall' : 'round' };
        for (const sl of ['outfit', 'shoes', 'head', 'back']) { const w = av[sl]; if (w && cat.wear[w]?.slot === sl && (d.wear || []).includes(w)) d.av[sl] = w; }
        const nm = clean(m.name, 20);
        if (nm) { d.name = nm; for (const id of this.ownedBy(d.id)) { this.plots[id].oname = nm; this.plotChanged(id); } }
        this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
        return;
      }
      case 'chat': {
        const raw0 = String(m.text || '').trim();
        const ega = raw0.match(/^\/ega\s+(\S+)$/i);
        if (ega) return this.handleMsg(c, { t: 'claim', key: ega[1] }, d, cat, 'claim');
        const now = Date.now();
        const mc = raw0.match(/^\/(mute|unmute)\s+(.+?)(?:\s+(\d+))?$/i);
        if (mc && c.owner) {
          const nm = mc[2].trim().toLowerCase(), o = [...this.online.values()].find(x => x.doc.name.toLowerCase() === nm);
          if (!o) return this.toast(c, 'Bunday o‘yinchi onlayn emas.', false);
          o.doc.muteUntil = mc[1].toLowerCase() === 'mute' ? now + Math.min(1440, int(mc[3]) || 30) * 60000 : 0; this.savePlayer(o.doc); this.send(o, this.me(o));
          return this.toast(c, mc[1].toLowerCase() === 'mute' ? `${o.doc.name} chatdan chetlatildi.` : `${o.doc.name} yana yoza oladi.`);
        }
        const raw = clean(m.text, 140);
        if (!raw) return;
        if ((d.muteUntil || 0) > now) return this.toast(c, `Qoidabuzarlik uchun yana ${Math.ceil((d.muteUntil - now) / 60000)} daqiqa yoza olmaysiz.`, false);
        if (now - c.chatT < 1000) return;
        c.msgTimes = (c.msgTimes || []).filter(t0 => now - t0 < 10000);
        if (c.msgTimes.length >= 5) { d.muteUntil = now + 60000; this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, 'Juda tez yozyapsiz — 1 daqiqa kuting.', false); }
        if (raw === c.lastMsg && now - c.lastMsgT < 30000) return this.toast(c, 'Bir xil xabarni qayta yubormang.', false);
        const strike = () => { d.strikes = (d.strikes || 0) + 1; if (d.strikes % 3 === 0) { d.muteUntil = now + 5 * 60000 * (d.strikes / 3); this.toast(c, `Qoidabuzarlik: ${5 * d.strikes / 3} daqiqa yoza olmaysiz.`, false); } else this.toast(c, 'Ogohlantirish: haqorat va taqiqlangan gaplar mumkin emas.', false); this.savePlayer(d); this.send(c, this.me(c)); };
        const M = moderate(raw);
        if (M.block) { strike(); return this.toast(c, M.block, false); }
        if (M.bad) strike();
        c.chatT = now; c.msgTimes.push(now); c.lastMsg = raw; c.lastMsgT = now; this.qInc(c, d, 'chat');
        const ch = ['all', 'near', 'friends', 'house'].includes(m.ch) ? m.ch : 'all';
        const item = { t: 'chat', id: c.pid, name: (c.owner ? '👑 ' : '') + d.name, text: M.text, ch, at: Math.floor(now / 1000) };
        if (ch === 'all') { this.chatlog = [...this.chatlog, item].slice(-40); this.storage.put('chatlog', this.chatlog); return this.bcast(item); }
        let to = [];
        if (ch === 'near') to = [...this.online.values()].filter(o => (c.house ? o.house === c.house : (!o.house && Math.hypot(o.x - c.x, o.z - c.z) < 40)));
        else if (ch === 'friends') to = [c, ...d.friends.map(f => this.online.get(f)).filter(Boolean)];
        else {
          if (!c.house) return this.toast(c, 'Uy chati uy ichida ishlaydi.', false);
          const ow = this.plots[c.house]?.owner; to = [...this.online.values()].filter(o => o.house === c.house || o.pid === ow);
        }
        const str = JSON.stringify(item); for (const o of new Set(to)) this.sendRaw(o, str);
        return;
      }
      case 'report': {
        const o = this.online.get(String(m.id)); if (!o || o === c) return;
        const now = Date.now(), r = this.reports.get(o.pid) || new Map();
        for (const [k, t0] of r) if (now - t0 > 3600e3) r.delete(k);
        r.set(c.pid, now); this.reports.set(o.pid, r);
        const log = ((await this.storage.get('reports')) || []).slice(-49); log.push({ from: d.name, to: o.doc.name, at: Math.floor(now / 1000) }); this.storage.put('reports', log);
        if (r.size >= 3) { o.doc.muteUntil = now + 10 * 60000; this.savePlayer(o.doc); this.send(o, this.me(o)); this.toast(o, 'Bir nechta o‘yinchi shikoyat qildi: 10 daqiqa yoza olmaysiz.', false); this.reports.delete(o.pid); }
        return this.toast(c, 'Shikoyat qabul qilindi. Rahmat!');
      }
      case 'buy_plot': {
        const id = String(m.plot); if (!LAYOUT[id]) return;
        { const D = DISTRICTS[LAYOUT[id].d]; if (!this.lvOk(c, D.lv)) return this.toast(c, `${D.name} — maxsus hudud, ${D.lv}-darajadan ochiladi.`, false); }
        if (this.plots[id].owner) {
          // egasi sotuvga qo'ygan yer
          const p = this.plots[id], seller = p.owner, ask = p.sale || 0;
          if (!ask) return this.toast(c, 'Bu yer allaqachon sotilgan.', false);
          if (seller === d.id) return this.toast(c, 'Bu yer o‘zingizniki.', false);
          if (p.mt) return this.toast(c, 'Bu yer boshqa yer bilan birlashtirilgan.', false);
          if (this.ownedBy(d.id).length + this.plotGrp(id).length > 3) return this.toast(c, 'Bir kishi ko‘pi bilan 3 ta yerga ega bo‘la oladi.', false);
          if (int(m.price) !== ask) return this.toast(c, 'Narx o‘zgardi. Qayta ko‘ring.', false);
          if (d.coins < ask) return this.toast(c, 'Tanga yetmaydi.', false);
          const sd = await this.getPlayer(seller);
          // kutish paytida boshqa xaridor ulgurgan bo'lishi mumkin — qayta tekshiramiz
          if (!sd || p.owner !== seller || p.sale !== ask) return this.toast(c, 'Bu yer endi sotuvda emas.', false);
          if (d.coins < ask || this.ownedBy(d.id).length + this.plotGrp(id).length > 3) return;
          d.coins -= ask; { const fee = Math.ceil(ask * ECON.fee), sb = sd.coins; this.earn(sd, ask - fee, 'sale'); this.led(sd, sd.coins - sb, 'sale'); }
          this.hist([Math.floor(Date.now() / 1000), d.id, d.name, sd.id, sd.name, (p.house ? 'Uy “' + p.house.name + '” va ' : '') + `№${LAYOUT[id].no} yer` + (p.mg?.length ? ' (birlashtirilgan katta yer)' : ''), ask]);
          this.xferPlots(id, sd, d);
          this.savePlayer(d); this.savePlayer(sd); this.send(c, this.me(c));
          const so = this.online.get(seller); if (so) { if (so.owner) sd.coins = OWNER_COINS; this.send(so, this.me(so)); this.toast(so, `Yeringiz №${LAYOUT[id].no} sotildi: +${ask} tanga (${d.name})`); }
          this.event(`🏷️ ${d.name} №${LAYOUT[id].no} yerni ${sd.name} dan sotib oldi`);
          return this.toast(c, 'Tabriklaymiz! Endi bu yer sizniki.');
        }
        if (this.ownedBy(d.id).length >= 3) return this.toast(c, 'Bir kishi ko‘pi bilan 3 ta yerga ega bo‘la oladi.', false);
        const price = LAYOUT[id].price; if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price;
        this.plots[id] = { owner: d.id, oname: d.name, house: null, yard: [], items: [], since: Math.floor(Date.now() / 1000) };
        this.savePlayer(d); this.plotChanged(id); this.send(c, this.me(c));
        this.event(`🏷️ ${d.name} ${DISTRICTS[LAYOUT[id].d].name}da №${LAYOUT[id].no} yerni oldi`);
        return this.toast(c, 'Tabriklaymiz! Endi bu yer sizniki.');
      }
      case 'plot_sell': {
        const id = String(m.plot), p = this.plots[id], price = int(m.price);
        if (!p || p.owner !== d.id) return;
        if (p.house?.style === 'palace') return this.toast(c, 'Mars saroyini sotib bo‘lmaydi.', false);
        if (p.mt) return this.toast(c, `Bu yer №${LAYOUT[p.mt].no} bilan birlashtirilgan — o‘sha asosiy yerni soting (ikkalasi birga sotiladi).`, false);
        { const fl = this.plotFloor(id); if (!(price >= fl && price <= 10000000)) return this.toast(c, `Narx ${fl} dan 10 000 000 gacha bo‘lsin (firibgarlikdan himoya).`, false); }
        p.sale = price; this.plotChanged(id);
        this.event(`💰 №${LAYOUT[id].no} yer sotuvga qo‘yildi: ${price} tanga`);
        return this.toast(c, `Yer sotuvga qo‘yildi: ${price} tanga. Xaritada hamma ko‘radi.`);
      }
      case 'plot_unsell': {
        const id = String(m.plot), p = this.plots[id]; if (!p || p.owner !== d.id || !p.sale) return;
        delete p.sale; this.plotChanged(id); return this.toast(c, 'Yer sotuvdan olindi.');
      }
      case 'board': return this.send(c, { t: 'board', events: this.events.slice(-15).reverse(), top: this.raceTop, sale: Object.keys(LAYOUT).filter(id => !this.plots[id].owner || this.plots[id].sale).length, online: this.online.size });
      case 'race_top': {
        await this.checkWeek();
        return this.send(c, { t: 'race_top', top: this.raceTop, best: d.raceBest || 0, laps: d.lapDay === today() ? (d.laps || 0) : 0, week: this.week.top.slice(0, 10), wkEnd: wkEnd(this.week.wk),
          champ: Object.entries(this.champ.pts).map(([id, [name, p]]) => ({ id, name, p })).sort((a, b) => b.p - a.p).slice(0, 10), champOn: champOn(), wins: this.wins.slice(0, 10),
          lobbies: [...this.rs.values()].filter(S => S.st === 'lobby' && (S.mode === 'normal' || d.friends.includes(S.host) || S.host === d.id)).map(S => this.rsPub(S)) });
      }
      case 'race_join': {
        if (c.house) return;
        if (!c.v || c.v === 'sled') return this.toast(c, 'Poygada transportda qatnashasiz. Avval pastdagi 🚗 tugmasi bilan transportga o‘tiring.', false);
        const mode = m.mode === 'friends' ? 'friends' : 'normal'; let S = null;
        if (m.id) {
          S = this.rs.get(String(m.id));
          if (!S || S.st !== 'lobby') return this.toast(c, 'Bu poyga boshlanib ketgan yoki tugagan.', false);
          if (S.mode === 'friends' && S.host !== d.id && !d.friends.includes(S.host)) return this.toast(c, 'Bu do‘stlar poygasi.', false);
        } else if (mode === 'normal') S = [...this.rs.values()].find(x => x.mode === 'normal' && x.st === 'lobby' && x.ps.length < RACE2.max) || null;
        if (S && S.ps.includes(c.pid)) return this.rsSend(S);
        if (S && S.ps.length >= RACE2.max) return this.toast(c, 'Poyga to‘la.', false);
        if (c.rsid) this.rsLeave(c, true);
        if (!S) {
          S = { id: randHex(4), mode, host: c.pid, hname: d.name, st: 'lobby', ps: [], laps: {}, fin: [], t: Date.now(), goAt: 0 }; this.rs.set(S.id, S);
          if (mode === 'friends') for (const f of d.friends) { const o = this.online.get(f); if (o) this.send(o, { t: 'race_inv', id: S.id, from: d.name }); }
        }
        S.ps.push(c.pid); c.rsid = S.id;
        if (S.mode === 'normal' && S.ps.length >= 2 && !S.goAt) S.goAt = Date.now() + RACE2.lobbyMs;
        this.rsSend(S);
        return this.toast(c, S.mode === 'friends' ? (S.host === c.pid ? 'Do‘stlar poygasi ochildi — onlayn do‘stlaringizga taklif ketdi. Hamma kelgach “Boshlash”ni bosing.' : 'Do‘stlar poygasiga qo‘shildingiz!') : 'Poygaga yozildingiz! 2 kishi yig‘ilgach 15 soniyada start.');
      }
      case 'race_leave': return this.rsLeave(c);
      case 'race_go': {
        const S = c.rsid && this.rs.get(c.rsid); if (!S || S.host !== c.pid || S.st !== 'lobby') return;
        if (S.ps.length < 2) return this.toast(c, 'Kamida 2 kishi kerak.', false);
        S.goAt = Date.now(); return;
      }
      case 'piece_add': case 'piece_set': case 'piece_del': {
        const id = String(m.plot), p = this.plots[id];
        if (!p || p.owner !== d.id || p.house?.style !== 'custom') return;
        p.build = p.build || [];
        const num = (v, a, b) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.max(a, Math.min(b, n)) * 100) / 100 : null; };
        const piece = () => {
          const s = Array.isArray(m.s) ? m.s : [1, 1, 1];
          const o = [num(m.x, -12.5, 12.5), num(m.y, 0, 15), num(m.z, -12.5, 12.5), num(((Number(m.r) || 0) % (Math.PI * 2)), -7, 7), num(s[0], 0.25, 4), num(s[1], 0.25, 4), num(s[2], 0.25, 4)];
          return o.includes(null) ? null : o;
        };
        if (t === 'piece_add') {
          const k = String(m.k); if (!PIECES[k]) return;
          if (p.build.length >= MAX_PIECES) return this.toast(c, `Ko‘pi bilan ${MAX_PIECES} ta qism.`, false);
          const o = piece(); if (!o) return;
          if (d.coins < PIECES[k].price) return this.toast(c, 'Tanga yetmaydi.', false);
          d.coins -= PIECES[k].price; p.build.push([k, ...o]); this.gainXp(c, d, 2); if (this.evRun?.e.build && this.evNow().active) this.evRun.bc[d.id] = (this.evRun.bc[d.id] || 0) + 1; this.savePlayer(d);
        } else {
          const i = int(m.i); if (!(i >= 0 && i < p.build.length) || p.build[i][0] !== m.k) return;
          if (t === 'piece_set') { const o = piece(); if (!o) return; p.build[i] = [p.build[i][0], ...o]; }
          else { const k = p.build[i][0]; p.build.splice(i, 1); d.coins += Math.floor((PIECES[k]?.price || 0) / 2); this.savePlayer(d); }
        }
        this.plotChanged(id); return this.send(c, this.me(c));
      }
      case 'build': {
        const id = String(m.plot), p = this.plots[id], style = m.style;
        if (!p || p.owner !== d.id || !cat.houses[style]) return;
        if (cat.houses[style].owner_only && !c.owner) return this.toast(c, 'Bu uy faqat Mars egasi uchun.', false);
        if (!this.lvOk(c, cat.houses[style].lv)) return this.toast(c, `${cat.houses[style].name} ${cat.houses[style].lv}-darajadan ochiladi.`, false);
        if (!cat.houses[style].owner_only && !DISTRICTS[LAYOUT[id].d].allow.includes(style) && !c.owner) return this.toast(c, `${DISTRICTS[LAYOUT[id].d].name}da bu turdagi uy qurib bo‘lmaydi.`, false);
        let price = cat.houses[style].price;
        if (p.house) price = Math.max(0, price - Math.floor(cat.houses[p.house.style].price / 2));
        if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price;
        const prev = p.house || {};
        p.house = { style, color: color(m.color, prev.color || '#e8a060'), name: clean(m.name, 24) || prev.name || d.name + ' uyi', level: style === 'palace' ? 3 : (prev.level || 1) };
        this.gainXp(c, d, prev.style ? 30 : 100);
        this.savePlayer(d); this.plotChanged(id); if (!prev.style) this.syncPets(d); this.send(c, this.me(c));
        if (!prev.style) this.event(`🏠 ${d.name} “${p.house.name}” uyini qurdi`);
        return this.toast(c, style === 'custom' ? 'Erkin qurilish yoqildi! “🧱 Quruvchi” tugmasini bosing.' : 'Uy qurildi!');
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
        const price = Math.floor((p.house.style === 'custom' ? 600 : cat.houses[p.house.style].price) * cat.upgrade[lvl + 1]);
        if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price; p.house.level = lvl + 1; this.gainXp(c, d, 60);
        this.savePlayer(d); this.plotChanged(id); this.send(c, this.me(c));
        return this.toast(c, `🏗️ Uy ${lvl + 1} qavatli bo‘ldi! Ichkarida yangi xonalar ochildi.`);
      }
      case 'buy': {
        const kind = m.kind, item = m.item, n = Math.max(1, Math.min(20, int(m.n) || 1));
        if (kind === 'kit') {
          const price = GARAGE.kit * n; if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
          d.coins -= price; d.kits = (d.kits || 0) + n; this.savePlayer(d); this.send(c, this.me(c));
          return this.toast(c, `🧰 Ta’mir to‘plami ×${n} garajga qo‘shildi.`);
        }
        if (kind === 'wear') {
          const w = cat.wear[item]; if (!w) return; d.wear = d.wear || [];
          if (d.wear.includes(item) || this.lst.some(l => l.s === d.id && l.w === item)) return this.toast(c, 'Bu sizda bor.', false);
          if (!this.lvOk(c, w.lv)) return this.toast(c, `${w.name} ${w.lv}-darajadan ochiladi.`, false);
          if (d.coins < w.price) return this.toast(c, 'Tanga yetmaydi.', false);
          d.coins -= w.price; d.wear.push(item); d.av = { ...(d.av || {}), [w.slot]: item };
          this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
          return this.toast(c, w.name + ' sotib olindi va kiyildi!');
        }
        if (kind === 'pet') {
          const P = PETS[item]; if (!P) return; d.pets = d.pets || [];
          if (d.pets.includes(item)) return this.toast(c, 'Bu hayvon sizda bor.', false);
          if (d.coins < P.price) return this.toast(c, 'Tanga yetmaydi.', false);
          d.coins -= P.price; d.pets.push(item); d.pet = item; this.syncPets(d);
          this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
          return this.toast(c, `${P.icon} ${P.name} endi sizniki! U orqangizdan yuradi.`);
        }
        if (kind === 'drone') {
          if (d.drone) return this.toast(c, 'Dron sizda bor.', false);
          if (d.coins < DRONE.price) return this.toast(c, 'Tanga yetmaydi.', false);
          d.coins -= DRONE.price; d.drone = 1; this.savePlayer(d); this.send(c, this.me(c));
          return this.toast(c, '🛸 Dron sotib olindi! Pastdagi 🛸 tugmasi bilan uchiring.');
        }
        if (kind === 'seed') {
          const sd = SEEDS[item]; if (!sd) return; const price = sd.price * n;
          if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
          const f = this.farmDoc(d); d.coins -= price; f.seeds[item] = (f.seeds[item] || 0) + n;
          this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `${sd.name} urug‘i ×${n} olindi.`);
        }
        if (!['furniture', 'exterior'].includes(kind) || !cat[kind][item] || cat[kind][item].noshop) return;
        if (item === 'shop' && (d.inv.shop || 0) + n > 1) return this.toast(c, 'Har bir o‘yinchida bitta do‘kon bo‘ladi.', false);
        if (!this.lvOk(c, cat[kind][item].lv)) return this.toast(c, `${cat[kind][item].name} ${cat[kind][item].lv}-darajadan ochiladi.`, false);
        const price = cat[kind][item].price * n; if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price; d.inv[item] = (d.inv[item] || 0) + n;
        this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, cat[kind][item].name + ' sotib olindi.');
      }
      case 'buy_vehicle': {
        const item = m.item; if (!cat.vehicles[item]) return;
        if (d.veh.includes(item) || this.lst.some(l => l.s === d.id && l.w === item)) return this.toast(c, 'Bu sizda bor.', false);
        if (!this.lvOk(c, cat.vehicles[item].lv)) return this.toast(c, `${cat.vehicles[item].name} ${cat.vehicles[item].lv}-darajadan ochiladi.`, false);
        if (this.vehCount(d) >= this.gslots(d)) return this.toast(c, `Garajda joy yo‘q (${this.gslots(d)} ta). Garajni kengaytiring.`, false);
        const price = cat.vehicles[item].price; if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price; d.veh.push(item); d.vcol = { ...(d.vcol || {}), [item]: VCOLORS.includes(m.color) ? m.color : VCOLORS[0] }; d.vhp = { ...(d.vhp || {}), [item]: 100 };
        this.savePlayer(d); this.send(c, this.me(c));
        this.event(`🚗 ${d.name} yangi ${cat.vehicles[item].name} sotib oldi`);
        return this.toast(c, cat.vehicles[item].name + ' garajingizga qo‘shildi! Pastdagi 🚗 tugmasi bilan o‘tiring.');
      }
      case 'veh_color': {
        const item = m.item; if (!d.veh.includes(item) || !VCOLORS.includes(m.color)) return;
        if ((d.vcol || {})[item] === m.color) return;
        if (d.coins < cat.repaint) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= cat.repaint; d.vcol = { ...(d.vcol || {}), [item]: m.color };
        this.savePlayer(d); this.send(c, this.me(c)); if (c.v === item) this.bcast({ t: 'pupd', ...this.pinfo(c) });
        return this.toast(c, 'Mashina bo‘yaldi!');
      }
      case 'veh_tune': {
        const item = m.item, V = cat.vehicles[item]; if (!V || !d.veh.includes(item)) return;
        const P = PLACES.service; if (Math.hypot(c.x - P.x, c.z - P.z) > 22) return this.toast(c, 'Tuning Biznes tumanidagi Avto servisda qilinadi.', false);
        const lv = (d.vtune || {})[item] || 0; if (lv >= cat.tune.max) return this.toast(c, 'Eng yuqori daraja.', false);
        const disc = 1 - 0.03 * (jobLevel((d.jobs || {}).mechanic || 0) - 1);
        const price = Math.round(V.price * cat.tune.k * (lv + 1) * disc); if (d.coins < price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= price; d.vtune = { ...(d.vtune || {}), [item]: lv + 1 };
        this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `${V.name}: tuning ${lv + 1}-daraja! Tezroq va chaqqonroq.`);
      }
      case 'visit': {
        const id = String(m.plot), p = this.plots[id]; if (!p || !p.house) return;
        const L = LAYOUT[id]; if (Math.hypot(c.x - L.x, c.z - L.z) > PLOT) return this.toast(c, 'Uyga yaqinroq boring.', false);
        if (!this.canEnter(c, p, id)) return this.toast(c, { friends: 'Bu uyga faqat egasining do‘stlari kira oladi.', invite: 'Bu uyga faqat egasining taklifi bilan kiriladi.', none: 'Uy egasi hozir hech kimni qabul qilmayapti.' }[p.access] || 'Kirish yopiq.', false);
        if (p.owner !== d.id) this.qInc(c, d, 'visit');
        return this.enterHouse(c, id);
      }
      case 'house_access': {
        const id = String(m.plot), p = this.plots[id]; if (!p || p.owner !== d.id || !p.house) return;
        p.access = ['all', 'friends', 'invite', 'none'].includes(m.access) ? m.access : 'all'; this.plotChanged(id);
        for (const o of this.online.values()) if (o.house === id && o.pid !== d.id && !this.canEnter(o, p, id)) this.kickOut(o, id);
        return this.toast(c, { all: 'Uyingiz hamma uchun ochiq.', friends: 'Endi uyingizga faqat do‘stlaringiz kira oladi.', invite: 'Endi uyingizga faqat siz taklif qilganlar kira oladi.', none: 'Uyingiz yopildi — hech kim kira olmaydi.' }[p.access]);
      }
      case 'house_invite': {
        const id = String(m.plot), p = this.plots[id], o = this.online.get(String(m.to)); if (!p || p.owner !== d.id || !p.house) return;
        if (!o || o === c) return this.toast(c, 'O‘yinchi onlayn emas.', false);
        o.hinv = o.hinv || {}; o.hinv[id] = Date.now() + 10 * 60000;
        this.send(o, { t: 'hinv', from: d.name, fid: c.pid, plot: id, name: p.house.name });
        return this.toast(c, `${o.doc.name}ga taklif yuborildi.`);
      }
      case 'house_join': {
        const id = String(m.plot), p = this.plots[id]; if (!p || !p.house || !(c.hinv && c.hinv[id] > Date.now())) return this.toast(c, 'Taklif muddati tugagan.', false);
        if (c.ride) this.rideOff(c, true);
        const L = LAYOUT[id]; c.x = L.x; c.z = L.z + PLOT / 2 + 3; c.t = Date.now();
        const ow = this.online.get(p.owner); if (ow) this.toast(ow, `${d.name} uyingizga keldi!`);
        this.qInc(c, d, 'visit');
        return this.enterHouse(c, id);
      }
      case 'rmv': {
        if (!c.house) return; const x = Number(m.x), z = Number(m.z); if (!Number.isFinite(x) || !Number.isFinite(z)) return;
        c.rx = Math.max(-7, Math.min(7, x)); c.rz = Math.max(-7, Math.min(7, z)); c.rry = Number(m.ry) || 0; c.rroom = Math.max(0, Math.min(7, int(m.room) || 0)); c.ra = m.a ? 1 : 0;
        return;
      }
      case 'leave_house': {
        if (!c.house) return; const L = LAYOUT[c.house]; c.house = null;
        c.x = L.x; c.z = L.z + 9; c.t = Date.now();
        return this.send(c, { t: 'pos', x: c.x, z: c.z, tp: 1 });
      }
      case 'place': {
        const p = c.house && this.plots[c.house], item = m.item;
        if (!p || p.owner !== d.id || !cat.furniture[item]) return;
        const cx = int(m.cx), cz = int(m.cz), r = ((int(m.r) || 0) % 4 + 4) % 4, room = Math.max(0, Math.min(roomMax(p) - 1, int(m.room) || 0));
        p.items = p.items || [];
        if (!(cx >= 0 && cx < ROOM_CELLS && cz >= 0 && cz < ROOM_CELLS) || p.items.filter(i => (i[4] || 0) === room).length >= ROOM_MAX) return;
        if (p.items.some(i => i[1] === cx && i[2] === cz && (i[4] || 0) === room)) return this.toast(c, 'Bu joy band.', false);
        if (this.freeCount(d, item) <= 0) return this.toast(c, 'Avval Mars Marketdan sotib oling.', false);
        p.items.push([item, cx, cz, r, room]); this.savePlot(c.house); this.placeXp(c, d);
        this.houseItems(c.house); return this.send(c, this.me(c));
      }
      case 'unplace': case 'rotate': case 'fmove': {
        const p = c.house && this.plots[c.house]; if (!p || p.owner !== d.id) return;
        const cx = int(m.cx), cz = int(m.cz), room = Math.max(0, Math.min(roomMax(p) - 1, int(m.room) || 0)), i = (p.items || []).findIndex(it => it[1] === cx && it[2] === cz && (it[4] || 0) === room);
        if (i < 0) return;
        if (t === 'unplace') p.items.splice(i, 1);
        else if (t === 'rotate') p.items[i][3] = (p.items[i][3] + 1) % 4;
        else {
          const tx = int(m.tx), tz = int(m.tz); if (!(tx >= 0 && tx < ROOM_CELLS && tz >= 0 && tz < ROOM_CELLS)) return;
          if (p.items.some(it => it[1] === tx && it[2] === tz && (it[4] || 0) === room)) return this.toast(c, 'Bu joy band.', false);
          p.items[i][1] = tx; p.items[i][2] = tz;
        }
        this.savePlot(c.house); this.houseItems(c.house); return this.send(c, this.me(c));
      }
      case 'yard_add': case 'yard_set': case 'yard_del': {
        const id = String(m.plot), p = this.plots[id]; if (!p || p.owner !== d.id) return;
        p.yard = p.yard || [];
        const num = (v, a, b) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.max(a, Math.min(b, n)) * 4) / 4 : null; };
        const YB = this.yardB(id), x = num(m.x, YB[0], YB[1]), z = num(m.z, YB[2], YB[3]), r = ((int(m.r) || 0) % 8 + 8) % 8;
        if (t === 'yard_add') {
          const k = String(m.k); if (!cat.exterior[k] || x === null || z === null) return;
          if (p.yard.length >= this.yardCap(p)) return this.toast(c, `Hovliga ko‘pi bilan ${this.yardCap(p)} ta buyum. Hovlini kengaytirish mumkin.`, false);
          if (this.freeCount(d, k) <= 0) return this.toast(c, 'Avval Mars Marketdan sotib oling.', false);
          if (k === 'shop' && (p.yard.some(e => e[0] === 'shop') || p.mt)) return this.toast(c, 'Bu yerda do‘kon bor.', false);
          p.yard.push([k, x, z, r]); this.placeXp(c, d);
          if (k === 'shop' && !p.shop) {
            const from = this.ownedBy(d.id).find(o => o !== id && this.plots[o].shop);
            if (from) { p.shop = this.plots[from].shop; delete this.plots[from].shop; this.plotChanged(from); }
            else p.shop = { n: (d.name || 'Marslik').slice(0, 16) + ' do‘koni', it: {}, rb: 0 };
            this.toast(c, '🏪 Do‘kon ochildi! Kioskka yaqinlashib hosil qo‘ying va narx belgilang.');
          }
        } else {
          const i = int(m.i); if (!(i >= 0 && i < p.yard.length) || p.yard[i][0] !== m.k) return;
          if (t === 'yard_del') p.yard.splice(i, 1);
          else { if (x === null || z === null) return; p.yard[i] = [p.yard[i][0], x, z, r]; }
        }
        this.plotChanged(id); return this.send(c, this.me(c));
      }
      case 'daily': {
        if (d.daily === today()) return this.toast(c, 'Bugungi bonus olingan. Ertaga qayting!', false);
        const lv = this.ownedBy(d.id).reduce((s, id) => s + (this.plots[id].house?.level || 0), 0);
        const bonus = cat.daily + 50 * Math.min(lv, 9);
        const net = this.earn(d, bonus, 'bonus', c); d.daily = today(); this.gainXp(c, d, 15); this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, `Kunlik bonus: ${this.coinTxt(net)} · +15 XP`);
      }
      case 'mine': {
        const id = int(m.node); if (!(id >= 0 && id < this.nodes.length)) return;
        const n = this.nodes[id], now = Date.now() / 1000;
        if (n.ready > now || now - c.mineT < 1.2 || Math.hypot(c.x - n.x, c.z - n.z) > 6) return;
        c.mineT = now; n.ready = now + 45; const net = this.earn(d, cat.mine_reward, 'work', c); this.gainXp(c, d, 3); this.qInc(c, d, 'mine');
        this.savePlayer(d); this.bcast({ t: 'node', id, ready: n.ready }); this.send(c, this.me(c));
        return this.toast(c, `Kristall topildi: ${this.coinTxt(net)}`);
      }
      case 'job_take': {
        const k = String(m.k || 'courier'); if (!JOBS[k]) return;
        if (c.job) return this.toast(c, 'Avval joriy ishni tugating yoki bekor qiling.', false);
        if (k === 'farmer') return this.toast(c, 'Fermer ishi issiqxonada: urug‘ eking, sug‘oring va hosilni bozorda soting.');
        this.newJob(c, d, k);
        if (c.job) this.toast(c, `${JOBS[k].icon} ${JOBS[k].name}: sariq nur sizni manzilga olib boradi.`);
        return;
      }
      case 'job_step': {
        const j = c.job; if (!j) return; const st = j.steps[j.i], now = Date.now();
        if (Math.hypot(c.x - st.x, c.z - st.z) > st.r + 2) return this.toast(c, 'Manzilga yetib boring.', false);
        if (st.veh && (!c.v || c.v === 'sled')) return this.toast(c, 'Transportda bo‘lishingiz kerak.', false);
        if (now - j.t < st.hold - 300) return;
        if (st.quiz) {
          const ans = m.ans || {}, items = Array.isArray(ans.items) ? ans.items.map(String) : [];
          const ok = items.length === j.good.length && j.good.every(g => items.includes(g)) && ans.mood === j.mood;
          if (!ok) { j.t = now; this.send(c, { t: 'quiz', ok: false }); return this.toast(c, 'Mijoz rozi bo‘lmadi. Xona turiga mos buyumlar va kayfiyatga mos ranglarni tanlang.', false); }
          this.send(c, { t: 'quiz', ok: true });
        }
        j.i++; j.t = now;
        if (j.i < j.steps.length) { this.send(c, this.me(c)); return this.send(c, { t: 'jobfx', k: j.k, i: j.i }); }
        const fed = (d.hun ?? 100) >= 50 && (d.en ?? 100) >= 50;
        c.job = null; const net = this.earn(d, Math.round(j.reward * (fed ? 1 + VIT.bonus : 1)), 'work', c); this.addXp(c, d, j.k, 8 + j.reward / 4); this.qInc(c, d, 'job');
        d.en = Math.max(0, (d.en ?? 100) - VIT.jobEn); this.send(c, { t: 'vit', h: Math.round(d.hun ?? 100), e: Math.round(d.en) });
        this.savePlayer(d); this.send(c, this.me(c)); this.send(c, { t: 'jobfx', k: j.k, done: 1 });
        return this.toast(c, `${JOBS[j.k].icon} Ish bajarildi! ${this.coinTxt(net)}${fed ? ' · 😋 to‘q va tetik +10%' : ''}`);
      }
      case 'job_cancel': c.job = null; return this.send(c, this.me(c));
      case 'farm_plant': case 'farm_water': case 'farm_harvest': {
        if (!this.nearFarm(c, d)) return this.toast(c, 'Issiqxonaga boring: o‘z hovlingizdagi yoki Yashil vodiydagi.', false);
        const f = this.farmDoc(d), i = int(m.bed), N = this.farmBeds(d), now = Date.now();
        if (!(i >= 0 && i < Math.max(N, f.beds.length) && i < 14)) return;
        const b = f.beds[i];
        if (t === 'farm_plant') {
          const sd = String(m.seed); if (i >= N || b || !SEEDS[sd]) return;
          if (!(f.seeds[sd] > 0)) return this.toast(c, 'Bu urug‘ yo‘q — avval sotib oling.', false);
          f.seeds[sd]--; if (!f.seeds[sd]) delete f.seeds[sd];
          f.beds[i] = { s: sd, p: now, w: 0 };
          this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `${SEEDS[sd].name} ekildi. Endi sug‘oring 💧`);
        }
        if (t === 'farm_water') {
          if (!b || b.w) return; b.w = now;
          this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `Sug‘orildi! ${Math.ceil(this.growMs(d, b.s) / 60000)} daqiqada pishadi.`);
        }
        if (!b || !b.w || now < b.w + this.growMs(d, b.s)) return this.toast(c, 'Hali pishmagan.', false);
        const n = 2 + (Math.random() < 0.5 ? 1 : 0) + ((f.tech || 0) >= 2 ? 1 : 0);
        f.crops[b.s] = (f.crops[b.s] || 0) + n; f.beds[i] = null;
        this.addXp(c, d, 'farmer', SEEDS[b.s].xp); this.qInc(c, d, 'harvest');
        this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `🧺 Hosil: ${SEEDS[b.s].name} ×${n}`);
      }
      case 'shop_cfg': case 'shop_stock': {
        const id = String(m.plot), p = this.plots[id]; if (!p || p.owner !== d.id) return;
        if (!p.shop && (p.yard || []).some(e => e[0] === 'shop')) p.shop = { n: (d.name || 'Marslik').slice(0, 16) + ' do‘koni', it: {}, rb: 0 };
        if (!p.shop) return;
        const S = p.shop; S.it = S.it || {};
        if (t === 'shop_cfg') {
          if (m.name !== undefined) {
            const nm = clean(m.name, 24); if (nm.length < 2) return this.toast(c, 'Nom kamida 2 harf bo‘lsin.', false);
            const md = moderate(nm); if (md.block || md.bad) return this.toast(c, md.block || 'Bu nomni qo‘yib bo‘lmaydi.', false);
            S.n = md.text; this.toast(c, `🏷️ Do‘kon nomi: “${S.n}”`);
          }
          if (m.robot) {
            if (S.rb) return; if (d.coins < SHOPX.robot) return this.toast(c, 'Tanga yetmaydi.', false);
            d.coins -= SHOPX.robot; S.rb = 1; this.savePlayer(d); this.toast(c, '🤖 Sotuvchi robot ishga tushdi — endi siz o‘yinda bo‘lmasangiz ham sotadi!');
          }
        } else {
          const k = String(m.k); if (!SEEDS[k]) return;
          const f = this.farmDoc(d), cur = S.it[k] || [0, SEEDS[k].sell * 2], n = int(m.n) || 0;
          if (n > 0) { if ((f.crops[k] || 0) < n) return this.toast(c, 'Omboringizda buncha hosil yo‘q.', false); if (cur[0] + n > SHOPX.stock) return this.toast(c, `Bitta mahsulotdan ko‘pi bilan ${SHOPX.stock} ta.`, false); f.crops[k] -= n; if (!f.crops[k]) delete f.crops[k]; cur[0] += n; }
          if (n < 0) { const b = Math.min(-n, cur[0]); cur[0] -= b; if (b) f.crops[k] = (f.crops[k] || 0) + b; }
          if (m.price !== undefined) { const pr = int(m.price); if (Number.isFinite(pr)) cur[1] = Math.max(SEEDS[k].sell, Math.min(SEEDS[k].sell * SHOPX.mult, pr)); }
          if (cur[0] > 0) S.it[k] = cur; else delete S.it[k];
          this.savePlayer(d);
        }
        this.plotChanged(id); return this.send(c, this.me(c));
      }
      case 'shop_buy': {
        const id = String(m.plot), A = this.shopAt(id); if (!A) return this.toast(c, 'Do‘kon yopiq.', false);
        const p = A.p, S = p.shop, k = String(m.k), it = (S.it || {})[k], n = Math.max(1, Math.min(SHOPX.buyMax, int(m.n) || 1));
        if (p.owner === d.id) return this.toast(c, 'O‘z do‘koningizdan sotib ololmaysiz.', false);
        if (c.house || Math.hypot(c.x - A.x, c.z - A.z) > SHOPX.r + 3) return this.toast(c, 'Do‘konga yaqinroq keling.', false);
        if (!this.shopOpen(id)) return this.toast(c, 'Do‘kon egasi hozir o‘yinda emas. Sotuvchi robot yo‘q.', false);
        if (!it || it[0] < n || !SEEDS[k]) return this.toast(c, 'Bu mahsulot tugagan.', false);
        const total = it[1] * n; if (d.coins < total) return this.toast(c, 'Tanga yetmaydi.', false);
        const od = await this.getPlayer(p.owner); if (!od) return;
        const it2 = (p.shop?.it || {})[k]; if (!it2 || it2[0] < n || d.coins < total) return;
        d.coins -= total; it2[0] -= n; if (!it2[0]) delete p.shop.it[k];
        const f = this.farmDoc(d); f.crops[k] = (f.crops[k] || 0) + n; c.ledTag = 'shop';
        const b0 = od.coins, net = Math.round(total * (1 - SHOPX.tax)); this.earn(od, net, 'sale'); this.led(od, od.coins - b0, 'shop_in');
        const wk = wkOf(Date.now()); if (this.shopWk.wk === wk) { const e = this.shopWk.s[id] || [p.owner, S.n, 0]; e[0] = p.owner; e[1] = S.n; e[2] += total; this.shopWk.s[id] = e; this.storage.put('shopwk', this.shopWk); }
        S.sold = (S.sold || 0) + n;
        this.savePlayer(d); this.savePlayer(od); this.plotChanged(id); this.send(c, this.me(c));
        const oc = this.online.get(p.owner); if (oc) { if (oc.owner) od.coins = OWNER_COINS; this.send(oc, this.me(oc)); this.toast(oc, `🏪 ${d.name} do‘koningizdan ${SEEDS[k].name} ×${n} oldi: +${net} tanga`); }
        return this.toast(c, `🛍️ ${SEEDS[k].name} ×${n} olindi (−${total}). Omboringizda — yeyish yoki sotish mumkin.`);
      }
      case 'shops': {
        const wk = wkOf(Date.now()), l = [];
        for (const id of Object.keys(this.plots)) { const A = this.shopAt(id); if (!A) continue; const P = this.shopPub(id); l.push({ id, x: A.x, z: A.z, n: P.n, it: P.it, rb: P.rb, cr: P.cr, open: this.shopOpen(id), oname: A.p.oname || 'Marslik', own: A.p.owner === d.id, s: this.shopWk.wk === wk ? ((this.shopWk.s[id] || [])[2] || 0) : 0 }); }
        l.sort((a, b) => b.s - a.s || (b.open - a.open));
        return this.send(c, { t: 'shops', l: l.slice(0, 60), wkEnd: wkEnd(wk) });
      }
      case 'eat_crop': {
        const k = String(m.k), f = this.farmDoc(d); if (!SEEDS[k] || !(f.crops[k] > 0)) return;
        if ((d.hun ?? 100) >= 99) return this.toast(c, 'Qorningiz to‘q 🙂', false);
        f.crops[k]--; if (!f.crops[k]) delete f.crops[k]; d.hun = Math.min(100, (d.hun ?? 100) + (CROP_HUN[k] || 8));
        this.savePlayer(d); this.send(c, this.me(c)); this.send(c, { t: 'vit', h: Math.round(d.hun), e: Math.round(d.en ?? 100) });
        if (!c.house) this.bcast({ t: 'eatfx', id: c.pid, k: 'crop:' + k });
        return this.toast(c, `😋 ${SEEDS[k].name} yedingiz · 🍽️ +${CROP_HUN[k] || 8}`);
      }
      case 'farm_sell': {
        const P = PLACES.bazaar, S2 = SHOPS.furniture;
        if (Math.hypot(c.x - P.x, c.z - P.z) > 16 && Math.hypot(c.x - S2.x, c.z - S2.z) > 14) return this.toast(c, 'Hosilni Ferma bozori yoki Mars Marketda sotasiz.', false);
        const f = this.farmDoc(d); let total = 0, cnt = 0;
        const keys = m.k ? [String(m.k)] : Object.keys(f.crops);
        const mult = 1 + 0.05 * (jobLevel((d.jobs || {}).farmer || 0) - 1);
        for (const k of keys) { const n = f.crops[k] || 0; if (!n || !SEEDS[k]) continue; total += Math.round(SEEDS[k].sell * n * mult); cnt += n; delete f.crops[k]; }
        if (!cnt) return this.toast(c, 'Sotadigan hosil yo‘q.', false);
        const net = this.earn(d, total, 'sale', c); this.addXp(c, d, 'farmer', cnt); this.qInc(c, d, 'sell');
        this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `🧺 ${cnt} ta hosil sotildi: ${this.coinTxt(net)}`);
      }
      case 'farm_tech': {
        const f = this.farmDoc(d), nx = FARM.tech[(f.tech || 0) + 1]; if (!nx) return;
        if (d.coins < nx.price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= nx.price; f.tech = (f.tech || 0) + 1; this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, `Issiqxona yangilandi: ${nx.name}! O‘sish ${Math.round(nx.cut * 100)}% tezroq.`);
      }
      case 'ride_invite': {
        const o = this.online.get(String(m.to)); if (!c.v || !cat.vehicles[c.v]) return this.toast(c, 'Avval transportga o‘tiring.', false);
        if (!o || o === c || o.house || o.ride) return this.toast(c, 'O‘yinchini taklif qilib bo‘lmaydi.', false);
        if (Math.hypot(o.x - c.x, o.z - c.z) > 40) return this.toast(c, 'O‘yinchi yaqinroq bo‘lishi kerak (40 m).', false);
        const used = [...this.online.values()].filter(p => p.ride === c.pid).length;
        if (used >= (cat.vehicles[c.v].seats || 1)) return this.toast(c, 'Bo‘sh o‘rindiq yo‘q.', false);
        o.rinv = { from: c.pid, exp: Date.now() + 60000 };
        this.send(o, { t: 'ride_in', from: c.pid, name: d.name, veh: cat.vehicles[c.v].name });
        return this.toast(c, 'Taklif yuborildi.');
      }
      case 'ride_join': {
        const r = c.rinv; if (!r || r.from !== String(m.from) || r.exp < Date.now()) return this.toast(c, 'Taklif muddati tugagan.', false);
        const drv = this.online.get(r.from); if (!drv || !drv.v || !cat.vehicles[drv.v] || drv.house) return this.toast(c, 'Haydovchi transportdan tushgan.', false);
        const taken = [...this.online.values()].filter(p => p.ride === drv.pid).map(p => p.seat);
        const seats = cat.vehicles[drv.v].seats || 1; let seat = 1; while (taken.includes(seat)) seat++;
        if (seat > seats) return this.toast(c, 'Bo‘sh o‘rindiq qolmadi.', false);
        c.rinv = null; c.house = null; c.ride = drv.pid; c.seat = seat; c.v = null; c.job = c.job && c.job.k === 'driver' ? null : c.job;
        c.x = drv.x; c.z = drv.z;
        this.bcast({ t: 'pupd', ...this.pinfo(c) }); this.send(c, { t: 'ride', s: 'on', drv: drv.pid, seat }); this.send(c, this.me(c));
        this.toast(drv, `${d.name} mashinangizga o‘tirdi!`);
        return this.toast(c, `${drv.doc.name} bilan birga ketyapsiz!`);
      }
      case 'ride_off': return this.rideOff(c);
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
        if (!to || to === c || !(price >= 0 && price <= 1e7)) return;
        { const fl = kind === 'plot' ? (this.plots[what]?.owner ? this.plotFloor(what) : 1) : this.floorOf(kind === 'vehicle' ? 'veh' : 'item', what); if (price < fl) return this.toast(c, `Narx kamida ${fl} tanga bo‘lsin (firibgarlikdan himoya).`, false); }
        if (kind === 'item' && (cat.furniture[what] || cat.exterior[what])?.noshop) return this.toast(c, 'Kuboklarni sotib bo‘lmaydi.', false);
        if (kind === 'item' && ((!cat.furniture[what] && !cat.exterior[what]) || this.freeCount(d, what) <= 0)) return this.toast(c, 'Sotish uchun bo‘sh buyum yo‘q.', false);
        if (kind === 'vehicle' && !d.veh.includes(what)) return;
        if (kind === 'plot' && this.plots[what]?.owner !== d.id) return;
        if (kind === 'plot' && this.plots[what].mt) return this.toast(c, 'Birlashtirilgan yerning asosiy qismini soting.', false);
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
          if (this.vehCount(d) >= this.gslots(d)) return this.toast(c, 'Garajingizda joy yo‘q.', false);
          sd.veh = sd.veh.filter(v => v !== what); d.veh.push(what);
          if (seller.v === what) { seller.v = null; this.bcast({ t: 'pupd', ...this.pinfo(seller) }); }
        } else {
          const p = this.plots[what];
          if (!p || p.owner !== sd.id) return this.toast(c, 'Savdo amalga oshmadi.', false);
          if (this.ownedBy(d.id).length + this.plotGrp(what).length > 3) return this.toast(c, 'Bir kishi ko‘pi bilan 3 ta yerga ega bo‘la oladi.', false);
          this.xferPlots(what, sd, d);
        }
        d.coins -= tr.price; { const sb = sd.coins; this.earn(sd, tr.price, 'sale'); this.led(sd, sd.coins - sb, 'sale'); }
        this.hist([Math.floor(Date.now() / 1000), d.id, d.name, sd.id, sd.name, tr.label, tr.price]);
        for (const k of Object.keys(sd.inv)) if (sd.inv[k] <= 0) delete sd.inv[k];
        this.savePlayer(d); this.savePlayer(sd); this.send(c, this.me(c)); this.send(seller, this.me(seller));
        this.toast(c, 'Savdo bajarildi: ' + tr.label); return this.toast(seller, `Sotildi: ${tr.label} (+${tr.price})`);
      }
      // ---------- 17: topshiriqlar
      case 'q_claim': {
        const q = this.qDoc(d), e = q.l.find(x => x[0] === String(m.k)); if (!e || e[2] || e[1] < QUESTS[e[0]].goal) return;
        e[2] = 1; const Q = QUESTS[e[0]], net = this.earn(d, Q.coins, 'work', c); this.gainXp(c, d, Q.xp);
        this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `📋 Mukofot: ${this.coinTxt(net)} · +${Q.xp} XP`);
      }
      case 'q_all': {
        const q = this.qDoc(d); if (q.all || !q.l.every(e => e[2])) return;
        q.all = 1; const net = this.earn(d, Q_ALL.coins, 'work', c); this.gainXp(c, d, Q_ALL.xp);
        this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `🎉 Barcha topshiriqlar bajarildi! ${this.coinTxt(net)} · +${Q_ALL.xp} XP`);
      }
      // ---------- 19: savdo bozori
      case 'lst_list': return this.sendLst(c);
      case 'lst_add': {
        const k = String(m.k), w = String(m.w), pr = int(m.p);
        if (k === 'plot') { await this.handleMsg(c, { t: 'plot_sell', plot: w, price: pr }, d, cat, 'plot_sell'); return this.sendLst(c); }
        if (!['item', 'veh', 'wear'].includes(k)) return;
        if (this.lst.filter(l => l.s === d.id).length >= 6) return this.toast(c, 'Bir vaqtda ko‘pi bilan 6 ta e’lon.', false);
        const fl = this.floorOf(k, w); if (!(pr >= fl && pr <= 10000000)) return this.toast(c, `Narx ${fl} dan 10 000 000 gacha bo‘lsin (firibgarlikdan himoya).`, false);
        const L = { id: randHex(5), s: d.id, sn: d.name, k, w, p: pr, at: Math.floor(Date.now() / 1000) };
        if (k === 'item') {
          const it = cat.furniture[w] || cat.exterior[w]; if (!it || it.noshop) return this.toast(c, 'Bu buyumni sotib bo‘lmaydi.', false);
          if (this.freeCount(d, w) <= 0) return this.toast(c, 'Bo‘sh buyum yo‘q — avval uydan yoki hovlidan oling.', false);
          d.inv[w]--; if (d.inv[w] <= 0) delete d.inv[w];
        } else if (k === 'veh') {
          if (!d.veh.includes(w)) return;
          if (c.v === w) { c.v = null; this.dropPassengers(c); this.bcast({ t: 'pupd', ...this.pinfo(c) }); }
          d.veh = d.veh.filter(v => v !== w); Object.assign(L, { col: (d.vcol || {})[w], tune: (d.vtune || {})[w] || 0, dec: (d.vdec || {})[w] || '', hp: (d.vhp || {})[w] ?? 100 });
        } else {
          if (!(d.wear || []).includes(w)) return;
          d.wear = d.wear.filter(x => x !== w); for (const sl of ['outfit', 'shoes', 'head', 'back']) if (d.av?.[sl] === w) delete d.av[sl];
          this.bcast({ t: 'pupd', ...this.pinfo(c) });
        }
        L.label = this.lstLabel(L); this.lst.push(L); this.storage.put('lst', this.lst); this.savePlayer(d); this.send(c, this.me(c)); this.sendLst(c);
        this.event(`🤝 ${d.name} sotuvga qo‘ydi: ${L.label} — ${pr} tanga`);
        return this.toast(c, 'E’lon joylandi. Sotilguncha buyum savdo omborida saqlanadi.');
      }
      case 'lst_del': {
        const i = this.lst.findIndex(l => l.id === String(m.id) && l.s === d.id); if (i < 0) return;
        const L = this.lst.splice(i, 1)[0]; this.storage.put('lst', this.lst); this.lstReturn(d, L);
        this.savePlayer(d); this.send(c, this.me(c)); this.sendLst(c); return this.toast(c, 'E’lon olib tashlandi, buyum qaytdi.');
      }
      case 'lst_buy': {
        const id = String(m.id), L = this.lst.find(l => l.id === id);
        if (!L) { this.sendLst(c); return this.toast(c, 'E’lon topilmadi — sotilgan bo‘lishi mumkin.', false); }
        if (L.s === d.id) return this.toast(c, 'Bu o‘zingizning e’loningiz.', false);
        if (int(m.p) !== L.p) return this.toast(c, 'Narx o‘zgardi. Qayta ko‘ring.', false);
        const it = L.k === 'veh' ? cat.vehicles[L.w] : L.k === 'wear' ? cat.wear[L.w] : (cat.furniture[L.w] || cat.exterior[L.w]);
        if (!this.lvOk(c, it?.lv)) return this.toast(c, `${it.name} ${it.lv}-darajadan ochiladi.`, false);
        if (L.k === 'veh' && d.veh.includes(L.w)) return this.toast(c, 'Bu mashina sizda bor.', false);
        if (L.k === 'veh' && this.vehCount(d) >= this.gslots(d)) return this.toast(c, 'Garajda joy yo‘q — garajni kengaytiring.', false);
        if (L.k === 'wear' && (d.wear || []).includes(L.w)) return this.toast(c, 'Bu sizda bor.', false);
        if (d.coins < L.p) return this.toast(c, 'Tanga yetmaydi.', false);
        const sd = await this.getPlayer(L.s);
        // kutish paytida boshqa xaridor ulgurgan bo'lishi mumkin — qayta tekshiramiz (bir buyum ikki marta sotilmaydi)
        const i = this.lst.findIndex(l => l.id === id); if (i < 0 || !sd) return this.toast(c, 'E’lon endi mavjud emas.', false);
        if (d.coins < L.p) return this.toast(c, 'Tanga yetmaydi.', false);
        this.lst.splice(i, 1); this.storage.put('lst', this.lst);
        d.coins -= L.p; const fee = Math.ceil(L.p * ECON.fee), sb = sd.coins; this.earn(sd, L.p - fee, 'sale'); this.led(sd, sd.coins - sb, 'sale');
        if (L.k === 'item') d.inv[L.w] = (d.inv[L.w] || 0) + 1;
        else if (L.k === 'wear') { d.wear = d.wear || []; d.wear.push(L.w); }
        else { d.veh.push(L.w); d.vcol = { ...(d.vcol || {}), [L.w]: L.col || VCOLORS[0] }; d.vtune = { ...(d.vtune || {}), [L.w]: L.tune || 0 }; d.vdec = { ...(d.vdec || {}), [L.w]: L.dec || '' }; d.vhp = { ...(d.vhp || {}), [L.w]: L.hp ?? 100 }; }
        c.ledTag = 'lst_buy';
        this.hist([Math.floor(Date.now() / 1000), d.id, d.name, sd.id, sd.name, L.label, L.p]);
        this.savePlayer(d); this.savePlayer(sd); this.send(c, this.me(c)); this.sendLst(c);
        const so = this.online.get(sd.id); if (so) { if (so.owner) sd.coins = OWNER_COINS; this.send(so, this.me(so)); this.toast(so, `🤝 Sotildi: ${L.label} — ${d.name} (+${L.p - fee} tanga)`); }
        this.event(`🤝 ${d.name} ${sd.name} dan ${L.label} sotib oldi (${L.p})`);
        return this.toast(c, `Xarid bajarildi: ${L.label}`);
      }
      // ---------- bank
      case 'loan_take': {
        if (c.owner) return this.toast(c, 'Sizda tangalar cheksiz 🙂', false);
        const B = PLACES.bank; if (Math.hypot(c.x - B.x, c.z - B.z) > 30) return this.toast(c, 'Kredit PlayRell Bankda beriladi — Biznes tumanidagi osmono‘par binoga boring.', false);
        if (d.loan) return this.toast(c, 'Avvalgi kreditni yoping.', false);
        if ((d.loanN || 0) >= LOAN_LIMIT) return this.toast(c, `Bank har bir o‘yinchiga ${LOAN_LIMIT} marta kredit beradi — siz limitdan foydalanib bo‘lgansiz.`, false);
        const mx = loanMaxOf(lvlOf(d.xp).l), n = Math.round(int(m.n) / 100) * 100;
        if (!(n >= ECON.loanMin && n <= mx)) return this.toast(c, `Kredit ${ECON.loanMin}–${mx} tanga oralig‘ida.`, false);
        d.loan = { amt: n, left: n, at: Math.floor(Date.now() / 1000) }; d.loanN = (d.loanN || 0) + 1; d.coins += n; c.ledTag = 'loan_take';
        this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, `🏦 ${n} tanga kredit olindi! Kredit yopilguncha topgan pulingizning yarmi bankka o‘tadi.`);
      }
      case 'loan_pay': {
        if (!d.loan) return; const n = Math.min(d.loan.left, d.coins, int(m.n) || d.loan.left);
        if (!(n >= 1)) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= n; d.loan.left -= n; const done = d.loan.left <= 0; if (done) d.loan = null;
        this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, done ? '🏦 Kredit to‘liq yopildi!' : `🏦 ${n} tanga to‘landi. Qoldi: ${d.loan.left}`);
      }
      case 'ledger': return this.send(c, { t: 'ledger', l: (d.led || []).slice(-60).reverse() });
      // ---------- do'stga coin (qarz)
      case 'gift': {
        const to = String(m.to), n = int(m.n), present = m.mode === 'gift';
        if (!d.friends.includes(to)) return this.toast(c, 'Coin faqat do‘stga beriladi.', false);
        if (!(n >= ECON.giftMin && n <= ECON.giftMax)) return this.toast(c, `${ECON.giftMin} dan ${ECON.giftMax} gacha bera olasiz.`, false);
        if (d.loan && !c.owner) return this.toast(c, 'Bank krediti yopilmaguncha coin berib bo‘lmaydi.', false);
        if (!c.owner) { if (d.gDay !== today()) { d.gDay = today(); d.gSent = 0; } if (d.gSent + n > ECON.giftDay) return this.toast(c, `Bugun yana ${Math.max(0, ECON.giftDay - d.gSent)} tangagacha bera olasiz.`, false); }
        if (d.coins < n) return this.toast(c, 'Tanga yetmaydi.', false);
        const r = await this.getPlayer(to); if (!r) return;
        if (r.rDay !== today()) { r.rDay = today(); r.rGot = 0; }
        if (!c.owner && r.rGot + n > ECON.recvDay) { this.sus(d, 'gift', n); return this.toast(c, 'Do‘stingiz bugun juda ko‘p coin oldi — shubhali operatsiya to‘xtatildi.', false); }
        if (d.coins < n || !d.friends.includes(to)) return;
        d.coins -= n; if (!c.owner) d.gSent += n; r.coins += n; r.rGot += n; c.ledTag = 'gift';
        if (!present) { d.lent = { ...(d.lent || {}), [to]: ((d.lent || {})[to] || 0) + n }; r.owe = { ...(r.owe || {}), [d.id]: ((r.owe || {})[d.id] || 0) + n }; }
        this.led(r, n, 'gift_in'); this.savePlayer(d); this.savePlayer(r); this.send(c, this.me(c));
        const ro = this.online.get(to); if (ro) { if (ro.owner) r.coins = OWNER_COINS; this.send(ro, this.me(ro)); this.toast(ro, present ? `🎁 ${d.name} sizga ${n} tanga sovg‘a qildi!` : `💸 ${d.name} sizga ${n} tanga berdi (qarz). Xohlasangiz keyin qaytarasiz.`); }
        return this.toast(c, present ? `🎁 ${r.name}ga ${n} tanga sovg‘a qilindi.` : `💸 ${r.name}ga ${n} tanga berildi. Qarz sifatida yozildi.`);
      }
      case 'debt_pay': {
        const to = String(m.to), owe = (d.owe || {})[to] || 0; if (!owe) return;
        const n = Math.min(owe, d.coins, int(m.n) || owe); if (!(n >= 1)) return this.toast(c, 'Tanga yetmaydi.', false);
        const l = await this.getPlayer(to); if (!l) return;
        const owe2 = (d.owe || {})[to] || 0, n2 = Math.min(n, owe2, d.coins); if (!(n2 >= 1)) return;
        d.coins -= n2; d.owe = { ...d.owe, [to]: owe2 - n2 }; if (!d.owe[to]) delete d.owe[to]; c.ledTag = 'debt_pay';
        l.coins += n2; l.lent = { ...(l.lent || {}), [d.id]: Math.max(0, ((l.lent || {})[d.id] || 0) - n2) }; if (!l.lent[d.id]) delete l.lent[d.id];
        this.led(l, n2, 'debt_in'); this.savePlayer(d); this.savePlayer(l); this.send(c, this.me(c));
        const lo = this.online.get(to); if (lo) { if (lo.owner) l.coins = OWNER_COINS; this.send(lo, this.me(lo)); this.toast(lo, `💸 ${d.name} qarzini qaytardi: +${n2} tanga`); }
        return this.toast(c, d.owe[to] ? `Qarz ${n2} tangaga kamaydi. Qoldi: ${d.owe[to]}` : `✅ ${l.name}dan qarzingiz to‘liq uzildi!`);
      }
      // ---------- 21: garaj
      case 'garage_expand': {
        const i = d.gx || 0, pr = GARAGE.exp[i]; if (pr === undefined) return this.toast(c, 'Garaj eng katta o‘lchamda.', false);
        if (d.coins < pr) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= pr; d.gx = i + 1; this.savePlayer(d); this.send(c, this.me(c));
        return this.toast(c, `🏗️ Garaj kengaytirildi: endi ${this.gslots(d)} ta joy.`);
      }
      case 'veh_repair': {
        const v = m.item; if (!d.veh.includes(v)) return; d.vhp = d.vhp || {}; const hp = d.vhp[v] ?? 100;
        if (hp >= 100) return this.toast(c, 'Mashina soz.', false);
        if (m.mode === 'service') {
          const P = PLACES.service; if (Math.hypot(c.x - P.x, c.z - P.z) > 22) return this.toast(c, 'To‘liq ta’mir Biznes tumanidagi Avto servisda.', false);
          const disc = 1 - 0.03 * (jobLevel((d.jobs || {}).mechanic || 0) - 1), pr = Math.max(5, Math.round(cat.vehicles[v].price * 0.04 * (100 - hp) / 100 * disc));
          if (d.coins < pr) return this.toast(c, 'Tanga yetmaydi.', false);
          d.coins -= pr; d.vhp[v] = 100;
        } else {
          if (!(d.kits > 0)) return this.toast(c, 'Ta’mir to‘plami yo‘q — garajda sotib oling.', false);
          d.kits--; d.vhp[v] = Math.min(100, hp + GARAGE.kitHp);
        }
        this.savePlayer(d); this.send(c, this.me(c)); return this.toast(c, `🔧 ${cat.vehicles[v].name}: holati ${d.vhp[v]}%`);
      }
      case 'veh_decal': {
        const v = m.item, k = String(m.k), D = GARAGE.decals[k]; if (!d.veh.includes(v) || !D) return;
        if (((d.vdec || {})[v] || 'none') === k) return;
        if (d.coins < D.price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= D.price; d.vdec = { ...(d.vdec || {}), [v]: k === 'none' ? '' : k };
        this.savePlayer(d); this.send(c, this.me(c)); if (c.v === v) this.bcast({ t: 'pupd', ...this.pinfo(c) });
        return this.toast(c, `🎨 Dizayn: ${D.name}`);
      }
      // ---------- 24: tadbirlar
      case 'treasure': {
        const i = (this.chests || []).findIndex(q => q[0] === int(m.id)); if (i < 0) return this.toast(c, 'Bu sandiqni kimdir oldin topdi.', false);
        const ch = this.chests[i]; if (c.house || Math.hypot(c.x - ch[1], c.z - ch[2]) > 6) return this.toast(c, 'Sandiqqa yaqinroq boring.', false);
        this.chests.splice(i, 1); const net = this.earn(d, 40, 'work', c); this.gainXp(c, d, 20); this.qInc(c, d, 'event');
        this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'tr', l: this.chests, by: d.name });
        return this.toast(c, `💎 Xazina topildi! ${this.coinTxt(net)} · +20 XP`);
      }
      case 'vote': {
        const E = this.evNow(); if (!E.active || !E.e.vote || !this.evRun || this.evRun.slot !== E.slot) return this.toast(c, 'Uylar tanlovi hozir o‘tmayapti.', false);
        if (lvlOf(d.xp).l < 2) return this.toast(c, 'Ovoz berish 2-darajadan.', false);
        const id = String(m.plot), p = this.plots[id]; if (!p?.house) return;
        if (p.owner === d.id) return this.toast(c, 'O‘z uyingizga ovoz bera olmaysiz.', false);
        const L = LAYOUT[id]; if (Math.hypot(c.x - L.x, c.z - L.z) > 30) return this.toast(c, 'Uyga yaqinroq boring.', false);
        if (this.evRun.by[c.pid]) return this.toast(c, 'Bu tanlovda ovoz bergansiz.', false);
        this.evRun.by[c.pid] = id; this.evRun.votes[id] = (this.evRun.votes[id] || 0) + 1; this.gainXp(c, d, 10); this.savePlayer(d);
        const ow = this.online.get(p.owner); if (ow) this.toast(ow, `🗳️ ${d.name} uyingizga ovoz berdi! (${this.evRun.votes[id]})`);
        return this.toast(c, `🗳️ “${p.house.name}” uyiga ovoz berdingiz! +10 XP`);
      }
      case 'pet_mode': {
        const k = String(m.k); if (!(d.pets || []).includes(k)) return;
        if (m.follow) d.pet = k; else if (d.pet === k) d.pet = '';
        this.syncPets(d); this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
        return this.toast(c, m.follow ? `${PETS[k].icon} ${PETS[k].name} orqangizdan yuradi.` : (this.ownedBy(d.id).some(id => this.plots[id].house) ? `${PETS[k].icon} ${PETS[k].name} uyingizda qoldi.` : `${PETS[k].icon} ${PETS[k].name} dam olyapti — uy qursangiz, o‘sha yerda yashaydi.`));
      }
      case 'yard_up': {
        const id = String(m.plot), p = this.plots[id]; if (!p || p.owner !== d.id || p.mt) return;
        const lv = p.yx || 0, U = YARD_UP[lv + 1]; if (!U) return this.toast(c, 'Hovli eng katta darajada.', false);
        if (d.coins < U.price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= U.price; p.yx = lv + 1; this.gainXp(c, d, 30);
        this.savePlayer(d); this.plotChanged(id); this.send(c, this.me(c));
        return this.toast(c, `🌳 Hovli kengaytirildi: endi ${this.yardCap(p)} ta buyum sig‘adi.`);
      }
      case 'merge': {
        let a = String(m.a), b = String(m.b); const A0 = this.plots[a], B0 = this.plots[b];
        if (!A0 || !B0 || a === b || A0.owner !== d.id || B0.owner !== d.id) return;
        const pa = /^p(-?\d+)_(-?\d+)$/.exec(a), pb = /^p(-?\d+)_(-?\d+)$/.exec(b); if (!pa || !pb) return;
        if (Math.abs(pa[1] - pb[1]) + Math.abs(pa[2] - pb[2]) !== 1) return this.toast(c, 'Faqat yonma-yon turgan ikki yerni birlashtirish mumkin.', false);
        if (A0.mg || A0.mt || B0.mg || B0.mt) return this.toast(c, 'Bu yerlardan biri allaqachon birlashtirilgan.', false);
        if (A0.sale || B0.sale) return this.toast(c, 'Avval yerni sotuvdan oling.', false);
        if (A0.house && B0.house) return this.toast(c, 'Ikkala yerda ham uy bor. Birlashtirish uchun bittasi bo‘sh (uysiz) bo‘lishi kerak.', false);
        if (B0.house && !A0.house) [a, b] = [b, a];
        if (d.coins < MERGE_FEE) return this.toast(c, 'Tanga yetmaydi.', false);
        const A = this.plots[a], B = this.plots[b], dx = LAYOUT[b].x - LAYOUT[a].x, dz = LAYOUT[b].z - LAYOUT[a].z;
        d.coins -= MERGE_FEE; A.yard = A.yard || [];
        for (const e of B.yard || []) A.yard.push([e[0], e[1] + dx, e[2] + dz, e[3] || 0]);
        B.yard = []; B.items = []; delete B.pets; A.mg = [b]; B.mt = a;
        this.gainXp(c, d, 40); this.savePlayer(d); this.plotChanged(a); this.plotChanged(b); this.syncPets(d); this.send(c, this.me(c));
        this.event(`🧩 ${d.name} №${LAYOUT[a].no} va №${LAYOUT[b].no} yerlarni bitta katta yerga birlashtirdi`);
        return this.toast(c, `🧩 Yerlar birlashtirildi! №${LAYOUT[a].no} endi katta yer — hovli ikki baravar keng.`);
      }
      case 'unmerge': {
        const id = String(m.plot), A = this.plots[id]; if (!A || A.owner !== d.id || !A.mg?.length) return;
        if ((A.yard || []).some(e => Math.abs(e[1]) > 12 || Math.abs(e[2]) > 12)) return this.toast(c, 'Avval ikkinchi qismdagi hovli buyumlarini olib tashlang.', false);
        const cap = (YARD_UP[A.yx || 0] || YARD_UP[0]).cap; if ((A.yard || []).length > cap) return this.toast(c, `Hovlida ${cap} tadan ko‘p buyum bor — bir qismini olib tashlang.`, false);
        for (const g of A.mg) { const B = this.plots[g]; if (B) { delete B.mt; this.plotChanged(g); } }
        delete A.mg; this.plotChanged(id); this.send(c, this.me(c));
        return this.toast(c, 'Yerlar yana ikkiga ajratildi.');
      }
      // ---------- ovqat, energiya
      case 'eat': {
        const F = FOOD[String(m.k)]; if (!F) return;
        if (!CAFES.some(([x, z]) => Math.hypot(c.x - x, c.z - z) < 16) || c.house) return this.toast(c, 'Kafega boring — u shahar markazida.', false);
        if (d.coins < F.price) return this.toast(c, 'Tanga yetmaydi.', false);
        d.coins -= F.price; if (F.hun) d.hun = Math.min(100, (d.hun ?? 100) + F.hun); if (F.en) d.en = Math.min(100, (d.en ?? 100) + F.en);
        this.savePlayer(d); this.send(c, this.me(c)); this.send(c, { t: 'vit', h: Math.round(d.hun ?? 100), e: Math.round(d.en ?? 100) });
        this.bcast({ t: 'eatfx', id: c.pid, k: String(m.k), cafe: 1 });
        return this.toast(c, `${F.icon} ${F.name} — yoqimli ishtaha!`);
      }
      case 'cook': case 'rest': {
        const p = c.house && this.plots[c.house]; if (!p || p.owner !== d.id) return this.toast(c, 'Buni o‘z uyingizda qilasiz.', false);
        const need = t === 'cook' ? ['stove', 'fridge', 'kcabinet'] : ['bed'];
        if (!(p.items || []).some(i => need.includes(i[0]))) return this.toast(c, t === 'cook' ? 'Uyingizga gaz plitasi yoki muzlatkich qo‘ying (Mars Market).' : 'Uyingizga karavot qo‘ying (Mars Market).', false);
        const k = t === 'cook' ? 'cookT' : 'restT', now = Date.now(); if (now - (d[k] || 0) < VIT.cd) return this.toast(c, `Biroz kuting: ${Math.ceil((VIT.cd - (now - (d[k] || 0))) / 60000)} daqiqa.`, false);
        d[k] = now; if (t === 'cook') d.hun = Math.min(100, (d.hun ?? 100) + VIT.cook); else d.en = Math.min(100, (d.en ?? 100) + VIT.rest);
        this.savePlayer(d); this.send(c, this.me(c)); this.send(c, { t: 'vit', h: Math.round(d.hun ?? 100), e: Math.round(d.en ?? 100) });
        return this.toast(c, t === 'cook' ? '🍳 Uyda mazali ovqat pishirdingiz — bepul!' : '🛏️ Yaxshi dam oldingiz — energiya to‘ldi!');
      }
      // ---------- taksi va avtobus (botlar haydaydi)
      case 'npc_ride': {
        if (c.house || c.ride || c.rsid) return;
        if (c.v) { c.v = null; this.dropPassengers(c); }
        if (m.k === 'bus') {
          if (!STOPS.some(([x, z]) => Math.hypot(c.x - x, c.z - z) < 14)) return this.toast(c, 'Avtobusga bekatda chiqiladi.', false);
          if (d.coins < BUS_FARE) return this.toast(c, 'Tanga yetmaydi.', false);
          d.coins -= BUS_FARE; c.npc = { k: 'bus', t: Date.now() };
          this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
          return this.toast(c, `🚌 Avtobusga chiqdingiz (−${BUS_FARE}). Kerakli bekatda “Tushish”ni bosing.`);
        }
        if (m.k === 'taxi') {
          const x = Number(m.x), z = Number(m.z); if (!Number.isFinite(x) || !Number.isFinite(z) || Math.abs(x) > LIMIT || Math.abs(z) > LIMIT) return;
          const fare = Math.round(TAXI.base + Math.hypot(x - c.x, z - c.z) * TAXI.perM);
          if (d.coins < fare) return this.toast(c, `Taksi uchun ${fare} tanga kerak.`, false);
          d.coins -= fare; c.npc = { k: 'taxi', t: Date.now() };
          this.savePlayer(d); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) });
          this.send(c, { t: 'taxi_go', x, z, fare });
          return this.toast(c, `🚕 Taksi keldi! Yo‘l haqi ${fare} tanga. Robot-haydovchi manzilga olib boradi.`);
        }
        return;
      }
      case 'npc_off': { if (!c.npc) return; c.npc = null; c.t = Date.now(); this.send(c, this.me(c)); this.bcast({ t: 'pupd', ...this.pinfo(c) }); return; }
      // ---------- do'stga buyum yoki kiyim sovg'a qilish
      case 'gift_item': {
        const to = String(m.to), w = String(m.w), kind = m.kind === 'wear' ? 'wear' : 'item';
        if (!d.friends.includes(to)) return this.toast(c, 'Sovg‘ani faqat do‘stlarga yuborish mumkin.', false);
        if (d.giDay !== today()) { d.giDay = today(); d.giN = 0; }
        if ((d.giN || 0) >= GIFT_ITEMS_DAY) return this.toast(c, `Bir kunda ko‘pi bilan ${GIFT_ITEMS_DAY} ta buyum sovg‘a qilinadi.`, false);
        const td = await this.getPlayer(to); if (!td || td.movedTo) return this.toast(c, 'O‘yinchi topilmadi.', false);
        let name = '';
        if (kind === 'item') {
          const it = cat.furniture[w] || cat.exterior[w]; if (!it || it.noshop) return this.toast(c, 'Bu buyumni sovg‘a qilib bo‘lmaydi.', false);
          if (this.freeCount(d, w) <= 0) return this.toast(c, 'Bo‘sh buyum yo‘q — avval uydan yoki hovlidan oling.', false);
          d.inv[w]--; if (d.inv[w] <= 0) delete d.inv[w]; td.inv = td.inv || {}; td.inv[w] = (td.inv[w] || 0) + 1; name = it.name;
        } else {
          const W = cat.wear[w]; if (!W || !(d.wear || []).includes(w)) return;
          if ((td.wear || []).includes(w)) return this.toast(c, 'Do‘stingizda bu kiyim allaqachon bor.', false);
          d.wear = d.wear.filter(x => x !== w); for (const sl of ['outfit', 'shoes', 'head', 'back']) if (d.av?.[sl] === w) delete d.av[sl];
          td.wear = td.wear || []; td.wear.push(w); name = W.name; this.bcast({ t: 'pupd', ...this.pinfo(c) });
        }
        d.giN = (d.giN || 0) + 1;
        this.hist([Math.floor(Date.now() / 1000), td.id, td.name, d.id, d.name, '🎁 Sovg‘a: ' + name, 0]);
        this.savePlayer(d); this.savePlayer(td); this.send(c, this.me(c));
        const o = this.online.get(to); if (o) { this.send(o, this.me(o)); this.toast(o, `🎁 ${d.name} sizga sovg‘a yubordi: ${name}!`); }
        return this.toast(c, `🎁 ${name} ${td.name}ga sovg‘a qilindi!`);
      }
      case 'guard_buy': case 'guard_fire': {
        const id = String(m.plot), p = this.plots[id]; if (!p || p.owner !== d.id || p.mt) return;
        if (!p.house) return this.toast(c, 'Qorovul uy oldida turadi — avval uy quring.', false);
        const n = p.guards || 0;
        if (t === 'guard_fire') { if (!n) return; p.guards = n - 1; this.savePlot(id); this.plotChanged(id); return this.toast(c, '🛡️ Bitta qorovul ishdan bo‘shatildi.'); }
        if (n >= GUARD.max) return this.toast(c, `Ko‘pi bilan ${GUARD.max} ta qorovul yollash mumkin.`, false);
        if (!c.owner && d.coins < GUARD.price) return this.toast(c, 'Tanga yetmaydi.', false);
        if (!c.owner) d.coins -= GUARD.price; p.guards = n + 1; this.gainXp(c, d, 20);
        this.savePlayer(d); this.savePlot(id); this.plotChanged(id); this.send(c, this.me(c));
        return this.toast(c, `🛡️ Robot-qorovul ishga olindi (${n + 1}/${GUARD.max}). Begonalar uyingizga yaqinlasha olmaydi!`);
      }
      case 'tut': { const n = Math.max(0, Math.min(9, Math.floor(+m.n || 0))); if (n > (d.tut || 0)) { d.tut = n; this.savePlayer(d); } return; }
      case 'ping': return this.send(c, { t: 'pong', n: m.n });
    }
  }
}

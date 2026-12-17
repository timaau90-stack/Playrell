// ONE serveri kirish nuqtasi: ONE QR (/qr/*, /q/*) + ONE TERRITORY (/tws, /terr/*) + ONE CV (/cv/*) + ONE FINANCE (/fin/*) + ONE HALAL (/halal/*) + Mars (qolgan hammasi, index.js o‘zgarmagan).
import mars, { MarsWorld } from './index.js';
import { handleQr, OneQR } from './qr.js';
import { handleTerritory, OneTerritory } from './territory.js';
import { handleCv, OneCV } from './cv.js';
import { handleFin, OneFin } from './fin.js';
import { handleHalal, OneHalal } from './halal.js';
export { MarsWorld, OneQR, OneTerritory, OneCV, OneFin, OneHalal };
export default {
  async fetch(req, env, ctx) {
    const t = await handleTerritory(req, env);
    if (t) return t;
    const c = await handleCv(req, env);
    if (c) return c;
    const f = await handleFin(req, env);
    if (f) return f;
    const h = await handleHalal(req, env);
    if (h) return h;
    const r = await handleQr(req, env);
    return r || mars.fetch(req, env, ctx);
  },
};

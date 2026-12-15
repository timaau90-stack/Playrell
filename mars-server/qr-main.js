// ONE serveri kirish nuqtasi: ONE QR (/qr/*, /q/*) + Mars (qolgan hammasi, index.js o‘zgarmagan).
import mars, { MarsWorld } from './index.js';
import { handleQr, OneQR } from './qr.js';
export { MarsWorld, OneQR };
export default {
  async fetch(req, env, ctx) {
    const r = await handleQr(req, env);
    return r || mars.fetch(req, env, ctx);
  },
};

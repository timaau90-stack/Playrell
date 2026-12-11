// PlayRell MARS: Telegram kirishini tasdiqlash.
// Telegram initData ni Vercel'dagi TELEGRAM_BOT_TOKEN bilan tekshiradi va Mars serveri uchun
// 10 daqiqalik imzolangan chipta (Ed25519, kalit: MARS_TICKET_KEY) qaytaradi.
const crypto = require('crypto');

const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function verify(initData, token) {
  if (!token || typeof initData !== 'string' || !initData || initData.length > 8192) return null;
  const p = new URLSearchParams(initData);
  const hash = p.get('hash') || '';
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  p.delete('hash');
  const check = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const exp = crypto.createHmac('sha256', secret).update(check).digest();
  if (!crypto.timingSafeEqual(exp, Buffer.from(hash, 'hex'))) return null;
  const auth = Number(p.get('auth_date')), now = Date.now() / 1000;
  if (!Number.isFinite(auth) || auth > now + 60 || now - auth > 7 * 86400) return null;
  let u; try { u = JSON.parse(p.get('user') || 'null'); } catch { return null; }
  if (!u || !Number.isSafeInteger(u.id) || u.id <= 0) return null;
  return { id: String(u.id), name: String(u.first_name || '').slice(0, 40) };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end('{"error":"method"}'); }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const user = verify(String((body && body.initData) || ''), process.env.TELEGRAM_BOT_TOKEN);
  if (!user) { res.statusCode = 401; return res.end('{"error":"tg"}'); }
  const keyB64 = process.env.MARS_TICKET_KEY;
  if (!keyB64) { res.statusCode = 503; return res.end('{"error":"key"}'); }
  const key = crypto.createPrivateKey({ key: Buffer.from(keyB64, 'base64'), format: 'der', type: 'pkcs8' });
  const payload = b64url(JSON.stringify({ u: user.id, n: user.name, e: Math.floor(Date.now() / 1000) + 600 }));
  const sig = b64url(crypto.sign(null, Buffer.from(payload), key));
  res.end(JSON.stringify({ ticket: payload + '.' + sig }));
};

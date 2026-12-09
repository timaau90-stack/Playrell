const crypto = require('crypto');

function verifyTelegram(initData, token) {
  if (typeof initData !== 'string' || initData.length > 8192 || !initData) return null;
  const data = new URLSearchParams(initData);
  const keys = [...data.keys()];
  if (new Set(keys).size !== keys.length) return null;
  const hash = data.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  data.delete('hash');
  const dataCheck = [...data.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n');
  const key = crypto.createHmac('sha256','WebAppData').update(token).digest();
  const computed = crypto.createHmac('sha256',key).update(dataCheck).digest();
  if (!crypto.timingSafeEqual(computed, Buffer.from(hash,'hex'))) return null;
  const date = Number(data.get('auth_date'));
  const now = Math.floor(Date.now()/1000);
  if (!Number.isSafeInteger(date) || date > now+60 || now-date > 86400) return null;
  try {
    const user = JSON.parse(data.get('user') || 'null');
    return user && Number.isSafeInteger(user.id) && user.id > 0 ? String(user.id) : null;
  } catch { return null; }
}

async function d1(sql,params) {
 const {CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_D1_DATABASE_ID: db, CLOUDFLARE_D1_TOKEN: token} = process.env;
 const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${db}/query`,{
  method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({sql,params}),signal:AbortSignal.timeout(10000)
 });
 if (!r.ok) { const err=new Error('d1');err.status=r.status;throw err; }
 const o = await r.json();
 if (!o.success || !Array.isArray(o.result) || o.result.some(x=>x.success === false)) throw new Error('d1');
 return o.result[0]?.results || [];
}

module.exports = async function(req,res) {
 res.setHeader('Cache-Control','no-store');
 if(req.method !== 'POST') return res.status(405).json({error:'Faqat POST so‘roviga ruxsat beriladi.'});
 const {CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_AI_TOKEN: token,CLOUDFLARE_D1_DATABASE_ID: db,CLOUDFLARE_D1_TOKEN: d1token,TELEGRAM_BOT_TOKEN: bot} = process.env;
 if(!account || !/^[a-f0-9]{32}$/i.test(account) || !token || !d1token || !bot || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(db||'')) return res.status(503).json({error:'Rasm yaratish hali ulanmagan.'});
 const {prompt,initData} = req.body || {};
 if(typeof prompt !== 'string' || !prompt.trim() || prompt.length > 2048) return res.status(400).json({error:'Rasm tavsifini yozing.'});
 const userId=verifyTelegram(initData,bot);
 if(!userId) return res.status(401).json({error:'PlayRell’ni Telegram bot orqali oching va qayta urinib ko‘ring.'});
 // Pseudonymous account key, not the user's name, ID, or prompt.
 const user=crypto.createHmac('sha256',bot).update('playrell-ai:'+userId).digest('hex');
 // Midnight Uzbekistan time; ISO date of UTC+05, independent of server timezone.
 const day=new Date(Date.now()+5*3600*1000).toISOString().slice(0,10);
 let reserved=false, stage='D1-JADVAL';
 try {
  await d1('CREATE TABLE IF NOT EXISTS playrell_ai_quota (user_key TEXT NOT NULL, day TEXT NOT NULL, used INTEGER NOT NULL, PRIMARY KEY(user_key,day))',[]);
  stage='D1-LIMIT';
  const rows=await d1('INSERT INTO playrell_ai_quota (user_key,day,used) VALUES (?1,?2,1) ON CONFLICT(user_key,day) DO UPDATE SET used=used+1 WHERE used<5 RETURNING used',[user,day]);
  if(!rows.length) return res.status(429).json({error:'Bugungi 5 ta bepul rasm limitingiz tugadi.'});
  reserved=true;
  stage='AI-SOROV';
  const r=await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/@cf/black-forest-labs/flux-1-schnell`,{
   method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({prompt:prompt.trim(),steps:4}),signal:AbortSignal.timeout(45000)
  });
  if (!r.ok) { const err=new Error('image');err.rate=r.status===429;err.status=r.status;throw err; }
  stage='AI-JAVOB';
  const result=await r.json(); const image=result?.result?.image;
  if(!result.success || typeof image!=='string' || image.length>4000000 || !/^[A-Za-z0-9+/=\r\n]+$/.test(image)) throw new Error('image');
  return res.status(200).json({image,remaining:5-rows[0].used});
 }catch(err){
  if(reserved) { try {await d1('UPDATE playrell_ai_quota SET used=MAX(0,used-1) WHERE user_key=?1 AND day=?2',[user,day]);} catch {} }
  const code = `${stage}${Number.isInteger(err.status)?'-'+err.status:''}`;
  return res.status(err.rate?429:503).json({error:err.rate?'Umumiy AI limiti tugagan. Keyinroq urinib ko‘ring.':`Rasm yaratib bo‘lmadi. Xato kodi: ${code}`});
 }
};
module.exports.verifyTelegram=verifyTelegram;

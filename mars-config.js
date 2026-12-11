// PlayRell MARS: o'yin serveri manzili (Vercel sozlamasi MARS_WS dan). Sayt qayta yuklanmasdan server manzilini almashtirish uchun.
module.exports = (req, res) => {
  const ws = process.env.MARS_WS || '';
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.end(JSON.stringify({ ws: /^wss:\/\/[a-z0-9.-]+(\/[a-z0-9/_-]*)?$/i.test(ws) ? ws : null }));
};

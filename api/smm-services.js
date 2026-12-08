module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET')
    return res.status(405).json({error:'Method not allowed'});

  const key = process.env.SOCSMM_API_KEY;
  if (!key)
    return res.status(503).json({error:'SMM xizmati hali sozlanmagan.'});

  try {
    const request = async action => {
      const r = await fetch('https://socsmm.uz/api/v2', {
        method: 'POST',
        headers: {'Content-Type':'application/x-www-form-urlencoded'},
        body: new URLSearchParams({key, action}),
        signal: AbortSignal.timeout(10000)
      });
      if (!r.ok) throw new Error('Provider unavailable');
      return r.json();
    };

    const [items, account] = await Promise.all([
      request('services'), request('balance')
    ]);

    if (!Array.isArray(items) ||
        String(account?.currency || '').toUpperCase() !== 'UZS')
      throw new Error('Invalid provider response or currency');

    const services = items.flatMap(s => {
      const id = Number(s.service), rate = Number(s.rate);
      const min = Number(s.min), max = Number(s.max);

      if (!Number.isSafeInteger(id) || id < 1 ||
          !Number.isFinite(rate) || rate < 0 ||
          !Number.isSafeInteger(min) || !Number.isSafeInteger(max) ||
          min < 0 || max < min) return [];

      const type = String(s.type || '').slice(0, 80);
      return [{
        id,
        name: String(s.name || '').slice(0, 240),
        category: String(s.category || 'Boshqa').slice(0, 160),
        type, min, max,
        price: Math.ceil(rate * 1.2 * 100 - 1e-8) / 100,
        priceUnit: type.toLowerCase() === 'package' ? 'package' :
          ['default','custom comments','poll'].includes(type.toLowerCase())
            ? '1000' : 'unknown'
      }];
    });

    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
    return res.status(200).json({services});
  } catch (_) {
    return res.status(502).json({
      error:'SMM xizmatlarini hozir yuklab bo‘lmadi.'
    });
  }
};

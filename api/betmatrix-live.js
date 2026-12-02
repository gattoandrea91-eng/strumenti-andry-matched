const { createHash, timingSafeEqual } = require('node:crypto');
const { validateSnapshot, joinLiveMatches } = require('../lib/betfair-live');

function authenticated(req, expected) {
  const header = req.headers.authorization;
  const digest = value => createHash('sha256').update(value).digest();
  return typeof header === 'string' && timingSafeEqual(digest(header), digest('Bearer ' + expected));
}

async function storeRequest(path, options = {}) {
  const url = process.env.SUPABASE_URL || 'https://aihwrkqfzhwedqdbxbxh.supabase.co';
  const key = process.env.SOCCERTREND_SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw Error('Store not configured');
  const response = await fetch(url + '/rest/v1/' + path, {
    ...options,
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(4500)
  });
  if (!response.ok) throw Error('Store request failed');
  return options.method === 'POST' ? null : response.json();
}

function loadFootball(req) {
  return new Promise((resolve, reject) => {
    const adapter = {
      setHeader() {},
      status(code) { this.code = code; return this; },
      json(body) { resolve({ status: this.code || 200, body }); }
    };
    Promise.resolve(require('./footballfree')({ headers: req.headers, query: {} }, adapter)).catch(reject);
  });
}

module.exports = async function betmatrixLive(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const key = process.env.BETMATRIX_LIVE_PUSH_SECRET;

  if (req.method === 'POST') {
    if (!key) return res.status(503).json({ success: false });
    if (!authenticated(req, key)) return res.status(401).json({ success: false });
    const data = validateSnapshot(req.body);
    if (!data) return res.status(400).json({ success: false });
    try {
      await storeRequest('rpc/betmatrix_write_live_snapshot', { method: 'POST', body: JSON.stringify({ snapshot: data }) });
      return res.status(200).json({ success: true });
    } catch {
      return res.status(503).json({ success: false });
    }
  }

  if (req.method !== 'GET') return res.status(405).json({ success: false });
  const [football, betfair] = await Promise.all([
    loadFootball(req).catch(() => ({ status: 503, body: { success: false, error: 'Calendario non disponibile' } })),
    key ? storeRequest('betmatrix_live_snapshot?id=eq.1&select=payload')
      .then(rows => validateSnapshot(rows[0]?.payload)).catch(() => null) : null
  ]);
  if (!betfair) return res.status(football.status).json(football.body);
  const liveMatches = joinLiveMatches(betfair, football.body?.liveMatches || []);
  return res.status(200).json({ success: true, provider: betfair.provider, observedAt: betfair.observedAt,
    atLimit: betfair.atLimit, liveCount: liveMatches.length, liveMatches });
};

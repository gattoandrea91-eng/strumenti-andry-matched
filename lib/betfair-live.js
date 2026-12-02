const MAX_AGE_MS = 180000;

function validateSnapshot(payload, now = Date.now()) {
  const at = Date.parse(payload?.observedAt);
  if (payload?.provider !== 'BETFAIR_EXCHANGE' || !(at >= now - MAX_AGE_MS && at <= now + 15000) ||
      !Array.isArray(payload.liveMatches) || payload.liveMatches.length > 100) return null;
  const ids = new Set();
  const liveMatches = [];
  for (const row of payload.liveMatches) {
    if (typeof row?.eventId !== 'string' || !/^\d{1,20}$/.test(row.eventId) || ids.has(row.eventId) ||
        typeof row.name !== 'string' || !row.name.trim() || row.name.length > 250 ||
        (row.competition != null && (typeof row.competition !== 'string' || row.competition.length > 150))) return null;
    ids.add(row.eventId);
    liveMatches.push({ eventId: row.eventId, name: row.name.trim(),
      competition: row.competition?.trim() || '', scheduledAt: Number.isFinite(Date.parse(row.scheduledAt))
        ? new Date(row.scheduledAt).toISOString() : null });
  }
  return { provider: payload.provider, observedAt: new Date(at).toISOString(), atLimit: payload.atLimit === true, liveMatches };
}

const teamKey = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^a-z0-9]/g, '');

function joinLiveMatches(snapshot, statsMatches) {
  const proposed = snapshot.liveMatches.map(event => {
    const teams = event.name.split(/\s+(?:v|vs\.?)\s+/i);
    const [home, away] = teams;
    const time = Date.parse(event.scheduledAt);
    const possible = teams.length === 2 && teamKey(home) && teamKey(away) && Number.isFinite(time)
      ? statsMatches.filter(row => Math.abs(Date.parse(row.utcTime) - time) <= 45 * 60000 &&
        [row.home, ...(row.homeAliases || [])].some(name => teamKey(name) === teamKey(home)) &&
        [row.away, ...(row.awayAliases || [])].some(name => teamKey(name) === teamKey(away)))
      : [];
    return { event, home, away, stats: possible.length === 1 ? possible[0] : null };
  });
  const uses = new Map();
  for (const { stats } of proposed) {
    if (stats) uses.set(stats.matchId, (uses.get(stats.matchId) || 0) + 1);
  }
  return proposed.map(({ event, home, away, stats }) => {
    const linked = stats && uses.get(stats.matchId) === 1;
    return {
      ...(linked ? stats : {
        matchId: 'betfair:' + event.eventId, home: away ? home : event.name, away: away || '',
        homeGoals: null, awayGoals: null, minute: '', started: true, finished: false,
        utcTime: event.scheduledAt, reason: 'LIVE Betfair'
      }),
      league: event.competition || (linked ? stats.league : ''),
      betfairEventId: event.eventId, statsLinked: Boolean(linked)
    };
  });
}

module.exports = { validateSnapshot, joinLiveMatches };

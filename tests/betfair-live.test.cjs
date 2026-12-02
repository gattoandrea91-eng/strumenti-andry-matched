const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const live = require('../lib/betfair-live');

const scheduledAt = '2026-12-02T15:00:00Z';
const now = Date.parse('2026-12-02T15:10:00Z');
const fixture = { matchId: 'espn:all:18', home: 'Kocaelispor', away: 'Serik Spor', utcTime: scheduledAt,
  minute: 10, homeGoals: 1, awayGoals: 0 };
const snapshot = { provider: 'BETFAIR_EXCHANGE', observedAt: new Date(now).toISOString(),
  liveMatches: [{ eventId: '1', name: 'Kocaelispor v Serik Spor', scheduledAt },
    { eventId: '2', name: 'Qarabağ v Sumqayit', competition: 'Coppa', scheduledAt }] };

test('links only a unique fixture and keeps Betfair-only matches with no invented score', () => {
  const validated = live.validateSnapshot(snapshot, now);
  const [linked, missing] = live.joinLiveMatches(validated, [fixture]);
  assert.equal(linked.matchId, fixture.matchId);
  assert.equal(linked.homeGoals, 1);
  assert.equal(missing.matchId, 'betfair:2');
  assert.equal(missing.homeGoals, null);
  assert.equal(missing.minute, '');
  assert.equal(missing.statsLinked, false);
  assert.equal(live.joinLiveMatches(validated, [fixture, { ...fixture, matchId: 'other' }])[0].statsLinked, false);
  assert.equal(live.joinLiveMatches(validated, [{ ...fixture, home: fixture.away, away: fixture.home }])[0].statsLinked, false);
  assert.equal(live.joinLiveMatches(validated, [{ ...fixture, utcTime: '2026-12-02T17:00:00Z' }])[0].statsLinked, false);
});

test('rejects stale, future and duplicate snapshots', () => {
  assert.equal(live.validateSnapshot(snapshot, now + 181000), null);
  assert.equal(live.validateSnapshot(snapshot, now - 16000), null);
  assert.equal(live.validateSnapshot({ ...snapshot, liveMatches: [snapshot.liveMatches[0], snapshot.liveMatches[0]] }, now), null);
});

test('requires a separate publishing secret and falls back on a stale snapshot', async () => {
  const calls = [];
  const sandbox = { module: { exports: {} }, Date, AbortSignal,
    process: { env: { BETMATRIX_LIVE_PUSH_SECRET: 'mock-push', SOCCERTREND_SUPABASE_SECRET_KEY: 'mock-store' } },
    require(name) {
      if (name === './footballfree') return (req, res) => res.status(200).json({ success: true, liveMatches: [fixture] });
      if (name === '../lib/betfair-live') return live;
      return require(name);
    },
    fetch(url, options) {
      calls.push({ url, options });
      return options.method === 'POST' ? new Response(null, { status: 204 }) : Response.json([{ payload: snapshot }]);
    }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../api/betmatrix-live'), 'utf8'), sandbox);
  const request = async (method, authorization, body) => {
    const res = { setHeader() {}, status(code) { this.code = code; return this; }, json(value) { this.value = value; return this; } };
    return sandbox.module.exports({ method, headers: { authorization }, body }, res);
  };
  assert.equal((await request('POST', 'Bearer wrong', snapshot)).code, 401);
  assert.equal(calls.length, 0);
  assert.equal((await request('POST', 'Bearer mock-push', snapshot)).code, 400);
  const fresh = { ...snapshot, observedAt: new Date().toISOString() };
  assert.equal((await request('POST', 'Bearer mock-push', fresh)).code, 200);
  assert.match(calls[0].url, /rpc\/betmatrix_write_live_snapshot$/);
  assert.equal((await request('GET')).value.liveMatches[0].matchId, fixture.matchId);
});

test('the dashboard uses the combined list and parses as JavaScript', () => {
  const code = fs.readFileSync(require.resolve('../soccertrend-pro.html'), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(code));
  assert.match(code, /fetch\('\/api\/betmatrix-live'/);
  assert.match(code, /selectedMatch\.statsLinked===false/);
});

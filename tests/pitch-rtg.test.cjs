const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const endpointPath = require.resolve('../api/footballfree');

const id = '401936406';
const matchId = 'espn:all:' + id;
const kickoff = '2026-12-01T20:00:00Z';
const fixture = { id: 'm_Ab12C3', time_utc: kickoff,
  home_team: { name: 'Extremadura', id: '1' }, away_team: { name: 'Real Betis', id: '2' } };
const event = { id, date: kickoff, competitions: [{ competitors: [
  { homeAway: 'home', score: '0', team: { displayName: 'CD Extremadura', shortDisplayName: 'Extremadura' } },
  { homeAway: 'away', score: '0', team: { displayName: 'Real Betis' } }
], status: { displayClock: "45'+3'", type: { state: 'in' } } }] };
const items = [
  ['total_shots', '11', '7'], ['shots_on_target', '5', '3'], ['corners', '3', '2'],
  ['BallPossession', '59%', '41%'], ['big_chance', '1', '0'], ['touches_opp_box', '18', '10']
].map(([key, home, away]) => ({ key, home, away }));

function mockFeeds(t, { fixtures = [fixture], stats = items, live = { live: true, stale: false, age_seconds: 10 } } = {}) {
  delete require.cache[endpointPath];
  const keys = ['PITCHAPI_KEY', 'SOCCERTREND_SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const values = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, index) => values[index] === undefined ? delete process.env[key] : process.env[key] = values[index]));
  process.env.PITCHAPI_KEY = 'test-key';
  for (const key of keys.slice(1)) delete process.env[key];
  return t.mock.method(globalThis, 'fetch', input => {
    const url = new URL(input);
    if (url.hostname === 'site.api.espn.com') {
      return Response.json(url.pathname.endsWith('/scoreboard') ? { events: [event] } : {});
    }
    assert.equal(url.hostname, 'api.pitchapi.dev');
    if (url.pathname.startsWith('/v1/date/')) return Response.json({ data: { matches: fixtures } });
    if (url.pathname.endsWith('/live')) return Response.json({ data: live });
    if (url.pathname.endsWith('/stats')) return Response.json({ data: { periods: [{ period: 'All', groups: [{ items: stats }] }] } });
    if (url.pathname.endsWith('/momentum')) return Response.json({ data: { points: [{ minute: 47, value: null }, { minute: 48, value: 0 }] } });
    return Response.json({ data: {} });
  });
}
function request() {
  return require(endpointPath)({ query: { matchId, liveMinute: '40' } }, { status(code) { this.code = code; return this; }, json(body) { return { code: this.code, body }; } });
}

test('verified ESPN alias matches the correct PitchAPI fixture and fills missing team stats', async t => {
  mockFeeds(t);
  const { code, body } = await request();
  assert.equal(code, 200);
  assert.equal(body.bridgeMatchId, fixture.id);
  assert.equal(body.minute, 48);
  assert.deepEqual(body.stats.bigChances, { home: 1, away: 0, total: 1, available: true });
  assert.equal(body.stats.touchesBox.total, 28);
  assert.equal(body.stats.possession.total, 100);
  assert.deepEqual(body.momentum.history, [{ minute: 48, value: 0 }]);
  assert.equal(body.signalEligible, false);
  const html = fs.readFileSync(require.resolve('../soccertrend-pro.html'), 'utf8');
  const source = html.match(/<script>([\s\S]*?)<\/script>/)[1].split("$('refreshBtn').onclick")[0];
  const nodes = new Map(), charts = [];
  const context = vm.createContext({ body, charts, document: { getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, { style: {}, classList: { toggle() {} } });
    return nodes.get(id);
  } }, localStorage: { getItem() { return null; }, setItem() {} } });
  vm.runInContext(source + `
    renderRtgChart = points => charts.push(points);
    renderMomentum = () => {};
    selectedId = body.matchId;
    selectedMatch = {matchId:selectedId,home:'CD Extremadura',away:'Real Betis'};
    detail = body;
    renderDetail();
  `, context);
  assert.equal(nodes.get('rtg').textContent, '80.7');
  assert.match(nodes.get('touchesVal').innerHTML, /18/);
  assert.equal(charts.at(-1)[0].minute, 48);
});

test('rejects ambiguous fixtures with the same names, home-away and kickoff', async t => {
  mockFeeds(t, { fixtures: [fixture, { ...fixture, id: 'm_Ab12C4' }] });
  const { body } = await request();
  assert.equal(body.bridgeLive, false);
  assert.equal(body.stats.touchesBox, undefined);
});

test('rejects stale provider results', async t => {
  mockFeeds(t, { live: { live: true, stale: true, age_seconds: 10 } });
  const { body } = await request();
  assert.equal(body.bridgeLive, false);
  assert.equal(body.stats.bigChances, undefined);
});

test('blank big chances stays missing while a genuine zero is accepted', async t => {
  mockFeeds(t, { stats: items.map(x => x.key==='big_chance' ? { ...x, home: ' ' } : x) });
  const { body } = await request();
  assert.equal(body.stats.bigChances, undefined);
  assert.equal(body.stats.touchesBox.home, 18);
});

test('uses fresh live stats even if the stored stats endpoint has no coverage', async t => {
  const mock = mockFeeds(t, { stats: [], live: { match_id: fixture.id, live: true, stale: false, age_seconds: 10, stats: items } });
  const { body } = await request();
  assert.equal(body.stats.touchesBox.home, 18);
  assert.equal(body.stats.bigChances.away, 0);
  assert.equal(mock.mock.calls.some(call => new URL(call.arguments[0]).pathname.endsWith('/stats')), false);
});

test('rejects a live snapshot from another fixture', async t => {
  mockFeeds(t, { live: { match_id: 'm_Ab12C4', live: true, stale: false, age_seconds: 1, stats: items } });
  const { body } = await request();
  assert.equal(body.bridgeLive, false);
});

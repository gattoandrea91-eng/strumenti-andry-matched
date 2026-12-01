const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const football = require('../api/footballfree');
const scanner = require('../api/telegram-signals');
const { espnThreshold, evaluateEspnScore } = require('../lib/espn-over-score');

const id = '401936406';
const matchId = 'espn:all:' + id;
const team = (homeAway, id, displayName, score) => ({ homeAway, team: { id, displayName }, score });
const competitors = [team('home', '3', 'Extremadura', '1'), team('away', '4', 'Betis', '1')];
const status = (displayClock = "63'", state = 'in', name = 'STATUS_SECOND_HALF') => ({ displayClock, type: { state, name } });
const competition = { id, competitors, status: status() };
const box = (teamId, values) => ({
  team: { id: teamId },
  statistics: ['totalShots', 'shotsOnTarget', 'wonCorners', 'possessionPct'].map((name, i) => ({ name, displayValue: values[i] }))
});
function summary(changes = {}) {
  return {
    header: { id, league: { slug: 'esp.copa_del_rey' }, competitions: [{ ...competition, ...changes }] },
    boxscore: { teams: [box('4', ['17', '5', '4', '66.3']), box('3', ['8', '1', '2', '33,7%'])] }
  };
}
function scoreboard(events) {
  return {
    leagues: [{ slug: 'esp.copa_del_rey', name: 'Copa del Rey' }],
    events: events || [{
      id, competitions: [competition],
      links: [{ rel: ['team-stats'], href: 'https://www.espn.com/soccer/team-stats/_/gameId/' + id + '/league/esp.copa_del_rey' }]
    }]
  };
}
function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}
function env(t, key, value) {
  const prior = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  t.after(() => prior === undefined ? delete process.env[key] : process.env[key] = prior);
}
function feedMock(detail = summary(), board = scoreboard()) {
  return input => {
    const url = new URL(input);
    if (url.hostname === 'www.fotmob.com') return new Response('', { status: 401 });
    assert.equal(url.hostname, 'site.api.espn.com');
    if (url.pathname.endsWith('/scoreboard')) return Response.json(board);
    assert.equal(url.searchParams.get('event'), id);
    return Response.json(detail);
  };
}
async function request(handler, query, options) {
  return handler({ headers: { host: 'local.test' }, method: 'GET', query, ...options }, response());
}

test('FotMob 401 falls back without changing ESPN IDs and parses stoppage time', async t => {
  const board = scoreboard();
  board.events[0].competitions = [{ ...competition, status: status("90'+6'") }];
  t.mock.method(globalThis, 'fetch', feedMock(summary(), board));
  const result = await request(football, {});
  assert.equal(result.code, 200);
  assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal(result.body.liveMatches[0].matchId, matchId);
  assert.equal(result.body.liveMatches[0].league, 'Copa del Rey');
  assert.equal(result.body.liveMatches[0].minute, '96');
});

test('detail uses authoritative minute, score and team IDs with ESPN statistic names', async t => {
  env(t, 'SOCCERTREND_ESPN_THRESHOLD', '87');
  t.mock.method(globalThis, 'fetch', feedMock());
  const { body } = await request(football, { matchId, liveMinute: '30' });
  assert.equal(body.minute, 63);
  assert.deepEqual([body.homeGoals, body.awayGoals], [1, 1]);
  assert.deepEqual(body.stats.totalShots, { home: 8, away: 17, total: 25, available: true });
  assert.deepEqual(body.stats.shotsOnTarget, { home: 1, away: 5, total: 6, available: true });
  assert.deepEqual(body.stats.corners, { home: 2, away: 4, total: 6, available: true });
  assert.deepEqual(body.stats.possession, { home: 33.7, away: 66.3, total: 100, available: true });
  assert.equal(body.statsAvailable.touchesBox, false);
  assert.equal(body.statsAvailable.bigChances, false);
  assert.equal(body.recent15, null);
  assert.equal(body.hasMomentum, false);
  assert.equal(body.overScore.score, 87);
  assert.equal(body.overScore.eligible, true);
});

test('missing, zero and wrong-team values remain distinct', async t => {
  const data = summary({ competitors: [team('home', '3', 'Extremadura', ''), competitors[1]] });
  data.boxscore.teams[0].team.id = 'foreign';
  data.boxscore.teams[1].statistics[0].displayValue = ' ';
  data.boxscore.teams[1].statistics[1].displayValue = '0';
  data.boxscore.teams[1].statistics[2].displayValue = '-2';
  t.mock.method(globalThis, 'fetch', feedMock(data));
  const { body } = await request(football, { matchId });
  assert.equal(body.homeGoals, null);
  assert.deepEqual(body.stats.shotsOnTarget, { home: 0, away: null, total: null, available: false });
  assert.equal(body.stats.totalShots.home, null);
  assert.equal(body.stats.corners.home, null);
  assert.equal(body.overScore.reason, 'insufficient_verified_live_stats');
});

test('incorrect summary event ID is rejected', async t => {
  const data = summary();
  data.header.id = '999';
  t.mock.method(globalThis, 'fetch', feedMock(data));
  assert.equal((await request(football, { matchId })).code, 503);
});

test('cutoff equality, monitoring and live bounds', async t => {
  t.mock.method(globalThis, 'fetch', feedMock());
  const { body } = await request(football, { matchId });
  const input = { ...body, live: true };
  for (const bad of [undefined, '', 'abc', '84.5', '0', '101']) assert.equal(espnThreshold(bad), null);
  assert.equal(evaluateEspnScore(input, 87).eligible, true);
  assert.equal(evaluateEspnScore(input, 88).eligible, false);
  assert.equal(evaluateEspnScore(input, null).reason, 'espn_monitoring');
  for (const minute of [29, 84]) assert.equal(evaluateEspnScore({ ...input, minute }, 80).score, null);
  for (const minute of [30, 83]) assert.ok(Number.isInteger(evaluateEspnScore({ ...input, minute }, 80).score));
  assert.equal(evaluateEspnScore({ ...input, live: false }, 80).score, null);
  assert.equal(evaluateEspnScore({ ...input, homeGoals: null }, 80).score, null);
});

test('dry run ignores write and Telegram actions, and checks duplicate candidates once', async t => {
  env(t, 'VERCEL_ENV', 'preview');
  env(t, 'SOCCERTREND_ESPN_THRESHOLD', '84');
  const board = scoreboard();
  board.events.push(board.events[0]);
  const mock = t.mock.method(globalThis, 'fetch', feedMock(summary(), board));
  const result = await request(scanner, { dryRun: '1', test: '1', reportDay: '2026-11-27' });
  assert.equal(result.body.mode, 'DRY_RUN');
  assert.equal(result.body.candidates, 1);
  assert.equal(result.body.qualified, 1);
  assert.equal(mock.mock.calls.length, 3);
  assert.equal((await request(scanner, { test: '1' })).code, 403);
});

test('scanner queues with no Telegram send, and database uniqueness absorbs repeat claims', async t => {
  env(t, 'VERCEL_ENV', 'production');
  env(t, 'SOCCERTREND_ESPN_THRESHOLD', '84');
  env(t, 'SOCCERTREND_SUPABASE_SECRET_KEY', 'mock-only');
  env(t, 'SUPABASE_URL', 'https://db.test');
  const provider = feedMock();
  let inserts = 0;
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname !== 'db.test') return provider(input);
    if (options?.method === 'POST') {
      inserts++;
      const row = JSON.parse(options.body);
      assert.equal(row.match_id, matchId);
      assert.equal(row.message_id, null);
      assert.equal(row.market, 'Over 2.5');
      assert.equal('touches' in row || 'big_chances' in row, false);
      return inserts === 1 ? Response.json([row]) : Response.json({ code: '23505' }, { status: 409 });
    }
    if (options?.method === 'DELETE') return new Response(null, { status: 204 });
    // Ignore the database state in the scanner read to simulate a competing claim.
    if (url.searchParams.get('match_id')?.startsWith('eq.DAILY_REPORT_')) return Response.json([{ score: 0 }]);
    return Response.json([]);
  });
  const first = await request(scanner, {});
  assert.equal(first.code, 200);
  assert.deepEqual(first.body.alerts.map(x => [x.queued, x.telegramSent]), [[true, false]]);
  const second = await request(scanner, {});
  assert.equal(second.code, 200);
  assert.equal(second.body.alerts.length, 0);
  assert.equal(inserts, 2);
});

function enhancerWithTestAuth() {
  // Replace only the stored digest in the test instance. The real credential stays unused.
  const source = fs.readFileSync(require.resolve('../api/soccertrend-betfair-enhancer'), 'utf8');
  const digest = crypto.createHash('sha256').update('mock-only').digest('hex');
  const sandbox = { require, module: { exports: {} }, Buffer, process, fetch: globalThis.fetch };
  vm.runInNewContext(source.replace(/(const ENHANCER_KEY_SHA256=)'[^']+'/,
    "$1'" + digest + "'"), sandbox);
  return sandbox.module.exports;
}

test('enhancer sends once at a valid quote and records the Telegram confirmation', async t => {
  env(t, 'VERCEL_ENV', 'production');
  env(t, 'TELEGRAM_BOT_TOKEN', 'mock-only');
  env(t, 'TELEGRAM_CHAT_ID', 'mock-only');
  env(t, 'SOCCERTREND_SUPABASE_SECRET_KEY', 'mock-only');
  env(t, 'SUPABASE_URL', 'https://db.test');
  const row = { match_id: matchId, message_id: null, home: 'Extremadura', away: 'Betis', start_home_goals: 1,
    start_away_goals: 1, market: 'Over 2.5', signal_minute: 63, score: 87, corners: 6, shots: 25, sot: 6 };
  let valid = false, reserved = false, sent = 0, saved;
  t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'local.test') {
      assert.equal(url.searchParams.get('matchId'), matchId);
      return Response.json({ success: true, matchId, provider: 'ESPN_FALLBACK',
        overScore: { eligible: valid }, homeGoals: 1, awayGoals: 1 });
    }
    if (url.hostname === 'api.telegram.org') {
      assert.ok(url.pathname.endsWith('/sendMessage'));
      const { text } = JSON.parse(options.body);
      assert.match(text, /Modello temporaneo ESPN/);
      assert.doesNotMatch(text, /Big chances|Tocchi in area/);
      sent++;
      return Response.json({ ok: true, result: { message_id: 123 } });
    }
    assert.equal(url.hostname, 'db.test');
    if (options?.method === 'POST') {
      if (reserved) return Response.json({ code: '23505' }, { status: 409 });
      reserved = true;
      return new Response(null, { status: 204 });
    }
    if (options?.method === 'PATCH') {
      saved = JSON.parse(options.body);
      return new Response(null, { status: 204 });
    }
    if (url.searchParams.get('match_id') === 'eq.' + matchId) return Response.json([row]);
    return Response.json([]);
  });
  const handler = enhancerWithTestAuth();
  const entry = quote => request(handler, {}, { method: 'POST', headers: { host: 'local.test', 'x-enhancer-key': 'mock-only' },
    body: { action: 'edit', match_id: matchId, quote } });
  assert.equal((await entry(1.49)).body.entryNow, false);
  assert.equal((await entry(1.50)).code, 409);
  assert.equal(reserved, false);
  valid = true;
  const attempts = await Promise.all([entry(1.50), entry(1.50)]);
  assert.deepEqual(attempts.map(r => r.code).sort(), [200, 409]);
  assert.equal(attempts.find(r => r.code === 200).body.telegramConfirmed, true);
  assert.equal(sent, 1);
  assert.deepEqual(saved, { message_id: 1000000123, score: 870150 });
});

test('frontend ignores a detail response from a previously selected match', async () => {
  const html = fs.readFileSync(require.resolve('../soccertrend-pro.html'), 'utf8');
  const source = html.match(/<script>([\s\S]*?)<\/script>/)[1].split("$('refreshBtn').onclick")[0];
  const pending = new Map(), renders = [], nodes = new Map();
  const context = vm.createContext({
    document: { getElementById(id) { if (!nodes.has(id)) nodes.set(id, {}); return nodes.get(id); } },
    fetch(url) {
      const match = new URL(url, 'https://local.test').searchParams.get('matchId');
      return new Promise(resolve => pending.set(match, resolve));
    },
    renders
  });
  vm.runInContext(source + `
    renderDetail = () => renders.push([selectedId, detail.matchId || null]);
    renderLists = () => {};
    matches = [{matchId:'first'}, {matchId:'second'}];
  `, context);
  const old = vm.runInContext("selectMatch('first')", context);
  const current = vm.runInContext("selectMatch('second')", context);
  pending.get('second')(Response.json({ success: true, matchId: 'second' }));
  await current;
  pending.get('first')(Response.json({ success: true, matchId: 'first' }));
  await old;
  assert.deepEqual(JSON.parse(JSON.stringify(renders)), [['first', null], ['second', null], ['second', 'second']]);
});

test('FotMob shows real big chances, box touches and pressure; missing provider fields stay unavailable', async t => {
  const fullStats = [
    { key: 'total_shots', stats: [8, 12] }, { key: 'ShotsOnTarget', stats: [2, 4] },
    { key: 'corners', stats: [2, 4] }, { key: 'BallPossession', stats: ['35%', '65%'] },
    { key: 'big_chance_missed_title', stats: [5, 6] },
    { key: 'big_chance', stats: [0, 3] }, { key: 'touches_opp_box', stats: [7, 23] }
  ];
  let stats = fullStats;
  let momentum = [{ minute: 50, value: -1.5 }, { minute: 51, value: 0 }, { minute: 52, value: null }];
  t.mock.method(globalThis, 'fetch', input => {
    assert.equal(new URL(input).hostname, 'www.fotmob.com');
    return Response.json({ content: { stats, momentum, shotmap: { shots: [{ min: 53, expectedGoals: .8 }] } } });
  });
  const result = await request(football, { matchId: '123', liveMinute: '53' });
  assert.equal(result.body.stats.bigChances.total, 3);
  assert.equal(result.body.stats.touchesBox.total, 30);
  assert.ok(result.body.rtg > 0);
  assert.equal(result.body.recent15.bigChances, 0);
  assert.deepEqual(result.body.momentum.history, [{ minute: 50, value: -1.5 }, { minute: 51, value: 0 }]);
  assert.equal(result.body.momentum.source, 'FOTMOB');
  stats = fullStats.slice(0, -2);
  momentum = [{ minute: 52, value: null }];
  const incomplete = await request(football, { matchId: '123', liveMinute: '53' });
  assert.equal(incomplete.body.stats.bigChances.home, null);
  assert.equal(incomplete.body.stats.touchesBox.total, null);
  assert.equal(incomplete.body.rtg, null);
  assert.equal(incomplete.body.signalEligible, false);
  assert.equal(incomplete.body.hasMomentum, false);
});

test('visible cards and a distinct ESPN chart retain one measured score per minute', async t => {
  t.mock.method(globalThis, 'fetch', feedMock());
  const { body } = await request(football, { matchId });
  const html = fs.readFileSync(require.resolve('../soccertrend-pro.html'), 'utf8');
  assert.match(html, /class="metric"><div class="metricLabel">Tocchi area/);
  assert.match(html, /class="metric"><div class="metricLabel">Big chances/);
  const source = html.match(/<script>([\s\S]*?)<\/script>/)[1].split("$('refreshBtn').onclick")[0];
  const nodes = new Map(), storage = new Map(), charts = [];
  const context = vm.createContext({
    detailData: body, charts,
    document: { getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, { style: {}, classList: { toggle() {} } });
      return nodes.get(id);
    } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  });
  vm.runInContext(source + `
    renderRtgChart = (points, scale) => charts.push({points,scale});
    renderMomentum = () => {};
    selectedId = detailData.matchId;
    selectedMatch = {matchId:selectedId,home:'Extremadura',away:'Betis'};
    detail = detailData;
    renderDetail();
    detail = {...detail,overScore:{...detail.overScore,score:86}};
    renderDetail();
    detail = {...detail,minute:64,overScore:{...detail.overScore,score:85}};
    renderDetail();
  `, context);
  assert.equal(nodes.get('rtgChartTitle').textContent, 'OVER SCORE PROVVISORIO — ANDAMENTO');
  assert.match(nodes.get('touchesVal').innerHTML, /N\/D/);
  assert.match(nodes.get('bigVal').innerHTML, /N\/D/);
  assert.deepEqual(JSON.parse(JSON.stringify(charts.at(-1).points.map(p => [p.minute, p.rtg]))), [[63, 86], [64, 85]]);
  assert.equal(charts.at(-1).scale, 100);
  assert.equal(storage.size, 1);
});

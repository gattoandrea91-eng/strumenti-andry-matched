const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const scanner = require('../api/telegram-signals');
const { pitchRecent15, isMatchRow, compatibleRecent15 } = require('../lib/soccertrend-signal');
const id = 'espn:all:401936053';
const match = { matchId: id, started: true, homeGoals: 1, awayGoals: 0, home: 'Home', away: 'Away', minute: '60' };
const pair = (home, away) => ({ home, away, total: home + away, available: true });
const stats = {
  totalShots: pair(15, 13), shotsOnTarget: pair(7, 5), corners: pair(5, 5),
  touchesBox: pair(12, 9), bigChances: pair(0, 1), possession: pair(55, 45)
};
const shot = (id, minute, isOnTarget) => ({ id, minute, isOnTarget });
const supplemental = { clock: { minute: 60, added: 0, period: '2H' }, homeGoals: 1, awayGoals: 0,
  shotmap: { shots: [shot('a', 45, true), shot('b', 46, false), shot('c', 50, true), shot('c', 50, true), shot('d', 59, false), shot('e', 60, true), shot('f', 61, true)] } };
const recent = pitchRecent15(match, supplemental, stats, 60);

function res() {
  return { setHeader() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
}
function env(t, key, value) {
  const prior = process.env[key];
  process.env[key] = value;
  t.after(() => prior === undefined ? delete process.env[key] : process.env[key] = prior);
}

test('recent window excludes out-of-window and duplicate shots and requires fresh matching data', () => {
  assert.deepEqual([recent.shots, recent.shotsOnTarget, recent.bigChances], [4, 2, null]);
  assert.equal(pitchRecent15(match, supplemental, { ...stats, touchesBox: null }, 60), null);
  assert.equal(pitchRecent15(match, { ...supplemental, clock: { ...supplemental.clock, period: 'HT' } }, stats, 60), null);
  assert.equal(pitchRecent15(match, { ...supplemental, awayGoals: 1 }, stats, 60), null);
  assert.equal(pitchRecent15(match, { ...supplemental, shotmap: null }, stats, 60), null);
  assert.equal(isMatchRow({ match_id: id, created_at: '2026-11-25T01:00:00Z' }), false);
  assert.equal(isMatchRow({ match_id: id, created_at: '2026-12-01T01:00:00Z' }), true);
});

test('dry run qualifies a measured ESPN signal and rejects a scoreboard mismatch without side effects', async t => {
  env(t, 'VERCEL_ENV', 'preview');
  let scoreChanged = false, verified = true, measured = recent;
  const mocked = t.mock.method(globalThis, 'fetch', input => {
    const url = new URL(input);
    assert.equal(url.host, 'local.test');
    assert.equal(url.pathname, '/api/footballfree');
    if (!url.searchParams.has('matchId')) return Response.json({ success: true, liveMatches: [match, match] });
    assert.equal(url.searchParams.get('readOnly'), '1');
    return Response.json({ success: true, matchId: id, minute: 60, signalEligible: verified,
      homeGoals: scoreChanged ? 2 : 1, awayGoals: 0, stats, signalRecent15: measured });
  });
  const call = () => scanner({ query: { dryRun: '1', test: '1' }, headers: { host: 'local.test' } }, res());
  const first = await call();
  assert.equal(first.body.qualified, 1);
  assert.equal(first.body.candidates, 1);
  assert.ok(first.body.checked[0].score >= 84);
  assert.equal(mocked.mock.calls.length, 2);
  verified = false;
  assert.equal((await call()).body.qualified, 0);
  verified = true;
  scoreChanged = true;
  assert.equal((await call()).body.qualified, 0);
  scoreChanged = false;
  measured = { ...recent, shots: 3 };
  assert.equal((await call()).body.checked[0].exclusionReason, 'recent15_pressure_unconfirmed');
});

test('enhancer sends once at a valid quote and records the confirmed message', async t => {
  env(t, 'VERCEL_ENV', 'production');
  env(t, 'TELEGRAM_BOT_TOKEN', 'mock-only');
  env(t, 'TELEGRAM_CHAT_ID', 'mock-only');
  env(t, 'SOCCERTREND_SUPABASE_SECRET_KEY', 'mock-only');
  env(t, 'SUPABASE_URL', 'https://db.test');
  const row = { match_id: id, message_id: null, home: 'Home', away: 'Away', start_home_goals: 1,
    start_away_goals: 0, market: 'Over 1.5', signal_minute: 60, score: 90, corners: 10, touches: 21, big_chances: 1 };
  let valid = false, reserved = false, sent = 0, saved;
  const fetch = (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'local.test') {
      assert.equal(url.searchParams.get('readOnly'), '1');
      return Response.json({ success: true, matchId: id, signalEligible: valid, signalRecent15: { ...recent, method: 'MEASURED_ATTACKING_WINDOW', xg: 0.6, onTarget5: 1 },
        homeGoals: 1, awayGoals: 0 });
    }
    if (url.hostname === 'api.telegram.org') {
      assert.ok(url.pathname.endsWith('/sendMessage'));
      const message = JSON.parse(options.body).text;
      assert.match(message, /4 tiri.*2 in porta/);
      assert.match(message, /xG: <b>0.60/);
      assert.doesNotMatch(message, /Big chances/);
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
    if (url.searchParams.get('match_id') === 'eq.' + id) return Response.json([row]);
    return Response.json([]);
  };
  const path = require.resolve('../api/soccertrend-betfair-enhancer');
  const digest = crypto.createHash('sha256').update('mock-only').digest('hex');
  const source = fs.readFileSync(path, 'utf8').replace(/(const ENHANCER_KEY_SHA256=)'[^']+'/,
    "$1'" + digest + "'");
  const sandbox = { require: createRequire(path), module: { exports: {} }, Buffer, process, fetch };
  vm.runInNewContext(source, sandbox);
  const entry = quote => sandbox.module.exports({
    method: 'POST', headers: { host: 'local.test', 'x-enhancer-key': 'mock-only' },
    body: { action: 'edit', match_id: id, quote }
  }, res());
  assert.equal((await entry(1.49)).body.entryNow, false);
  assert.equal((await entry(1.50)).code, 409);
  assert.equal(reserved, false);
  valid = true;
  const attempts = await Promise.all([entry(1.50), entry(1.50)]);
  assert.deepEqual(attempts.map(r => r.code).sort(), [200, 409]);
  assert.equal(sent, 1);
  assert.deepEqual(saved, { message_id: 1000000123, score: 900150 });
});

test('uses a measured inner window when shot events are absent, without extrapolating', () => {
  const absent = { ...supplemental, shotmap: null };
  const counters = { method: 'ESPN_SNAPSHOT_DELTA', available: true, fromMinute: 47, toMinute: 60,
    shots: 4, shotsOnTarget: 2, corners: 1 };
  const measured = pitchRecent15(match, absent, stats, 60, counters);
  assert.equal(measured.method, 'VERIFIED_COUNTER_WINDOW');
  assert.equal(measured.shots, 4);
  assert.equal(pitchRecent15(match, absent, stats, 60, { ...counters, fromMinute: 44 }), null);
  assert.equal(pitchRecent15(match, absent, stats, 60, { ...counters, toMinute: 59 }), null);
});

test('scheduled scanner queues qualified candidates and returns a complete result', async t => {
  env(t, 'VERCEL_ENV', 'production');
  env(t, 'SOCCERTREND_SUPABASE_SECRET_KEY', 'mock-only');
  env(t, 'SUPABASE_URL', 'https://db.test');
  const rows=[];
  t.mock.method(globalThis,'fetch',(input,options)=>{
    const url=new URL(input);
    if(url.hostname==='local.test'){
      if(!url.searchParams.has('matchId'))return Response.json({success:true,liveMatches:[match],allMatches:[match]});
      return Response.json({success:true,matchId:id,minute:60,signalEligible:true,homeGoals:1,awayGoals:0,stats,signalRecent15:recent});
    }
    assert.equal(url.hostname,'db.test');
    if(options?.method==='POST'){
      const row=JSON.parse(options.body);
      rows.push(row);
      return Response.json([row]);
    }
    if(options?.method==='DELETE')return new Response(null,{status:204});
    if(url.searchParams.get('match_id')?.startsWith('eq.DAILY_REPORT_'))return Response.json([{score:0}]);
    if(url.searchParams.has('or'))return Response.json(rows);
    return Response.json([]);
  });
  const result=await scanner({query:{},headers:{host:'local.test'}},res());
  assert.equal(result.code,200);
  assert.equal(result.body.qualified,1);
  assert.deepEqual(result.body.alerts.map(x=>[x.id,x.queued,x.telegramSent]),[[id,true,false]]);
  assert.equal(rows[0].touches,21);
  const next=await scanner({query:{},headers:{host:'local.test'}},res());
  assert.equal(next.body.alerts.length,0);
  assert.equal(rows.length,1);
});

test('the legacy VPS field receives measured shots and only matched big-chance counts', () => {
  const now=Date.UTC(2026,11,2,12);
  const old={method:'ESPN_SNAPSHOT_DELTA',fromMinute:45,toMinute:60,shots:2,shotsOnTarget:1};
  const baseline={minute:45,at:now-15*60000,bigChances:[0,0]};
  assert.equal(compatibleRecent15(recent,old,stats,[],now).shots,4);
  assert.equal(compatibleRecent15(recent,old,stats,[baseline],now).bigChances,1);
  assert.equal(compatibleRecent15(recent,old,stats,[{...baseline,bigChances:[0,2]}],now).bigChances,null);
  assert.equal(compatibleRecent15(null,old,stats,[baseline],now),old);
});

test('fallback scores measured attacking data and retains the pressure gate', async t => {
  const { fallbackRecent15, attackingBonus } = require('../lib/soccertrend-signal');
  const partial = { ...stats, totalShots: pair(9, 8), shotsOnTarget: pair(3, 3), corners: pair(4, 3),
    touchesBox: null, bigChances: null };
  const counters = { method: 'ESPN_SNAPSHOT_DELTA', available: true, fromMinute: 47, toMinute: 60,
    shots: 4, shotsOnTarget: 2, corners: 2 };
  const values = { recentXg: { ...pair(0.65, 0.1), minutes: 13 }, recentOnTarget: pair(1, 0),
    recentInsideBox: pair(2, 1) };
  assert.equal(fallbackRecent15(match, stats, 60, counters, values), null);
  assert.equal(fallbackRecent15({ ...match, finished: true }, partial, 60, counters, values), null);
  assert.equal(fallbackRecent15(match, partial, 60, { ...counters, toMinute: 59 }, values), null);
  assert.equal(attackingBonus(fallbackRecent15(match, partial, 60, counters, values)), 10);
  let window = fallbackRecent15(match, partial, 60, counters, {});
  assert.equal(window.xg, null);
  assert.equal(attackingBonus(window), 0);
  env(t, 'VERCEL_ENV', 'preview');
  t.mock.method(globalThis, 'fetch', input => {
    const url = new URL(input);
    assert.equal(url.host, 'local.test');
    if (!url.searchParams.has('matchId')) return Response.json({ success: true, liveMatches: [match, match] });
    assert.equal(url.searchParams.get('readOnly'), '1');
    return Response.json({ success: true, matchId: id, minute: 60, signalEligible: true,
      homeGoals: 1, awayGoals: 0, stats: partial, signalRecent15: window });
  });
  const call = () => scanner({ query: { dryRun: '1' }, headers: { host: 'local.test' } }, res());
  assert.equal((await call()).body.checked[0].exclusionReason, 'score_below_84');
  window = fallbackRecent15(match, partial, 60, counters, values);
  const result = await call();
  assert.equal(result.body.qualified, 1);
  assert.equal(result.body.checked[0].attackingBonus, 10);
  assert.equal(result.body.checked[0].recentMethod, 'MEASURED_ATTACKING_WINDOW');
  window = { ...window, shotsOnTarget: 1 };
  assert.equal((await call()).body.checked[0].exclusionReason, 'recent15_pressure_unconfirmed');
});

test('a Live Football API-only match qualifies with a verified fifteen-minute window', async t => {
  const matchId='lfa:930001';
  const window={method:'LFA_SNAPSHOT_DELTA',available:true,fromMinute:45,toMinute:60,shots:6,shotsOnTarget:3,corners:2};
  let detail={matchId,provider:'LIVE_FOOTBALL_API',live:true,resultVerified:true,minute:60,
    homeGoals:1,awayGoals:0,stats,recent15:window};
  env(t,'VERCEL_ENV','preview');
  t.mock.method(globalThis,'fetch',input=>{
    const url=new URL(input);
    assert.equal(url.host,'local.test');
    assert.equal(url.searchParams.get('liveFeed'),'1');
    if(!url.searchParams.has('matchId'))return Response.json({success:true,liveMatches:[{...match,matchId}]});
    assert.equal(url.searchParams.get('readOnly'),'1');
    return Response.json({success:true,...detail});
  });
  const call=()=>scanner({ query:{dryRun:'1'},headers:{host:'local.test'} },res());
  assert.equal((await call()).body.qualified,1);
  detail={...detail,homeGoals:2};
  assert.equal((await call()).body.qualified,0);
  detail={...detail,homeGoals:1,recent15:null};
  assert.equal((await call()).body.qualified,0);
});

test('enhancer sends a Live Football API signal once at valid quote', async t => {
  env(t, 'VERCEL_ENV', 'production');
  env(t, 'TELEGRAM_BOT_TOKEN', 'mock-only');
  env(t, 'TELEGRAM_CHAT_ID', 'mock-only');
  env(t, 'SOCCERTREND_SUPABASE_SECRET_KEY', 'mock-only');
  env(t, 'SUPABASE_URL', 'https://db.test');
  const id='lfa:930001';
  const row = { match_id: id, message_id: null, home: 'Home', away: 'Away', start_home_goals: 1,
    start_away_goals: 0, market: 'Over 1.5', signal_minute: 60, score: 90, corners: 10, touches: 21, big_chances: 1 };
  let valid = false, reserved = false, sent = 0, saved;
  const fetch = (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'local.test') {
      assert.equal(url.searchParams.get('readOnly'), '1');
      assert.equal(url.searchParams.get('liveFeed'), '1');
      return Response.json({ success: true, matchId: id, provider:'LIVE_FOOTBALL_API', live:true, resultVerified:valid, minute:60,
        recent15: { ...recent, method:'LFA_SNAPSHOT_DELTA', corners:1, xg:0.6, onTarget5:1 }, homeGoals:1, awayGoals:0 });
    }
    if (url.hostname === 'api.telegram.org') {
      assert.ok(url.pathname.endsWith('/sendMessage'));
      const message = JSON.parse(options.body).text;
      assert.match(message, /4 tiri.*2 in porta/);
      assert.match(message, /xG: <b>0.60/);
      assert.doesNotMatch(message, /Big chances/);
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
    if (url.searchParams.get('match_id') === 'eq.' + id) return Response.json([row]);
    return Response.json([]);
  };
  const path = require.resolve('../api/soccertrend-betfair-enhancer');
  const digest = crypto.createHash('sha256').update('mock-only').digest('hex');
  const source = fs.readFileSync(path, 'utf8').replace(/(const ENHANCER_KEY_SHA256=)'[^']+'/,
    "$1'" + digest + "'");
  const sandbox = { require: createRequire(path), module: { exports: {} }, Buffer, process, fetch };
  vm.runInNewContext(source, sandbox);
  const entry = quote => sandbox.module.exports({
    method: 'POST', headers: { host: 'local.test', 'x-enhancer-key': 'mock-only' },
    body: { action: 'edit', match_id: id, quote }
  }, res());
  assert.equal((await entry(1.49)).body.entryNow, false);
  assert.equal((await entry(1.50)).code, 409);
  assert.equal(reserved, false);
  valid = true;
  const attempts = await Promise.all([entry(1.50), entry(1.50)]);
  assert.deepEqual(attempts.map(r => r.code).sort(), [200, 409]);
  assert.equal(sent, 1);
  assert.deepEqual(saved, { message_id: 1000000123, score: 900150 });
});


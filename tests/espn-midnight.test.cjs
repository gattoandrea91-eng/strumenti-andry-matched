const assert = require('node:assert/strict');
const { test } = require('node:test');
const football = require('../api/footballfree');

test('an active match from the previous UTC scoreboard remains visible and deduplicated', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T00:10:00Z') });
  const event = (id, state = 'in') => ({ id, date: '2026-12-01T23:20Z', competitions: [{
    status: { displayClock: "45'+3'", type: { state } },
    competitors: [
      { homeAway: 'home', team: { name: 'Home' }, score: '0' },
      { homeAway: 'away', team: { name: 'Away' }, score: '0' }
    ]
  }] });
  t.mock.method(globalThis, 'fetch', input => {
    const url = new URL(input);
    if (url.hostname === 'www.fotmob.com') return new Response('', { status: 401 });
    const date = url.searchParams.get('dates');
    const events = date === '20261202' ? [event('10')] : [event('10'), event('11'), event('12', 'post')];
    return Response.json({ events });
  });
  const get = query => football({ query }, { status() { return this; }, json(value) { return value; } });
  const current = await get({});
  assert.deepEqual(current.liveMatches.map(x => x.matchId), ['espn:all:10', 'espn:all:11']);
  assert.equal(current.liveCount, 2);
  assert.equal(current.liveMatches[1].minute, '48');
  assert.deepEqual((await get({ date: '20261202' })).liveMatches.map(x => x.matchId), ['espn:all:10']);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const { attackingStats } = require('../lib/attacking-stats');

const pair = (home, away) => ({ home, away, available: true });
const shots = [
  { id: '1', teamSide: 'home', minute: 20, expectedGoals: 0.1, insideBox: false, blocked: false, onTargetForStats: false },
  { id: '2', teamSide: 'home', minute: 48, expectedGoals: 0.2, insideBox: true, blocked: false, onTargetForStats: true },
  { id: '3', teamSide: 'away', minute: 50, expectedGoals: 0.4, insideBox: true, blocked: true, onTargetForStats: false }
];
const stats = { totalShots: pair(2, 1), shotsOnTarget: pair(1, 0), expectedGoals: pair(0.3, 0.4) };

test('counts measured shots once and uses the right windows', () => {
  const values = attackingStats(stats, { shots: [...shots, shots[2]] }, 51,
    { recent: { cornersByTeam: pair(0, 2), fromMinute: 38, toMinute: 51 } },
    [{ minute: 51, value: -7 }, { minute: 49, value: 10 }]);
  assert.deepEqual(values.recentXg, { ...pair(0.2, 0.4), minutes: 15 });
  assert.deepEqual(values.insideBox, pair(1, 1));
  assert.deepEqual(values.recentOnTarget, pair(1, 0));
  assert.deepEqual(values.blocked, pair(0, 1));
  assert.deepEqual(values.recentCorners, { ...pair(0, 2), minutes: 13 });
  assert.deepEqual(values.precision, pair(50, 0));
  assert.equal(values.momentum, -7);
});

test('rejects incomplete shotmaps and uses measured xG and on-target snapshots', () => {
  const now = Date.now();
  const values = attackingStats(stats, { shots: shots.slice(1) }, 51, {
    points: [{ minute: 38, at: now - 13 * 60000, expectedGoals: [0.3, 0] }],
    onTarget5: pair(1, 0)
  }, [{ minute: 40, value: 7 }], now);
  assert.deepEqual(values.recentXg, { ...pair(0, 0.4), minutes: 13 });
  assert.deepEqual(values.recentOnTarget, pair(1, 0));
  for (const key of ['insideBox', 'blocked', 'recentCorners', 'momentum', 'possession']) assert.equal(values[key], null, key);
});

test('panel retains reported advanced metrics and displays fallback values and missing data', () => {
  const code = fs.readFileSync(require.resolve('../soccertrend-pro.html'), 'utf8')
    .match(/<script>([\s\S]*?)<\/script>/)[1].split("$('refreshBtn').onclick")[0];
  const grid = {};
  const context = vm.createContext({ document: { getElementById: () => grid }, input: {
    stats: { bigChances: pair(0, 2) },
    attackingStats: { recentXg: { ...pair(0, 0.5), minutes: 13 }, precision: pair(0, null) }
  } });
  vm.runInContext(code, context);
  vm.runInContext('renderAttackingStats(input)', context);
  assert.match(grid.innerHTML, /<b>0<\/b><span>Big chances<\/span><b>2<\/b>/);
  assert.match(grid.innerHTML, /<b>0.00<\/b><span>xG ultimi 13′<\/span><b>0.50<\/b>/);
  assert.match(grid.innerHTML, /<b>0%<\/b><span>Precisione dei tiri<\/span><b>N\/D<\/b>/);
  assert.doesNotMatch(grid.innerHTML, /Tocchi in area/);
  context.input.stats.touchesBox = pair(1, 0);
  vm.runInContext('renderAttackingStats(input)', context);
  assert.match(grid.innerHTML, /Tocchi in area/);
  assert.doesNotMatch(grid.innerHTML, /Precisione dei tiri/);
});

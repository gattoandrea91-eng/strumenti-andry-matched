const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function panel() {
  const page = fs.readFileSync(require.resolve('../soccertrend-pro.html'), 'utf8');
  const code = page.match(/<script>([\s\S]*?)<\/script>/)[1].split("$('refreshBtn').onclick")[0];
  const cells = new Map(), byMatch = new Map();
  const context = vm.createContext({ document: { getElementById(id) {
    if (!cells.has(id)) cells.set(id, {});
    return cells.get(id);
  } } });
  vm.runInContext(code, context);
  return { context, cells, render(minute, touchesBox, bigChances, { id = 'espn:all:1', source = 'PITCHAPI', matchId = id } = {}) {
    const pair = values => values ? { home: values[0], away: values[1], available: true } : null;
    const points = byMatch.get(id) || [];
    const data = { matchId, supplementalSource: source, stats: { touchesBox: pair(touchesBox), bigChances: pair(bigChances) },
      advancedHistory: points.map(point => ({ ...point, at: Date.now() - (minute-point.minute)*60000 })) };
    context.args = [id, minute, data];
    vm.runInContext('renderRecentAdvanced(...args)', context);
    if(source==='PITCHAPI'&&matchId===id){
      byMatch.set(id,[...points.filter(point=>point.minute!==minute),{minute,touchesBox,bigChances}]);
    }
    return ['rTouchH', 'rTouchA', 'rBigH', 'rBigA'].map(name => cells.get(name).textContent);
  } };
}

test('displays real per-team deltas and zeros once the 15-minute baseline exists', () => {
  const p = panel();
  assert.deepEqual(p.render(24, [7, 12], [0, 0]), ['N/D', 'N/D', 'N/D', 'N/D']);
  assert.deepEqual(p.render(39, [10, 15], [1, 0]), [3, 3, 1, 0]);
  assert.deepEqual(p.render(39, [11, 15], [1, 0]), [4, 3, 1, 0]);
});

test('rejects short windows, incomplete stats, regressing values and cross-match data', () => {
  const p = panel();
  p.render(24, [7, 12], [0, 1]);
  assert.deepEqual(p.render(35, [10, 15], [1, 2]), ['N/D', 'N/D', 'N/D', 'N/D']);
  assert.deepEqual(p.render(39, [6, 15], null), ['N/D', 3, 'N/D', 'N/D']);
  assert.deepEqual(p.render(39, [10, 15], [1, 2], { matchId: 'espn:all:2' }), ['N/D', 'N/D', 'N/D', 'N/D']);
  assert.deepEqual(p.render(39, [10, 15], [1, 2], { id: 'espn:all:2' }), ['N/D', 'N/D', 'N/D', 'N/D']);
  assert.deepEqual(p.render(39, [10, 15], [1, 2], { source: 'ESPN' }), ['N/D', 'N/D', 'N/D', 'N/D']);
});

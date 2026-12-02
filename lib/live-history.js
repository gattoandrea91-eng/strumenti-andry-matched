function measuredPair(stats, field) {
  const pair = stats?.[field];
  return pair?.available === true && [pair.home, pair.away].every(x => Number.isSafeInteger(x) && x >= 0)
    ? [pair.home, pair.away] : null;
}

function pitchSample(stats) {
  const touchesBox = measuredPair(stats, 'touchesBox');
  const bigChances = measuredPair(stats, 'bigChances');
  const shots = measuredPair(stats, 'totalShots');
  const targets = measuredPair(stats, 'shotsOnTarget');
  const corners = measuredPair(stats, 'corners');
  const { home, away, available } = stats?.possession || {};
  let rtg = null;
  if (touchesBox && bigChances && shots && targets && corners && available &&
      [home, away].every(value => Number.isFinite(value) && value >= 0 && value <= 100)) {
    const team = [home, away].map((p, i) => {
      let value = targets[i] * 4 + shots[i] + corners[i] * 1.5 + touchesBox[i] * .6 + bigChances[i] * 5;
      if (p >= 55 && (targets[i] >= 2 || shots[i] >= 3 || touchesBox[i] >= 6)) value += Math.min(4, (p - 50) * .15);
      return Math.round(value * 10);
    });
    rtg = (team[0] + team[1]) / 10;
  }
  return touchesBox || bigChances ? { touchesBox, bigChances, rtg } : null;
}

function advancedHistory(rows) {
  const points = new Map();
  for (const row of rows) {
    if (!row.advanced || points.has(row.match_minute)) continue;
    const at = Date.parse(row.observed_minute);
    if (!Number.isFinite(at)) continue;
    points.set(row.match_minute, { minute: row.match_minute, at, ...row.advanced });
  }
  return [...points.values()].sort((a, b) => a.minute - b.minute);
}

module.exports = { pitchSample, advancedHistory };

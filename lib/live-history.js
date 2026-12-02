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

function partialRtg(stats) {
  const shots = measuredPair(stats, 'totalShots');
  const targets = measuredPair(stats, 'shotsOnTarget');
  const corners = measuredPair(stats, 'corners');
  const { home, away, available } = stats?.possession || {};
  if (!shots || !targets || !corners || !available ||
      ![home, away].every(value => Number.isFinite(value) && value >= 0 && value <= 100) ||
      targets.some((value, i) => value > shots[i])) return null;
  const team = [home, away].map((p, i) => {
    let value = targets[i] * 4 + shots[i] + corners[i] * 1.5;
    if (p >= 55 && (targets[i] >= 2 || shots[i] >= 3)) value += Math.min(4, (p - 50) * .15);
    return Math.round(value * 10);
  });
  return (team[0] + team[1]) / 10;
}

function xgBonus(stats) {
  // A measured zero still counts as a supplied metric.
  const hasAdvancedValue = ['touchesBox', 'bigChances'].some(field => {
    const pair = stats?.[field];
    return [pair?.home, pair?.away].some(value => Number.isSafeInteger(value) && value >= 0);
  });
  const xg = stats?.expectedGoals;
  if (hasAdvancedValue || xg?.available !== true ||
      ![xg.home, xg.away].every(value => Number.isFinite(value) && value >= 0)) return null;
  return Math.round(Math.min(6, (xg.home + xg.away) * 2) * 10) / 10;
}

function liveSample(stats, hasPitchData) {
  const pitch = hasPitchData ? pitchSample(stats) : null;
  const partial = partialRtg(stats);
  if (!pitch && partial === null) return null;
  const bonus = partial === null ? null : xgBonus(stats);
  return { ...pitch, partialRtg: bonus === null ? partial : Math.round((partial + bonus) * 10) / 10,
    ...(bonus === null ? {} : { xgBonus: bonus }) };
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

module.exports = { pitchSample, partialRtg, liveSample, advancedHistory };

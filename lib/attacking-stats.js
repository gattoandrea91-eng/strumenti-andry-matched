const SIDES = ['home', 'away'];

function validPair(pair) {
  return pair?.available === true && SIDES.every(side => Number.isFinite(pair[side]) && pair[side] >= 0);
}

function pair(home, away) {
  return { home, away, available: true };
}

function xgDelta(stats, history, minute, now) {
  if (!validPair(stats.expectedGoals)) return null;
  const baseline = history.filter(p => minute - p.minute >= 12 && minute - p.minute <= 15 &&
    now - p.at >= 10 * 60000 && now - p.at <= 25 * 60000 &&
    Array.isArray(p.expectedGoals) && SIDES.every((side, i) =>
      Number.isFinite(p.expectedGoals[i]) && p.expectedGoals[i] >= 0 && p.expectedGoals[i] <= stats.expectedGoals[side]))
    .sort((a, b) => a.minute - b.minute)[0];
  if (!baseline) return null;
  return { ...pair(stats.expectedGoals.home - baseline.expectedGoals[0], stats.expectedGoals.away - baseline.expectedGoals[1]),
    minutes: minute - baseline.minute };
}

function attackingStats(stats, shotmap, minute, snapshots, momentum, now = Date.now()) {
  const hasShots = validPair(stats.totalShots);
  const hasTargets = validPair(stats.shotsOnTarget);
  const precision = side => hasShots && hasTargets && stats.totalShots[side] > 0 &&
    stats.shotsOnTarget[side] <= stats.totalShots[side] ? stats.shotsOnTarget[side] / stats.totalShots[side] * 100 : null;
  const raw = shotmap?.shots || [];
  const shots = [...new Map(raw.map(shot => [shot.id, shot])).values()];
  const complete = hasShots && shots.length > 0 && raw.every(shot => shot.id) &&
    SIDES.every(side => shots.filter(shot => shot.teamSide === side && shot.minute <= minute).length === stats.totalShots[side]);
  const recent = minutes => shots.filter(shot => shot.minute > minute - minutes && shot.minute <= minute);
  const count = (rows, key) => complete && rows.every(shot => typeof shot[key] === 'boolean') ?
    pair(...SIDES.map(side => rows.filter(shot => shot.teamSide === side && shot[key]).length)) : null;
  const recent15 = recent(15);
  const recentXg = complete && minute >= 15 && recent15.every(shot => Number.isFinite(shot.expectedGoals) &&
    shot.expectedGoals >= 0 && shot.expectedGoals <= 1)
    ? { ...pair(...SIDES.map(side => recent15.filter(shot => shot.teamSide === side)
      .reduce((sum, shot) => sum + shot.expectedGoals, 0))), minutes: 15 }
    : xgDelta(stats, snapshots.points || [], minute, now);
  const cornerWindow = snapshots.recent;
  const recentCorners = cornerWindow?.cornersByTeam && cornerWindow.toMinute === minute
    ? { ...cornerWindow.cornersByTeam, minutes: minute - cornerWindow.fromMinute } : null;
  const latest = (momentum || []).filter(p => Number.isFinite(p.value) && p.minute <= minute && minute - p.minute <= 5)
    .sort((a, b) => b.minute - a.minute)[0];
  return {
    xg: validPair(stats.expectedGoals) ? stats.expectedGoals : null,
    recentXg,
    recentInsideBox: minute >= 15 ? count(recent15, 'insideBox') : null,
    insideBox: validPair(stats.shotsInsideBox) ? stats.shotsInsideBox : count(recent(minute+1), 'insideBox'),
    recentOnTarget: (minute >= 5 ? count(recent(5), 'onTargetForStats') : null) || snapshots.onTarget5 || null,
    blocked: validPair(stats.attackingShotsBlocked) ? stats.attackingShotsBlocked : count(recent(minute+1), 'blocked'),
    recentCorners, momentum: latest?.value ?? null,
    precision: pair(precision('home'), precision('away')),
    possession: validPair(stats.possession) ? stats.possession : null
  };
}

module.exports = { attackingStats };

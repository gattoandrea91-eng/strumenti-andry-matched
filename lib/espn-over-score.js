const METRICS = ['totalShots', 'shotsOnTarget', 'corners', 'possession'];

function espnThreshold(value) {
  if (!/^\d{1,3}$/.test(String(value ?? ''))) return null;
  const threshold = Number(value);
  return threshold >= 1 && threshold <= 100 ? threshold : null;
}

function evaluateEspnScore({ minute, stats, homeGoals, awayGoals, live }, threshold) {
  const result = { model: 'ESPN_CORE_4_STATS', score: null, threshold, eligible: false };
  if (!live || !Number.isInteger(minute) || minute < 30 || minute > 83) {
    return { ...result, reason: 'outside_live_window' };
  }
  if (![homeGoals, awayGoals].every(v => Number.isInteger(v) && v >= 0) ||
      !METRICS.every(key => stats?.[key]?.available === true)) {
    return { ...result, reason: 'insufficient_verified_live_stats' };
  }
  const { totalShots, shotsOnTarget, corners, possession } = stats;
  const goals = homeGoals + awayGoals;
  const dominantPoss = Math.max(possession.home, possession.away);
  if (['home', 'away'].some(side => shotsOnTarget[side] > totalShots[side]) ||
      Math.abs(possession.home + possession.away - 100) > 1 ||
      totalShots.total > 75 || corners.total > 35 || dominantPoss > 90) {
    return { ...result, reason: 'inconsistent_live_stats' };
  }
  if (totalShots.total < 10 || shotsOnTarget.total < 3 || corners.total < 3 || goals > 3) {
    return { ...result, reason: 'outside_model_criteria' };
  }
  const pace = minute / 90;
  const score = Math.min(100, Math.round(
    15 + Math.min(24, (totalShots.total / pace) * .7) +
    Math.min(26, (shotsOnTarget.total / pace) * 2) +
    Math.min(16, (corners.total / pace) * 1.35) +
    Math.min(9, (dominantPoss - 50) * .5) +
    (minute >= 50 && minute <= 75 ? 8 : 4) + (goals <= 2 ? 3 : 0)
  ));
  const eligible = threshold !== null && score >= threshold;
  return { ...result, score, eligible, reason: eligible ? null : threshold === null ? 'espn_monitoring' : 'espn_core_stats_below_threshold' };
}

module.exports = { METRICS, espnThreshold, evaluateEspnScore };

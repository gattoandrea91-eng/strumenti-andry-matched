const ESPN_ID = /^espn:[a-z0-9.]+:\d+$/i;
const PITCH_STATS = ['totalShots', 'shotsOnTarget', 'corners', 'touchesBox', 'bigChances', 'possession'];

function isEspnId(id) {
  return ESPN_ID.test(String(id));
}

function isLfaId(id) { return /^lfa:[a-z0-9_-]{1,80}$/i.test(String(id)); }

function isMatchRow(row) {
  return /^\d+$/.test(String(row.match_id)) ||
    ((isEspnId(row.match_id)||isLfaId(row.match_id)) && String(row.created_at) >= '2026-11-30T23:00:00.000Z');
}

function pitchRecent15(match, supplemental, stats, minute, counterDelta) {
  if (!match?.started || match.finished || match.cancelled || !Number.isInteger(minute) || minute < 25 || minute > 99 ||
      ![match.homeGoals, match.awayGoals].every(v => Number.isSafeInteger(v) && v >= 0) ||
      !supplemental || !PITCH_STATS.every(key => {
        const pair = stats?.[key];
        return pair?.available === true && [pair.home, pair.away].every(v => Number.isFinite(v) && v >= 0);
      })) return null;
  const clock = supplemental.clock;
  if (!Number.isInteger(clock?.minute) || !Number.isInteger(clock.added) ||
      /HT|HALF.?TIME|BREAK/.test(String(clock.period).toUpperCase()) ||
      Math.abs(clock.minute + clock.added - minute) > 2 ||
      supplemental.homeGoals !== match.homeGoals || supplemental.awayGoals !== match.awayGoals) return null;
  const shots = supplemental.shotmap?.shots;
  if (Array.isArray(shots) && shots.length && shots.every(s => s.id &&
      Number.isInteger(s.minute) && typeof s.isOnTarget === 'boolean')) {
    const unique = new Map(shots.map(shot => [shot.id, shot]));
    const recent = [...unique.values()].filter(s => s.minute > minute - 15 && s.minute <= minute);
    return { available: true, method: 'PITCHAPI_SHOT_EVENTS', fromMinute: minute - 15, toMinute: minute,
      shots: recent.length, shotsOnTarget: recent.filter(s => s.isOnTarget).length,
      corners: null, bigChances: null };
  }
  // An inner window proves a minimum without extrapolating counts to fifteen minutes.
  const length=minute-counterDelta?.fromMinute;
  if(counterDelta?.available===true&&counterDelta.method==='ESPN_SNAPSHOT_DELTA'&&
      counterDelta.toMinute===minute&&Number.isInteger(length)&&length>=12&&length<=15){
    return {...counterDelta,method:'VERIFIED_COUNTER_WINDOW',approximate:false};
  }
  return null;
}

function compatibleRecent15(signalWindow, snapshotWindow, stats, history, now=Date.now()) {
  if (!signalWindow) return snapshotWindow;
  const window = signalWindow.method === 'PITCHAPI_SHOT_EVENTS' ? signalWindow : snapshotWindow;
  const pair = stats?.bigChances;
  if (pair?.available !== true) return window;
  const current = [pair.home, pair.away];
  const baseline = history.find(p => p.minute === signalWindow.fromMinute &&
    now-p.at >= 10*60000 && now-p.at <= 25*60000 && Array.isArray(p.bigChances));
  if (!baseline || !current.every((value,i) => Number.isSafeInteger(value) &&
      Number.isSafeInteger(baseline.bigChances[i]) && baseline.bigChances[i] >= 0 &&
      value >= baseline.bigChances[i])) return window;
  return { ...window, bigChances: current[0]-baseline.bigChances[0]+current[1]-baseline.bigChances[1] };
}

const validStat = pair => pair?.available === true && [pair.home, pair.away]
  .every(value => Number.isFinite(value) && value >= 0);
const missingAdvanced = stats => !['touchesBox', 'bigChances'].every(key => validStat(stats?.[key]));

function fallbackRecent15(match, stats, minute, counters, attacking) {
  if (!match?.started || match.finished || match.cancelled || !missingAdvanced(stats) ||
      !['totalShots', 'shotsOnTarget', 'corners'].every(key => validStat(stats?.[key])) ||
      ![match.homeGoals, match.awayGoals].every(v => Number.isSafeInteger(v) && v >= 0) ||
      !Number.isInteger(minute) || minute < 25 || minute > 99) return null;
  const length = minute - counters?.fromMinute;
  if (counters?.method !== 'ESPN_SNAPSHOT_DELTA' || counters.available !== true ||
      counters.toMinute !== minute || !Number.isInteger(length) || length < 12 || length > 15 ||
      ![counters.shots, counters.shotsOnTarget, counters.corners].every(v => Number.isSafeInteger(v) && v >= 0) ||
      counters.shotsOnTarget > counters.shots) return null;
  const total = pair => validStat(pair) ? pair.home + pair.away : null;
  const xg = attacking?.recentXg;
  return { ...counters, method: 'MEASURED_ATTACKING_WINDOW',
    xg: Number.isInteger(xg?.minutes) && xg.minutes >= 12 && xg.minutes <= 15 ? total(xg) : null,
    onTarget5: total(attacking?.recentOnTarget), insideBox15: total(attacking?.recentInsideBox) };
}

function attackingBonus(window) {
  if (window?.method !== 'MEASURED_ATTACKING_WINDOW') return 0;
  const capped = (value, factor, cap) =>
    Number.isFinite(value) && value >= 0 ? Math.min(value * factor, cap) : 0;
  return capped(window.xg, 8, 6) + capped(window.onTarget5, 2, 2) + capped(window.insideBox15, 1, 2);
}

function pitchCandidate(detail, matchId, homeGoals, awayGoals) {
  return detail?.matchId === matchId && detail.signalEligible === true &&
    ['PITCHAPI_SHOT_EVENTS','VERIFIED_COUNTER_WINDOW','MEASURED_ATTACKING_WINDOW'].includes(detail.signalRecent15?.method) &&
    detail.homeGoals === homeGoals && detail.awayGoals === awayGoals;
}

function lfaCandidate(detail, matchId, homeGoals, awayGoals) {
  const window=detail?.recent15;
  const length=window?.toMinute-window?.fromMinute;
  return detail?.provider==='LIVE_FOOTBALL_API'&&detail.matchId===matchId&&detail.live===true&&
    detail.resultVerified===true&&detail.homeGoals===homeGoals&&detail.awayGoals===awayGoals&&
    window?.method==='LFA_SNAPSHOT_DELTA'&&window.available===true&&window.toMinute===detail.minute&&
    Number.isInteger(length)&&length>=12&&length<=15&&
    [window.shots,window.shotsOnTarget,window.corners].every(v=>Number.isSafeInteger(v)&&v>=0)&&
    window.shotsOnTarget<=window.shots;
}

module.exports = { isEspnId, isLfaId, lfaCandidate, isMatchRow, pitchRecent15, compatibleRecent15, pitchCandidate, fallbackRecent15, attackingBonus };

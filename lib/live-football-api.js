const { liveSample, pitchSample } = require('./live-history');
const { attackingStats } = require('./attacking-stats');
const idPattern = /^[a-z0-9_-]{1,80}$/i;
const fields = {
  shots: 'totalShots', shots_on_target: 'shotsOnTarget', corners: 'corners',
  possession: 'possession', blocked_shots: 'attackingShotsBlocked', shots_inside_box: 'shotsInsideBox',
  big_chances: 'bigChances', touches_in_box: 'touchesBox', expected_goals: 'expectedGoals'
};
const names = { 'r sociedad': 'real sociedad', 'serik bs': 'serik spor', 'serik belediyespor': 'serik spor' };
const team = value => {
  const name = String(value || '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/ı/g,'i').replace(/[^a-z0-9]+/g,' ').trim();
  return names[name] || name;
};
function number(raw) {
  if (!['string','number'].includes(typeof raw) || !/^\d+(?:\.\d+)?%?$/.test(String(raw).trim())) return null;
  const value = Number(String(raw).trim().replace(/%$/,''));
  return Number.isFinite(value) ? value : null;
}

function fixtures(data, date) {
  if (!Array.isArray(data?.matches)) throw Error('Calendar unavailable');
  const rows = new Map();
  for (const match of data.matches) {
    const id = String(match.id ?? match.match_id ?? '');
    const { home, away, status } = match;
    if (!idPattern.test(id) || status?.is_live !== true || !home?.name || !away?.name) continue;
    const clock = String(status.display || '');
    rows.set(id, { matchId: 'lfa:'+id, home:home.name, away:away.name,
      homeGoals:number(home.score), awayGoals:number(away.score),
      league:match.league?.name||'', minute:/^\d{1,3}(?:\+\d{1,2})?['’]?$/.test(clock)?clock:'',
      started:true, finished:false, provider:'LIVE_FOOTBALL_API',
      utcTime:/^\d{2}:\d{2}$/.test(match.kickoff)?date+'T'+match.kickoff+':00Z':null });
  }
  return [...rows.values()];
}

function merge(existing, additions) {
  return [...existing,...additions.filter(row=>!existing.some(other=>{
    const same=(side)=>[other[side],...(other[side+'Aliases']||[])].some(value=>team(value)===team(row[side]));
    const difference=Math.abs(Date.parse(row.utcTime)-Date.parse(other.utcTime));
    return same('home')&&same('away')&&Number.isFinite(difference)&&difference<=30*60000;
  }))];
}

function detail(data,id) {
  if (String(data?.match_id)!==id) return null;
  const status=data.header?.status;
  const minute=number(status?.minute);
  const homeGoals=number(data.header?.home?.score),awayGoals=number(data.header?.away?.score);
  const state=String(status?.state||'').toLowerCase();
  const label=String(status?.status||'').toLowerCase();
  const finished=['postgame','finished','fulltime','ft','aet','penaltiescomplete'].includes(state)||['finished','ft','aet','pen'].includes(label);
  const cancelled=['cancelled','canceled','abandoned'].includes(state)||['cancelled','canceled','abandoned'].includes(label);
  const stats={};
  const live=data.stale===false&&status?.is_live===true;
  if (live&&Array.isArray(data.stats)) {
    for(const row of data.stats) {
      if(!Object.hasOwn(fields,row.type))continue;
      const home=number(row.home),away=number(row.away);
      if(home===null||away===null)continue;
      if(row.type==='possession'?[home,away].some(x=>x>100):
        row.type!=='expected_goals'&&![home,away].every(Number.isSafeInteger))continue;
      stats[fields[row.type]]={home,away,total:home+away,available:true};
    }
  }
  const sample=liveSample(stats,false);
  return {success:true,matchId:'lfa:'+id,provider:'LIVE_FOOTBALL_API',minute:minute||'',live,finished,cancelled,homeGoals,awayGoals,
    resultVerified:data.stale===false&&[homeGoals,awayGoals].every(Number.isSafeInteger),degraded:true,
    stats,partialRtg:sample?.partialRtg??null,xgBonus:sample?.xgBonus??null,
    attackingStats:attackingStats(stats,null,minute||0,{},null),signalEligible:false};
}

async function get(path,params,withCredits=false) {
  if(!process.env.API_FOOTBALL_KEY)throw Error('Provider unavailable');
  const url=new URL('https://live-football-api.com/api/v1/'+path);
  for(const [key,value] of Object.entries(params))url.searchParams.set(key,value);
  url.searchParams.set('api_key',process.env.API_FOOTBALL_KEY);
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(6000)});
  if(!res.ok)throw Error('Provider unavailable');
  const body=await res.json();
  if(body.success!==true)throw Error('Provider unavailable');
  return withCredits ? {data:body.data,credits:body.credits_remaining} : body.data;
}

async function withRecent(data, snapshot, readOnly) {
  if (!data.live || !data.minute) return data;
  const stats=data.stats;
  const advanced={...(pitchSample(stats)||{}),...(liveSample(stats,false)||{})};
  const xg=stats.expectedGoals;
  if (xg?.available===true) advanced.expectedGoals=[xg.home,xg.away];
  try {
    const samples=await snapshot(data.matchId,data.minute,stats,true,readOnly,advanced);
    return {...data,recent15:samples.recent?{...samples.recent,method:'LFA_SNAPSHOT_DELTA'}:null,
      advancedHistory:samples.points,snapshotStored:samples.stored,
      attackingStats:attackingStats(stats,null,data.minute,samples,null)};
  } catch {
    return {...data,snapshotError:true};
  }
}

module.exports={fixtures,merge,detail,get,idPattern,withRecent};

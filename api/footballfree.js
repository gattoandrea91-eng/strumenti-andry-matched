const { attackingStats } = require('../lib/attacking-stats');
const { liveSample, advancedHistory } = require('../lib/live-history');
const { pitchRecent15, compatibleRecent15, fallbackRecent15 } = require('../lib/soccertrend-signal');
const crypto = require('crypto');
const FOTMOB_BASE = "https://www.fotmob.com/api/data";

function todayYYYYMMDD() {
  const d = new Date();
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

async function fotmobFetch(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
      "Accept":"application/json,text/plain,*/*",
      "Accept-Language":"it-IT,it;q=0.9,en;q=0.8",
      "Referer":"https://www.fotmob.com/"
    }
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`FotMob ${response.status}: ${text.slice(0,300)}`);
  return JSON.parse(text);
}

function num(value){
  if(value===null||value===undefined||value==="") return 0;
  if(typeof value==="string"){
    const n=Number(value.replace("%","").replace(",",".").trim().split(" ")[0]);
    return Number.isFinite(n)?n:0;
  }
  const n=Number(value);
  return Number.isFinite(n)?n:0;
}
function normalizeKey(value){return String(value||"").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]/g,"")}
function scalar(v){if(v&&typeof v==="object")return v.value??v.stat??v.displayValue??v.total??0;return v}
function scalarLike(v){if(v===null||v===undefined||typeof v!=="object")return true;return v.value!==undefined||v.stat!==undefined||v.displayValue!==undefined||v.total!==undefined}
function extractPairFromNode(node){
  if(!node||typeof node!=="object")return null;
  const candidates=[node.stats,node.values,node.value,node.data];
  for(const c of candidates){
    if(Array.isArray(c)&&c.length>=2){
      if(!scalarLike(c[0])||!scalarLike(c[1]))continue;
      return [num(scalar(c[0])),num(scalar(c[1]))];
    }
    if(c&&typeof c==="object"&&(c.home!==undefined||c.away!==undefined))return [num(scalar(c.home)),num(scalar(c.away))];
  }
  if(node.home!==undefined||node.away!==undefined)return [num(scalar(node.home)),num(scalar(node.away))];
  if(node.homeValue!==undefined||node.awayValue!==undefined)return [num(node.homeValue),num(node.awayValue)];
  return null;
}
function findStatFlexible(root,aliases){
  const wanted=aliases.map(normalizeKey).filter(Boolean),queue=[root],visited=new Set();
  while(queue.length){
    const node=queue.shift();
    if(!node||typeof node!=="object"||visited.has(node))continue;
    visited.add(node);
    if(!Array.isArray(node)){
      const names=[node.key,node.title,node.name,node.label,node.statName,node.localizedTitle].map(normalizeKey).filter(Boolean);
      const exact=names.some(name=>wanted.some(w=>name===w));
      const fuzzy=names.some(name=>wanted.some(w=>name.includes(w)||w.includes(name)));
      if(exact||fuzzy){const pair=extractPairFromNode(node);if(pair)return pair}
      for(const [k,v] of Object.entries(node)){
        const nk=normalizeKey(k);
        if(wanted.some(w=>nk===w||nk.includes(w)||w.includes(nk))){
          if(Array.isArray(v)&&v.length>=2&&scalarLike(v[0])&&scalarLike(v[1]))return [num(scalar(v[0])),num(scalar(v[1]))];
          if(v&&typeof v==="object"){const p=extractPairFromNode(v);if(p)return p}
        }
      }
    }
    if(Array.isArray(node))for(const item of node)queue.push(item);
    else for(const value of Object.values(node))if(value&&typeof value==="object")queue.push(value);
  }
  return [0,0];
}
function pairFlexible(root,aliases){const v=findStatFlexible(root,aliases);const home=num(v?.[0]),away=num(v?.[1]);return{home,away,total:home+away}}
function teamIds(data){const g=data?.general||{},h=data?.header||{},teams=Array.isArray(h?.teams)?h.teams:[];return{home:g?.homeTeam?.id??g?.homeTeamId??teams?.[0]?.id??null,away:g?.awayTeam?.id??g?.awayTeamId??teams?.[1]?.id??null}}
function shotSide(s,homeId,awayId){if(s?.isHome===true)return'home';if(s?.isHome===false)return'away';if(homeId!==null&&String(s?.teamId)===String(homeId))return'home';if(awayId!==null&&String(s?.teamId)===String(awayId))return'away';return null}
function isShotOnTarget(s){const event=normalizeKey(s?.eventType||s?.result||s?.type||s?.shotType),goal=event.includes('goal');if(goal)return true;if(s?.isBlocked===true)return false;if(typeof s?.isOnTarget==='boolean')return s.isOnTarget;return event.includes('save')||event.includes('attemptsaved')||event.includes('ontarget')}
function isBigChanceShot(s){if(s?.isBigChance===true||s?.bigChance===true)return true;if(normalizeKey(s?.situation)==='penalty')return true;return num(s?.expectedGoals)>=0.30}
function shotmapStats(shotmap,homeId,awayId,currentMinute=0){
  const shots=Array.isArray(shotmap?.shots)?shotmap.shots:Array.isArray(shotmap)?shotmap:[];
  let hShots=0,aShots=0,hSot=0,aSot=0;
  const fromMinute=Math.max(0,num(currentMinute)-15);
  let rShots=0,rSot=0,rBig=0,rXg=0;
  for(const s of shots){
    const side=shotSide(s,homeId,awayId);
    if(side==='home')hShots++;else if(side==='away')aShots++;
    const onTarget=isShotOnTarget(s);
    if(onTarget){if(side==='home')hSot++;else if(side==='away')aSot++}
    const sm=num(s?.min)+(num(s?.minAdded)>0?num(s?.minAdded):0);
    if(currentMinute>0&&sm>=fromMinute&&sm<=currentMinute){
      rShots++;if(onTarget)rSot++;if(isBigChanceShot(s))rBig++;rXg+=num(s?.expectedGoals);
    }
  }
  return {totalShots:{home:hShots,away:aShots,total:hShots+aShots},shotsOnTarget:{home:hSot,away:aSot,total:hSot+aSot},recent15:{fromMinute,shots:rShots,shotsOnTarget:rSot,bigChances:rBig,xg:Math.round(rXg*100)/100}};
}
function calculateRtg(s,recent15={}){const raw=s.shotsOnTarget.total*4+s.totalShots.total+s.corners.total*1.5+s.touchesBox.total*.6+s.bigChances.total*5+num(recent15.shotsOnTarget)*2+num(recent15.bigChances)*7;return Math.round(raw*10)/10}
function normalizeMomentum(m){
  if(!m)return[];
  if(Array.isArray(m))return m;
  const direct=[m?.main,m?.data,m?.values,m?.points,m?.momentum,m?.graph];
  for(const v of direct){
    if(Array.isArray(v))return v;
    if(v&&typeof v==="object"){
      for(const vv of [v.data,v.values,v.points,v.main])if(Array.isArray(vv))return vv;
    }
  }
  const q=[m],seen=new Set();
  while(q.length){
    const x=q.shift();
    if(!x||typeof x!=="object"||seen.has(x))continue;
    seen.add(x);
    for(const v of Object.values(x)){
      if(Array.isArray(v)&&v.length&&v.some(z=>typeof z==="number"||(z&&typeof z==="object"&&(z.value!==undefined||z.minute!==undefined||z.min!==undefined))))return v;
      if(v&&typeof v==="object")q.push(v);
    }
  }
  return[];
}
function momentumPointValue(x){
  if(typeof x==="number")return x;
  if(!x||typeof x!=="object")return 0;
  if(Number.isFinite(Number(x.value)))return Number(x.value);
  if(Number.isFinite(Number(x.momentum)))return Number(x.momentum);
  if(Number.isFinite(Number(x.pressure)))return Number(x.pressure);
  const h=num(x.home??x.homeValue??x.homeMomentum),a=num(x.away??x.awayValue??x.awayMomentum);
  if(h||a)return h-a;
  return 0;
}
function momentumPointMinute(x,i){if(x&&typeof x==="object"){for(const v of [x.minute,x.min,x.time,x.matchMinute,x.x]){const m=String(v??'').match(/\d+/);if(m)return Number(m[0])}}return i+1}
function normalizedMomentumPoints(m){return normalizeMomentum(m).map((x,i)=>({minute:momentumPointMinute(x,i),value:momentumPointValue(x)})).filter(p=>Number.isFinite(p.value))}
function derivedMomentumFromShots(shotmap,homeId,awayId,currentMinute=0){
  const shots=Array.isArray(shotmap?.shots)?shotmap.shots:Array.isArray(shotmap)?shotmap:[];
  const by=new Map();
  for(const s of shots){
    const side=shotSide(s,homeId,awayId);if(!side)continue;
    const minute=Math.max(1,num(s?.min)+num(s?.minAdded));
    let weight=1+Math.min(4,num(s?.expectedGoals)*4);
    if(isShotOnTarget(s))weight+=2;
    if(isBigChanceShot(s))weight+=3;
    if(normalizeKey(s?.eventType||s?.result||s?.type).includes('goal'))weight+=2;
    const signed=side==='home'?weight:-weight;
    by.set(minute,(by.get(minute)||0)+signed);
  }
  const end=Math.max(currentMinute,...by.keys(),1),points=[];
  for(let minute=1;minute<=end;minute++){
    let value=0,den=0;
    for(let k=Math.max(1,minute-2);k<=minute;k++){const w=k===minute?1:k===minute-1?.7:.45;value+=(by.get(k)||0)*w;den+=w}
    value=den?value/den:0;
    points.push({minute,value:Math.round(value*10)/10});
  }
  return points;
}
function lastMomentumValue(m){const a=Array.isArray(m)?m:normalizedMomentumPoints(m);if(!a.length)return null;const l=a[a.length-1];return typeof l==="number"?l:Number(l?.value??0)}
function getLiveMinute(status){if(!status)return"";if(status.liveTime?.short)return String(status.liveTime.short);if(status.liveTime?.long)return String(status.liveTime.long);if(typeof status.liveTime==="string")return status.liveTime;if(status.reason&&String(status.reason).includes("'"))return String(status.reason);return""}
function liveMinuteNumber(v){
  if(typeof v==='number')return Number.isInteger(v)&&v>0&&v<=130?v:0;
  if(typeof v!=='string')return 0;
  // Accept minute strings (e.g. "48’", "45+2'"), never arbitrary API objects.
  const m=v.match(/^(\d{1,3})(?:\s*\+\s*(\d{1,2}))?\s*['’′\u200e\u200f\s]*$/);
  if(!m)return 0;
  const n=Number(m[1])+Number(m[2]||0);
  return n>0&&n<=130?n:0;
}
function detailMinute(data){
  const g=data?.general||{},header=data?.header||{};
  const candidates=[g.matchTime,g?.liveTime?.short,g?.liveTime?.long,g.liveTime,
    g?.matchStatus?.liveTime?.short,g?.status?.liveTime?.short,
    header?.status?.liveTime?.short,header?.status?.liveTime?.long,
    header?.status?.liveTime,header?.status?.reason,g?.matchStatus?.reason,g?.status?.reason];
  for(const v of candidates){const n=liveMinuteNumber(v);if(n)return n}
  // An event minute is not a live clock: an uneventful game may have no new events.
  return 0;
}

function pairFromBridge(v){
  const home=num(v?.home),away=num(v?.away);
  return {home,away,total:Number.isFinite(num(v?.total))&&num(v?.total)!==0?num(v.total):home+away};
}
function statsMeaningful(stats){
  return num(stats?.totalShots?.total)>0 || num(stats?.shotsOnTarget?.total)>0 || num(stats?.corners?.total)>0 || num(stats?.possession?.total)>0;
}
function detailTeams(data){
  const g=data?.general||{},h=data?.header||{},teams=Array.isArray(h?.teams)?h.teams:[];
  let home=g?.homeTeam?.name||g?.homeTeamName||teams?.[0]?.name||'';
  let away=g?.awayTeam?.name||g?.awayTeamName||teams?.[1]?.name||'';
  if((!home||!away)&&g?.matchName){
    const raw=String(g.matchName).split('_')[0];
    const parts=raw.split(/-vs-/i);
    if(parts.length===2){home=home||parts[0];away=away||parts[1]}
  }
  return {home:String(home||'').trim(),away:String(away||'').trim()};
}
async function bridgeStats(home,away){
  const base=String(process.env.SOCCERTREND_22PLAY_BRIDGE_URL||'').replace(/\/$/,'');
  const secret=String(process.env.SOCCERTREND_22PLAY_BRIDGE_KEY||'');
  if(!base||!secret||!home||!away)return null;

  const ts=Math.floor(Date.now()/1000);
  const payload=`${ts}\nGET\n/stats\n${home}\n${away}`;
  const signature=crypto.createHmac('sha256',secret).update(payload).digest('hex');
  const url=`${base}/stats?home=${encodeURIComponent(home)}&away=${encodeURIComponent(away)}`;

  const r=await fetch(url,{cache:'no-store',headers:{'X-Bridge-Timestamp':String(ts),'X-Bridge-Signature':signature}});
  const text=await r.text();
  if(!r.ok)throw new Error(`22Play bridge ${r.status}: ${text.slice(0,220)}`);
  const d=JSON.parse(text);
  if(!d?.ok||!d?.found||!d?.has_stats)return null;
  return d;
}
function mergeBridgeStats(stats,d){
  const b=d?.stats||{};
  return {
    ...stats,
    possession: pairFromBridge(b.possession),
    totalShots: pairFromBridge(b.totalShots),
    shotsOnTarget: pairFromBridge(b.shotsOnTarget),
    shotsOffTarget: pairFromBridge(b.shotsOffTarget),
    corners: pairFromBridge(b.corners),
    touchesBox: stats?.touchesBox||{home:0,away:0,total:0},
    bigChances: stats?.bigChances||{home:0,away:0,total:0},
    bigChancesMissed: stats?.bigChancesMissed||{home:0,away:0,total:0},
    attacks: pairFromBridge(b.attacks),
    dangerousAttacks: pairFromBridge(b.dangerousAttacks)
  };
}


/**
 * Fallback ESPN when FotMob declines server-side requests.
 * ESPN is an independent, undocumented source: a match is actionable only if
 * the response has a trustworthy live clock and real statistical values.
 */
const ESPN_BASE='https://site.api.espn.com/apis/site/v2/sports/soccer';
function espnId(id){const m=String(id||'').match(/^espn:([a-z0-9.]+):([0-9]+)$/i);return m?{league:m[1],event:m[2]}:null}
async function espnFetch(path){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),9000);
  try{
    const response=await fetch(ESPN_BASE+path,{headers:{Accept:'application/json'},cache:'no-store',signal:controller.signal});
    if(!response.ok)throw Error('ESPN '+response.status);
    return await response.json();
  }finally{clearTimeout(timer)}
}
function espnNum(v){if(v===null||v===undefined||String(v).trim()==='')return null;const t=String(v).replace('%','').replace(',','.');const n=Number(t);return Number.isFinite(n)?n:null}
function espnStats(summary){
  const sides=summary?.boxscore?.teams;
  if(!Array.isArray(sides)||sides.length<2)return null;
  const normalized=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const homeSide=sides.find(x=>x.homeAway==='home')||sides[0];
  const awaySide=sides.find(x=>x.homeAway==='away')||sides[1];
  function read(side,aliases){
    const row=(side.statistics||[]).find(x=>
      [x.name,x.abbreviation,x.label,x.displayName].some(v=>aliases.includes(normalized(v))));
    return row?espnNum(row.displayValue??row.value):null;
  }
  function metric(aliases){
    const home=read(homeSide,aliases),away=read(awaySide,aliases);
    return {home,away,total:home!==null&&away!==null?home+away:null,available:home!==null&&away!==null};
  }
  const totalShots=metric(['totalshots','shots','totalshotattempts','shotattempts']);
  const shotsOnTarget=metric(['shotsontarget','shotsongoal','shotongoal']);
  const corners=metric(['woncorners','cornerkicks','corners','corner']);
  const possession=metric(['possessionpct','possession','possessionpercentage']);
  const touchesBox=metric(['touchesinoppositionbox','touchesinbox','touchesoppbox']);
  const bigChances=metric(['bigchances','bigchancescreated','bigchancecreated']);
  const expectedGoals=metric(['expectedgoals','xg']);
  const shotsInsideBox=metric(['shotsinsidebox','shotsinsidepenaltyarea','attemptsibox']);
  const attackingShotsBlocked=metric(['shotsblocked','blockedscoringatt']);
  const shotsOffTarget={home:totalShots.available&&shotsOnTarget.available?Math.max(0,totalShots.home-shotsOnTarget.home):null,
    away:totalShots.available&&shotsOnTarget.available?Math.max(0,totalShots.away-shotsOnTarget.away):null};
  shotsOffTarget.total=shotsOffTarget.home!==null&&shotsOffTarget.away!==null?shotsOffTarget.home+shotsOffTarget.away:null;
  shotsOffTarget.available=shotsOffTarget.total!==null;
  return {totalShots,shotsOnTarget,corners,possession,touchesBox,bigChances,shotsOffTarget,expectedGoals,shotsInsideBox,attackingShotsBlocked};
}
async function espnList(date){
  const d=String(date||todayYYYYMMDD());
  if(!/^\d{8}$/.test(d))throw Error('Data ESPN non valida');
  const data=await espnFetch('/all/scoreboard?dates='+d+'&limit=500');
  const events=Array.isArray(data?.events)?data.events:[];
  const matches=events.map(event=>{
    const competition=event.competitions?.[0]||{},status=competition.status||event.status||{};
    const competitors=competition.competitors||[],home=competitors.find(c=>c.homeAway==='home'),away=competitors.find(c=>c.homeAway==='away');
    const type=status.type||{},state=String(type.state||'').toLowerCase();
    const rawClocks=[status.displayClock,type.shortDetail,status.detail].map(x=>String(x||'').trim());
    let minute='';
    if(state==='in'){
      for(const clock of rawClocks){
        const m=clock.match(/^(\d{1,3})(?::(\d{2}))?['’]?(?:\s*\+\s*(\d{1,2})['’]?)?$/);
        if(m){minute=String(Number(m[1])+Number(m[3]||0));break;}
      }
    }
    const league=String(event.league?.slug||competition.league?.slug||'all').replace(/[^a-z0-9.]/gi,'')||'all';
    return {matchId:'espn:'+league+':'+event.id,leagueId:league,league:event.league?.name||'',country:'',homeAliases:[home?.team?.name,home?.team?.shortDisplayName],awayAliases:[away?.team?.name,away?.team?.shortDisplayName],home:home?.team?.displayName||home?.team?.name||'',away:away?.team?.displayName||away?.team?.name||'',
      homeGoals:espnNum(home?.score),awayGoals:espnNum(away?.score),started:state==='in'||state==='post',finished:state==='post',cancelled:type.name==='STATUS_CANCELED',score:(home?.score??'')+'-'+(away?.score??''),minute,utcTime:event.date||null};
  }).filter(m=>m.home&&m.away&&m.matchId!=='espn:all:undefined');
  const liveMatches=matches.filter(m=>m.started&&!m.finished&&!m.cancelled&&m.minute);
  return {success:true,mode:'TODAY',provider:'ESPN_FALLBACK',degraded:true,date:d,totalMatches:matches.length,liveCount:liveMatches.length,liveMatches,allMatches:matches};
}

async function espnCurrentList(){
  const now=new Date();
  const day=offset=>new Date(now.getTime()+offset*86400000).toISOString().slice(0,10).replace(/-/g,'');
  const [current,previous]=await Promise.all([espnList(day(0)),espnList(day(-1)).catch(()=>null)]);
  const ids=new Set(current.allMatches.map(match=>espnId(match.matchId)?.event));
  const carried=(previous?.liveMatches||[]).filter(match=>!ids.has(espnId(match.matchId)?.event));
  const liveMatches=[...current.liveMatches,...carried];
  const allMatches=[...current.allMatches,...carried];
  return {...current,liveMatches,allMatches,liveCount:liveMatches.length,totalMatches:allMatches.length};
}

const pitchCache=new Map();
async function pitchJson(path){
  const key=process.env.PITCHAPI_KEY;
  if(!key)return null;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7000);
  try{
    const response=await fetch('https://api.pitchapi.dev'+path,{
      headers:{'X-API-KEY':key,Accept:'application/json'},cache:'no-store',signal:controller.signal});
    if(!response.ok)return null;
    const body=await response.json();return body?.data??null;
  }finally{clearTimeout(timer)}
}
function normPitchName(value){
  return String(value||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').replace(/\s+/g,' ').trim();
}
function parsePitchNumber(value){
  const raw=String(value??'').trim();
  if(!/^\d+(?:[.,]\d+)?%?$/.test(raw))return null;
  const number=Number(raw.replace(',','.').replace('%',''));
  return Number.isFinite(number)&&number>=0?number:null;
}
async function pitchSchedule(date){
  const previous=pitchCache.get(date);
  if(previous&&Date.now()-previous.at<60000)return previous.matches;
  const data=await pitchJson('/v1/date/'+date+'?status=all');
  const matches=Array.isArray(data?.matches)?data.matches:[];
  pitchCache.set(date,{at:Date.now(),matches});
  return matches;
}
function pitchPair(item){
  if(!item)return null;
  const home=parsePitchNumber(item.home),away=parsePitchNumber(item.away);
  if(home===null||away===null)return null;
  return {home,away,total:home+away,available:true};
}
function pitchStatistics(data){
  const all=(Array.isArray(data?.periods)?data.periods:[]).find(p=>String(p.period).toLowerCase()==='all');
  const items=Array.isArray(data)?data:(all?.groups||[]).flatMap(g=>g.items||[]);
  const lookup=(...keys)=>pitchPair(items.find(x=>keys.includes(normPitchName(x.key||x.title).replace(/ /g,''))));
  return {
    touchesBox:lookup('touchesoppbox','touchesinoppositionbox','touchesinoppbox'),
    bigChances:lookup('bigchance','bigchances','bigchancecreated','bigchancescreated'),
    totalShots:lookup('totalshots'),
    shotsOnTarget:lookup('shotsontarget'),
    corners:lookup('corners','woncorners','cornerkicks'),
    possession:lookup('ballpossesion','ballpossession','possession','possessionpct'),
    expectedGoals:lookup('expectedgoals','xg'),
    shotsInsideBox:lookup('shotsinsidebox','shotsinsidepenaltyarea','attemptsibox'),
    attackingShotsBlocked:lookup('shotsblocked','blockedscoringatt')
  };
}
// Normalized PitchAPI shotmap/momentum are included only after a unique team+kickoff
// match and a verified live, non-stale response.
function pitchShotmap(raw,fixture){
  if(raw?.match_id&&raw.match_id!==fixture?.id)return null;
  const periods=Array.isArray(raw?.periods)?raw.periods:[];
  const full=periods.find(p=>String(p.period).toLowerCase()==='all');
  const shots=(full?[full]:periods).flatMap(p=>Array.isArray(p?.shots)?p.shots:[]);
  const homeId=fixture?.home_team?.id,awayId=fixture?.away_team?.id;
  if(!shots.length||homeId==null||awayId==null)return null;
  const normalized=shots.slice(0,200).map(x=>{
    const side=String(x.team_id)===String(homeId)?'home':
      String(x.team_id)===String(awayId)?'away':null;
    const minute=Number.isInteger(x.minute)?x.minute+(Number.isInteger(x.minute_added)?x.minute_added:0):null;
    if(!side||!Number.isInteger(minute)||minute<0||minute>130)return null;
    return {id:typeof x.id==='string'&&x.id?x.id:null,minute,teamSide:side,isOnTarget:typeof x.is_on_target==='boolean'?x.is_on_target:null,
      expectedGoals:Number.isFinite(x.expected_goals)?x.expected_goals:null,
      insideBox:typeof x.is_inside_box==='boolean'?x.is_inside_box:null,
      blocked:typeof x.is_blocked==='boolean'?x.is_blocked:null,
      onTargetForStats:typeof x.is_on_target==='boolean'&&typeof x.is_blocked==='boolean'?x.is_on_target&&!x.is_blocked:null,
      eventType:String(x.event_type||x.shot_type||'').slice(0,60)};
  });
  return normalized.every(Boolean)?{shots:normalized}:null;
}
function pitchMomentum(raw){
  const points=Array.isArray(raw?.points)?raw.points:[];
  const values=points.filter(p=>[p?.minute,p?.value].every(value=>value!==null&&value!==undefined&&String(value).trim()!==''))
    .map(p=>({minute:Number(p.minute),value:Number(p.value)}))
    .filter(p=>Number.isFinite(p.minute)&&Number.isFinite(p.value)&&p.minute>=0&&p.minute<=130);
  return values.length?values.slice(-130):[];
}
async function pitchFixture(espnMatch){
  if(!espnMatch||!process.env.PITCHAPI_KEY)return null;
  const started=Date.parse(espnMatch.utcTime||'');
  if(!Number.isFinite(started))return null;
  const dates=[new Date(started-86400000).toISOString().slice(0,10),new Date(started).toISOString().slice(0,10),new Date(started+86400000).toISOString().slice(0,10)];
  const all=(await Promise.all(dates.map(date=>pitchSchedule(date).catch(()=>[])))).flat();
  const unique=new Map(all.map(m=>[m.id,m]));
  const sameKickoff=[...unique.values()].filter(m=>/^m_[A-Za-z0-9]{6}$/.test(m.id||'')&&
    Number.isFinite(Date.parse(m.time_utc||''))&&Math.abs(Date.parse(m.time_utc)-started)<=30*60000);
  const matching=(aliases,side)=>aliases.map(normPitchName).filter(Boolean).includes(normPitchName(side?.name));
  const exact=sameKickoff.filter(m=>matching([espnMatch.home],m.home_team)&&matching([espnMatch.away],m.away_team));
  const matches=exact.length?exact:sameKickoff.filter(m=>
    matching([espnMatch.home,...(espnMatch.homeAliases||[])],m.home_team)&&
    matching([espnMatch.away,...(espnMatch.awayAliases||[])],m.away_team));
  return matches.length===1?matches[0]:null;
}
async function pitchSupplement(espnMatch,collecting=false){
  const chosen=await pitchFixture(espnMatch);
  if(!chosen)return null;
  const live=await pitchJson('/v1/matches/'+encodeURIComponent(chosen.id)+'/live');
  const age=live?.age_seconds;
  if(live?.live!==true||live?.stale!==false||age===null||age===undefined||
    (live.match_id!=null&&live.match_id!==chosen.id)||
    !Number.isFinite(Number(age))||Number(age)<0||Number(age)>240)return null;
  const base='/v1/matches/'+encodeURIComponent(chosen.id);
  const freshStats=pitchStatistics(live.stats);
  const [data,shotsRaw,momentumRaw]=await Promise.all([
    Object.entries(freshStats).every(([key,pair])=>['expectedGoals','shotsInsideBox','attackingShotsBlocked'].includes(key)||pair)?null:pitchJson(base+'/stats').catch(()=>null),
    collecting?null:pitchJson(base+'/shots').catch(()=>null),
    collecting?null:pitchJson(base+'/momentum').catch(()=>null)
  ]);
  const fallbackStats=pitchStatistics(data?.match_id&&data.match_id!==chosen.id?null:data);
  const extra=Object.fromEntries(Object.entries(freshStats).map(([field,pair])=>[field,pair??fallbackStats[field]]));
  const shotmap=pitchShotmap(shotsRaw,chosen);
  const momentum=pitchMomentum(momentumRaw);
  if(!extra?.touchesBox&&!extra?.bigChances&&!extra?.expectedGoals&&!shotmap&&!momentum.length)return null;
  return {extra,shotmap,momentum,matchId:chosen.id,ageSeconds:Number(age),clock:live.clock,homeGoals:live.score_home,awayGoals:live.score_away};
}

const ESPN_SNAPSHOT_TABLE='soccertrend_espn_snapshots';
async function snapshotRest(path,method='GET',body){
  const key=process.env.SOCCERTREND_SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!key)return null;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5500);
  try{
    const res=await fetch((process.env.SUPABASE_URL||'https://aihwrkqfzhwedqdbxbxh.supabase.co')+
      '/rest/v1/'+path,{method,signal:controller.signal,cache:'no-store',
      headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=minimal'},
      ...(body?{body:JSON.stringify(body)}:{})});
    if(!res.ok)throw Error('Snapshot storage '+res.status);
    return method==='GET'?await res.json():true;
  }finally{clearTimeout(timer)}
}
function snapshotCounters(stats){
  if(!['totalShots','shotsOnTarget','corners'].every(k=>stats?.[k]?.available===true))return null;
  const read=(key,side)=>stats[key][side];
  const values={shots_home:read('totalShots','home'),shots_away:read('totalShots','away'),
    sot_home:read('shotsOnTarget','home'),sot_away:read('shotsOnTarget','away'),
    corners_home:read('corners','home'),corners_away:read('corners','away')};
  if(!Object.values(values).every(v=>Number.isSafeInteger(v)&&v>=0)||
      values.sot_home>values.shots_home||values.sot_away>values.shots_away)return null;
  return values;
}
function recentPair(now,then,key){
  if(!['home','away'].every(side=>Number.isSafeInteger(then[key+'_'+side])&&then[key+'_'+side]>=0))return null;
  const home=now[key+'_home']-then[key+'_home'],away=now[key+'_away']-then[key+'_away'];
  return home<0||away<0?null:{home,away,total:home+away,available:true};
}
async function espnRecentSnapshot(matchId,minute,stats,live,readOnly=false,advanced=null){
  const current=snapshotCounters(stats);
  if(!live||!Number.isInteger(minute)||minute<1||minute>120)return {recent:null,points:[],stored:false};
  const now=Date.now();
  const recentPath=ESPN_SNAPSHOT_TABLE+'?match_id=eq.'+encodeURIComponent(matchId)+
    '&select=observed_minute,match_minute,shots_home,shots_away,sot_home,sot_away,corners_home,corners_away,advanced'+
    '&order=observed_minute.desc&limit=50';
  const rows=await snapshotRest(recentPath)||[];
  const previous=rows[0]||null;
  // Avoid repeated DB writes on each dashboard refresh.
  let stored=false;
  if(current&&!readOnly&&(!previous||(now-Date.parse(previous.observed_minute)>=60000&&
      (!matchId.startsWith('lfa:')||minute>Number(previous.match_minute))))){
    const row={match_id:matchId,observed_minute:new Date(now).toISOString(),match_minute:minute,...current,
      ...(advanced?{advanced}:{})};
    stored=await snapshotRest(ESPN_SNAPSHOT_TABLE,'POST',row)===true;
    if(stored)rows.unshift(row);
  }
  // 12–15 minutes on the match clock, and <=25 minutes wall clock, to avoid stale baselines.
  const baseline=rows.filter(r=>{
    const gameGap=minute-Number(r.match_minute);
    const clockGap=(now-Date.parse(r.observed_minute))/60000;
    return gameGap>=12&&gameGap<=15&&clockGap>=10&&clockGap<=25;
  }).sort((a,b)=>Math.abs(minute-Number(a.match_minute)-15)-Math.abs(minute-Number(b.match_minute)-15)||
    Math.abs((now-Date.parse(a.observed_minute))/60000-15)-Math.abs((now-Date.parse(b.observed_minute))/60000-15))[0];
  const points=advancedHistory(rows);
  const five=rows.find(row=>minute-Number(row.match_minute)===5&&now-Date.parse(row.observed_minute)>=3*60000&&now-Date.parse(row.observed_minute)<=9*60000);
  const onTarget5=current&&five?recentPair(current,five,'sot'):null;
  if(!baseline||!current)return {recent:null,points,stored,onTarget5};
  const shots=recentPair(current,baseline,'shots'),sot=recentPair(current,baseline,'sot'),corners=recentPair(current,baseline,'corners');
  if(!shots||!sot||!corners||sot.home>shots.home||sot.away>shots.away)return {recent:null,points,stored,onTarget5};
  return {points,stored,onTarget5,recent:{available:true,method:'ESPN_SNAPSHOT_DELTA',approximate:true,
    fromMinute:Number(baseline.match_minute),toMinute:minute,shots:shots.total,shotsOnTarget:sot.total,
    shotsByTeam:shots,shotsOnTargetByTeam:sot,cornersByTeam:corners,corners:corners.total,
    bigChances:null,xg:null}};
}
// Scheduled collection only writes match measurements.
async function collectEspnSnapshots(list){
  const active=(list?.liveMatches||[]).filter(m=>espnId(m.matchId)&&Number(m.minute)>0&&Number(m.minute)<=120);
  const items=active.slice(0,14),results=[];
  for(let i=0;i<items.length;i+=5){
    results.push(...await Promise.allSettled(items.slice(i,i+5).map(match=>
      espnDetail(match.matchId,match.minute,false,match))));
  }
  const collected=results.filter(item=>item.status==='fulfilled').map(item=>item.value);
  return {scanned:items.length,recorded:collected.filter(x=>x.snapshotStored).length,
    advancedCovered:collected.filter(x=>x.rtg!=null).length,
    partialCovered:collected.filter(x=>x.rtg==null&&x.partialRtg!=null).length,
    errors:results.length-collected.length+collected.filter(x=>x.snapshotError).length};
}
async function espnDetail(id,liveMinute,readOnly=false,knownMatch=null){
  const parsed=espnId(id);if(!parsed)throw Error('ID ESPN non valido');
  const data=await espnFetch('/'+parsed.league+'/summary?event='+parsed.event);
  const stats=espnStats(data)||{};
  let supplemental=null;
  let snapshots={recent:null,points:[],stored:false},snapshotError=false;
  let liveMatch=knownMatch;
  if(!knownMatch)try{
    const listing=await espnCurrentList();
    liveMatch=listing.allMatches.find(x=>x.matchId===id)||null;
  }catch(_error){/* ESPN details remain usable without scoreboard */}
  try{
    supplemental=await pitchSupplement(liveMatch,!!knownMatch);
    if(supplemental?.extra){
      for(const [field,pair] of Object.entries(supplemental.extra)){
        if(pair?.available===true&&(field==='touchesBox'||field==='bigChances'||stats[field]?.available!==true))stats[field]=pair;
      }
    }
  }catch(_pitchError){/* ESPN core and snapshot stats unaffected by PitchAPI */}
  const minute=liveMinuteNumber(String(liveMatch?.minute||liveMinute||''))||0;
  const advanced=liveSample(stats,!!supplemental?.extra);
  const xg=stats.expectedGoals;
  if(advanced&&xg?.available===true&&[xg.home,xg.away].every(x=>Number.isFinite(x)&&x>=0))advanced.expectedGoals=[xg.home,xg.away];
  try{
    snapshots=await espnRecentSnapshot(id,minute,stats,
      liveMatch?.started===true&&liveMatch?.finished!==true&&liveMatch?.cancelled!==true,readOnly,advanced);
  }catch{snapshotError=true;}
  const snapshotRecent=snapshots.recent;
  const availability={};
  for(const key of ['totalShots','shotsOnTarget','corners','possession','touchesBox','bigChances'])
    availability[key]=stats?.[key]?.available===true;
  const hasStats=Object.values(availability).some(Boolean);
  const attacking=attackingStats(stats,supplemental?.shotmap,minute,snapshots,supplemental?.momentum);
  const observedMinute=liveMinuteNumber(String(liveMatch?.minute||''));
  const verifiedPitch=pitchRecent15(liveMatch,supplemental,stats,observedMinute,snapshotRecent);
  const signalRecent15=verifiedPitch||fallbackRecent15(liveMatch,stats,observedMinute,snapshotRecent,attacking);
  return {success:true,mode:'DETAIL',provider:'ESPN_FALLBACK',degraded:true,matchId:id,
    minute:minute||'',minuteSource:minute?'LIVE_LIST':'UNAVAILABLE',
    stats:stats||{},statsAvailable:availability,statsSource:hasStats?'ESPN_PARTIAL':'NONE',
    recent15:compatibleRecent15(verifiedPitch,snapshotRecent,stats,snapshots.points),signalRecent15,signalEligible:!!signalRecent15,rtg:advanced?.rtg??null,partialRtg:advanced?.partialRtg??null,xgBonus:advanced?.xgBonus??null,
    attackingStats:attacking,
    advancedHistory:snapshots.points,snapshotStored:snapshots.stored,snapshotError,
    homeGoals:liveMatch?.homeGoals??null,awayGoals:liveMatch?.awayGoals??null,
    supplementalSource:supplemental?.extra?'PITCHAPI':null,
    supplementalAgeSeconds:supplemental?.ageSeconds??null,
    momentum:{latest:supplemental?.momentum?.length?supplemental.momentum[supplemental.momentum.length-1].value:null,
      history:supplemental?.momentum||[],source:supplemental?.momentum?.length?'PITCHAPI_LIVE':'UNAVAILABLE'},
    shotmap:supplemental?.shotmap||null,events:[],hasStats,hasFotmobStats:false,
    hasMomentum:!!supplemental?.momentum?.length,hasShotmap:!!supplemental?.shotmap,hasEvents:false,
    bridgeLive:!!supplemental,bridgeMatchId:supplemental?.matchId||null};
}
module.exports=async(req,res)=>{try{
  if(req.query.liveFeed==='1')return await require('../lib/soccertrend-live-feed')(req,res,module.exports,espnRecentSnapshot);
  if(String(req.query?.bridgeTest||'')==='1'){
    return require('../betmatrix-bridge-handler')(req,res,{espnCurrentList,pitchFixture,pitchStatistics});
  }
  const matchId=String(req.query.matchId||"").trim();
  if(espnId(matchId)){
    try{return res.status(200).json(await espnDetail(matchId,req.query.liveMinute,req.query.readOnly==='1'))}
    catch(error){return res.status(503).json({success:false,error:'Fonte ESPN temporaneamente non disponibile',details:String(error.message||error)})}
  }
  if(matchId){
    const data=await fotmobFetch(`${FOTMOB_BASE}/matchDetails?matchId=${encodeURIComponent(matchId)}`),content=data?.content||{},statsRoot=content?.stats||{};
    const shotmap=content?.shotmap||null,ids=teamIds(data),reportedMinute=detailMinute(data),listMinute=liveMinuteNumber(String(req.query.liveMinute||'')),minuteNum=listMinute||reportedMinute;
    let stats={
      possession:pairFlexible(statsRoot,["BallPossesion","BallPossession","Ball possession","Possession","Possesso","Possesso palla"]),
      totalShots:pairFlexible(statsRoot,["total_shots","TotalShots","Total shots","Shots total","Tiri","Tiri totali","Total attempts"]),
      shotsOnTarget:pairFlexible(statsRoot,["ShotsOnTarget","shots_on_target","Shots on target","On target","Tiri in porta","Tiri nello specchio"]),
      shotsOffTarget:pairFlexible(statsRoot,["ShotsOffTarget","shots_off_target","Shots off target","Tiri fuori"]),
      corners:pairFlexible(statsRoot,["corners","Corner","Corner kicks","Calci d'angolo"]),
      touchesBox:pairFlexible(statsRoot,["touches_opp_box","TouchesInOppositionBox","Touches in opposition box","Touches in box","Tocchi in area"]),
      bigChances:pairFlexible(statsRoot,["big_chance","BigChances","Big chances","Grandi occasioni"]),
      bigChancesMissed:pairFlexible(statsRoot,["big_chance_missed_title","BigChancesMissed","Big chances missed","Grandi occasioni sbagliate"])
    };

    const sm=shotmapStats(shotmap,ids.home,ids.away,minuteNum);
    if(stats.totalShots.total===0&&sm.totalShots.total>0)stats.totalShots=sm.totalShots;
    if(stats.shotsOnTarget.total===0&&sm.shotsOnTarget.total>0)stats.shotsOnTarget=sm.shotsOnTarget;

    let statsSource=statsMeaningful(stats)?'FOTMOB':'NONE';
    let bridgeMatch=null;
    let bridgeError=null;

    if(!statsMeaningful(stats)){
      const teams=detailTeams(data);
      try{
        const fallback=await bridgeStats(teams.home,teams.away);
        if(fallback){
          stats=mergeBridgeStats(stats,fallback);
          statsSource='22PLAY';
          bridgeMatch={event_id:fallback.event_id,event:fallback.event,match_score:fallback.match_score};
        }
      }catch(e){
        bridgeError=String(e?.message||e);
      }
    }

    const recent15=sm.recent15,
      rtg=calculateRtg(stats,recent15),
      momentum=content?.momentum||content?.matchMomentum||null,
      providerMomentum=normalizedMomentumPoints(momentum),
      derivedMomentum=derivedMomentumFromShots(shotmap,ids.home,ids.away,minuteNum),
      momentumArray=providerMomentum.length?providerMomentum:derivedMomentum,
      latestMomentum=lastMomentumValue(momentumArray),
      momentumSource=providerMomentum.length?'FOTMOB':'SOCCERTREND_DERIVED',
      events=content?.matchFacts?.events||[];

    return res.status(200).json({
      success:true,
      mode:"DETAIL",
      matchId,
      matchName:data?.general?.matchName||"",
      status:data?.general?.matchStatus||data?.general?.status||"",
      minute:minuteNum||"",minuteSource:listMinute?'LIVE_LIST':reportedMinute?'DETAIL_STATUS':'UNAVAILABLE',
      stats,
      statsSource,
      bridgeMatch,
      bridgeError,
      recent15,
      rtg,
      momentum:{latest:latestMomentum,history:momentumArray,source:momentumSource},
      events,
      shotmap,
      hasStats:statsMeaningful(stats),
      hasFotmobStats:!!content?.stats,
      hasMomentum:!!momentum,
      hasShotmap:!!shotmap,
      hasEvents:Array.isArray(events)
    });
  }

  const date=String(req.query.date||todayYYYYMMDD());
  const loadEspn=()=>req.query.date?espnList(date):espnCurrentList();
  if(String(req.query.collectRecent||'')==='1'){
    try{
      const list=await loadEspn();
      const collection=await collectEspnSnapshots(list);
      return res.status(200).json({...list,collection});
    }catch(error){return res.status(503).json({success:false,error:'Raccolta ESPN non disponibile',details:String(error.message||error)})}
  }
  if(req.query.provider==='espn')return res.status(200).json(await loadEspn());
  let data;
  try{data=await fotmobFetch(`${FOTMOB_BASE}/matches?date=${encodeURIComponent(date)}`)}
  catch(fotmobError){
    try{return res.status(200).json(await loadEspn())}
    catch(espnError){return res.status(503).json({success:false,error:'Fonti dati calcistici non disponibili',fotmob:String(fotmobError.message||fotmobError),alternative:String(espnError.message||espnError)})}
  }
  const leagues=Array.isArray(data?.leagues)?data.leagues:[],matches=[];
  for(const league of leagues){
    for(const match of(Array.isArray(league.matches)?league.matches:[])){
      const status=match.status||{},minute=getLiveMinute(status);
      matches.push({matchId:match.id,leagueId:league.primaryId||league.id||match.leagueId||null,league:league.name||"",country:league.ccode||"",home:match.home?.name||"",away:match.away?.name||"",homeGoals:match.home?.score??null,awayGoals:match.away?.score??null,started:status.started===true,finished:status.finished===true,cancelled:status.cancelled===true,score:status.scoreStr||"",minute,reason:status.reason||"",utcTime:status.utcTime||null});
    }
  }
  const liveMatches=matches.filter(m=>m.started&&!m.finished&&!m.cancelled);
  return res.status(200).json({success:true,mode:"TODAY",date,totalMatches:matches.length,liveCount:liveMatches.length,liveMatches,allMatches:matches});
}catch(error){
  return res.status(500).json({success:false,error:"Errore FotMob",details:String(error?.message||error)});
}};
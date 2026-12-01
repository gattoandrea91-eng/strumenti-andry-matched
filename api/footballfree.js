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
function espnNum(v){if(v===null||v===undefined)return null;const t=String(v).replace('%','').replace(',','.');const n=Number(t);return Number.isFinite(n)?n:null}
function espnStats(summary){
  const sides=summary?.boxscore?.teams;
  if(!Array.isArray(sides)||sides.length<2)return null;
  const normalized=v=>String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const homeSide=sides.find(x=>x.homeAway==='home')||sides[0];
  const awaySide=sides.find(x=>x.homeAway==='away')||sides[1];
  function read(side,names){
    const row=(side.statistics||[]).find(x=>
      [x.name,x.abbreviation,x.label,x.displayName].some(k=>names.includes(normalized(k))));
    if(!row)return null;
    return espnNum(row.displayValue??row.value??row.stat??null);
  }
  function metric(names){
    const home=read(homeSide,names),away=read(awaySide,names);
    return {home,away,total:home!==null&&away!==null?home+away:null,available:home!==null&&away!==null};
  }
  const totalShots=metric(['totalshots','shots','totalshotattempts','shotattempts']);
  const shotsOnTarget=metric(['shotsontarget','shotsongoal','shotongoal','sog']);
  const corners=metric(['cornerkicks','corners','corner']);
  const possession=metric(['possession','possessionpercentage','ballpossession']);
  const touchesBox=metric(['touchesinoppositionbox','touchesinbox','touchesoppbox']);
  const bigChances=metric(['bigchances','bigchancescreated']);
  const shotsOffTarget={home:totalShots.available&&shotsOnTarget.available?Math.max(0,totalShots.home-shotsOnTarget.home):null,
    away:totalShots.available&&shotsOnTarget.available?Math.max(0,totalShots.away-shotsOnTarget.away):null};
  shotsOffTarget.total=shotsOffTarget.home!==null&&shotsOffTarget.away!==null?shotsOffTarget.home+shotsOffTarget.away:null;
  shotsOffTarget.available=shotsOffTarget.total!==null;
  const available={totalShots:totalShots.available,shotsOnTarget:shotsOnTarget.available,corners:corners.available,
    possession:possession.available,touchesBox:touchesBox.available,bigChances:bigChances.available};
  return {totalShots,shotsOnTarget,corners,possession,touchesBox,bigChances,shotsOffTarget,available};
}
async function espnList(date){
  const d=String(date||todayYYYYMMDD());
  if(!/^\d{8}$/.test(d))throw Error('Data ESPN non valida');
  const data=await espnFetch('/all/scoreboard?dates='+d+'&limit=500');
  const events=Array.isArray(data?.events)?data.events:[];
  // The generic /all feed can omit per-event league identifiers; the ESPN
  // match summary then gets requested as /all/summary and returns no stats.
  // Resolve the Copa del Rey games through their actual league scoreboard.
  const leagueByEvent=new Map();
  try{
    const copa=await espnFetch('/esp.copa_del_rey/scoreboard?dates='+d+'&limit=200');
    for(const e of (Array.isArray(copa?.events)?copa.events:[])){
      if(e?.id)leagueByEvent.set(String(e.id),'esp.copa_del_rey');
    }
  }catch(e){console.warn('ESPN Copa league lookup unavailable:',String(e?.message||e))}
  const matches=events.map(event=>{
    const competition=event.competitions?.[0]||{},status=competition.status||event.status||{};
    const competitors=competition.competitors||[],home=competitors.find(c=>c.homeAway==='home'),away=competitors.find(c=>c.homeAway==='away');
    const type=status.type||{},state=String(type.state||'').toLowerCase();
    const rawClocks=[status.displayClock,type.shortDetail,status.detail].map(x=>String(x||'').trim());
    let minute='';
    if(state==='in'){
      for(const clock of rawClocks){
        const m=clock.match(/^(\d{1,3})(?::(\d{2}))?(?:\+(\d{1,2}))?['’]?$/);
        if(m){minute=String(Number(m[1])+Number(m[3]||0));break;}
      }
    }
    const league=String(leagueByEvent.get(String(event.id))||event.league?.slug||competition.league?.slug||'all').replace(/[^a-z0-9.]/gi,'')||'all';
    return {matchId:'espn:'+league+':'+event.id,leagueId:league,league:event.league?.name||'',country:'',home:home?.team?.displayName||home?.team?.name||'',away:away?.team?.displayName||away?.team?.name||'',
      homeGoals:espnNum(home?.score),awayGoals:espnNum(away?.score),started:state==='in'||state==='post',finished:state==='post',cancelled:type.name==='STATUS_CANCELED',score:(home?.score??'')+'-'+(away?.score??''),minute,utcTime:event.date||null};
  }).filter(m=>m.home&&m.away&&m.matchId!=='espn:all:undefined');
  const liveMatches=matches.filter(m=>m.started&&!m.finished&&!m.cancelled&&m.minute);
  return {success:true,mode:'TODAY',provider:'ESPN_FALLBACK',degraded:true,date:d,totalMatches:matches.length,liveCount:liveMatches.length,liveMatches,allMatches:matches};
}
async function espnDetail(id,liveMinute){
  const parsed=espnId(id);if(!parsed)throw Error('ID ESPN non valido');
  const summary=await espnFetch('/'+parsed.league+'/summary?event='+parsed.event);
  const stats=espnStats(summary);
  const minute=liveMinuteNumber(String(liveMinute||''))||0;
  const available=stats?.available||{};
  const hasStats=Object.values(available).some(Boolean);
  const complete=Boolean(available.totalShots&&available.shotsOnTarget&&available.corners&&
    available.touchesBox&&available.bigChances);
  // ESPN can be useful for visual statistics; it does not provide verified
  // recent-15-minute pressure, so do not qualify it for automated signals.
  return {success:true,mode:'DETAIL',provider:'ESPN_FALLBACK',degraded:true,matchId:id,
    minute:minute||'',minuteSource:minute?'LIVE_LIST':'UNAVAILABLE',
    stats:stats||{},statsAvailable:available,statsSource:hasStats?'ESPN_PARTIAL':'NONE',
    recent15:null,signalEligible:false,statsComplete:complete,
    rtg:null,momentum:{latest:null,history:[],source:'UNAVAILABLE'},
    events:[],hasStats,hasFotmobStats:false,hasMomentum:false,hasShotmap:false,hasEvents:false};
}

module.exports=async(req,res)=>{try{
  if(String(req.query.providerCheck||'')==='1'){
    try{
      const data=await fotmobFetch(FOTMOB_BASE+'/matches?date='+todayYYYYMMDD());
      return res.status(200).json({success:true,provider:'FOTMOB',accessible:true,leagues:Array.isArray(data?.leagues)?data.leagues.length:0});
    }catch(error){
      const message=String(error?.message||error);
      const status=Number(message.match(/FotMob (\d{3})/)?.[1]||0);
      return res.status(200).json({success:true,provider:'FOTMOB',accessible:false,status:status||null,errorType:status===401?'UNAUTHORIZED':status===403?'FORBIDDEN':status===429?'RATE_LIMITED':'UPSTREAM_ERROR'});
    }
  }
  const matchId=String(req.query.matchId||"").trim();
  if(espnId(matchId)){
    try{return res.status(200).json(await espnDetail(matchId,req.query.liveMinute))}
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
  let data;
  try{data=await fotmobFetch(`${FOTMOB_BASE}/matches?date=${encodeURIComponent(date)}`)}
  catch(fotmobError){
    try{return res.status(200).json(await espnList(date))}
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
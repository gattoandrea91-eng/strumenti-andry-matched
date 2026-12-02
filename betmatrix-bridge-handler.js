// Standalone READ-ONLY BetMatrix provider bridge.
// This endpoint never writes to betting records, sends Telegram alerts or changes the live BetMatrix feed.
// PitchAPI is the currently configured test provider; licensed alternatives can be added independently.
const PITCH='https://api.pitchapi.dev';
async function getJSON(url,headers={}){
  const c=new AbortController(),timer=setTimeout(()=>c.abort(),6500);
  try{
    const r=await fetch(url,{headers:{Accept:'application/json',...headers},signal:c.signal,cache:'no-store'});
    if(!r.ok)return {error:'UPSTREAM_HTTP_'+r.status};
    const j=await r.json();return {data:j?.data??j};
  }finally{clearTimeout(timer)}
}
const number=v=>{
  if(v===null||v===undefined||v==='')return null;
  const m=String(v).replace(',','.').match(/^\s*(-?\d+(?:\.\d+)?)/);
  return m&&Number.isFinite(Number(m[1]))?Number(m[1]):null;
};
function extractShots(raw){
  const rows=Array.isArray(raw)?raw:Array.isArray(raw?.periods)?raw.periods.flatMap(p=>p.shots||[]):raw?.shots||raw?.items||raw?.data||[];
  if(!Array.isArray(rows))return [];
  return rows.slice(0,150).map(x=>({
    minute:number(x.minute??x.min??x.time?.minute),
    side:x.side??x.team_side??null,teamId:x.team_id??x.team?.id??x.teamId??null,
    xg:number(x.xg??x.expected_goals??x.expectedGoals),
    onTarget:x.on_target??x.is_on_target??x.isOnTarget??null,
    bigChance:x.big_chance??x.is_big_chance??x.isBigChance??null,
    position:x.position??(x.x!==undefined?{x:x.x,y:x.y}:null),
    type:x.event_type??x.type??x.result??null
  }));
}
function extractMomentum(raw){
  const rows=Array.isArray(raw)?raw:raw?.points||raw?.momentum||raw?.data||[];
  return Array.isArray(rows)?rows.slice(0,150).map(x=>({minute:number(x.minute),value:number(x.value)}))
    .filter(x=>x.minute!==null&&x.value!==null):[];
}
function recentFromShots(shots,minute){
  if(!Number.isFinite(minute)||minute<15||!shots.length)return null;
  // A true 15-minute window only when the upstream provides event minutes and reliable shot-side data.
  const relevant=shots.filter(x=>x.minute!==null&&x.minute>minute-15&&x.minute<=minute);
  if(!shots.every(x=>x.minute!==null))return null;
  const onTarget=relevant.filter(x=>x.onTarget===true).length;
  return {method:'SHOT_EVENT_MINUTES',fromMinute:minute-15,toMinute:minute,
    shots:relevant.length,shotsOnTarget:onTarget,
    onTargetAvailable:relevant.every(x=>typeof x.onTarget==='boolean')};
}
module.exports=async(req,res,{espnCurrentList,pitchFixture,pitchStatistics})=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET')return res.status(405).json({success:false,error:'METHOD_NOT_ALLOWED'});
  const apiKey=process.env.PITCHAPI_KEY;
  if(!apiKey)return res.status(503).json({success:false,error:'PROVIDER_NOT_CONFIGURED'});
  const headers={'X-API-KEY':apiKey};
  try{
    const requested=String(req.query.matchId||'').trim();
    if(!requested)return res.status(200).json({success:true,provider:'PITCHAPI',mode:'READY',
      capabilities:['TEAM_STATS','TOUCHES_BOX','BIG_CHANCES','SHOTS','MOMENTUM','EVENTS'],
      note:'Standalone diagnostic only. No BetMatrix signals or recaps are altered.'});
    let id=requested,mapping=null;
    if(requested.startsWith('espn:')){
      const listing=await espnCurrentList();
      const espn=listing.allMatches.find(row=>row.matchId===requested);
      if(!espn)return res.status(200).json({success:true,provider:'PITCHAPI',matched:false,reason:'ESPN_MATCH_NOT_ON_SCOREBOARD'});
      mapping=await pitchFixture(espn);
      if(!mapping)return res.status(200).json({success:true,provider:'PITCHAPI',matched:false,reason:'NO_UNIQUE_PITCHAPI_FIXTURE'});
      id=mapping.id;
    }
    if(!/^m_[A-Za-z0-9]{6}$/.test(id))return res.status(400).json({success:false,error:'INVALID_MATCH_ID'});
    const suffixes=['stats','shots','momentum','events','live'];
    const results=await Promise.all(suffixes.map(s=>getJSON(PITCH+'/v1/matches/'+id+'/'+s,headers)
      .catch(e=>({error:e.name==='AbortError'?'TIMEOUT':'PROVIDER_UNAVAILABLE'}))));
    const [stats,shotmap,momentum,events,live]=results;
    const freshStats=pitchStatistics(live.data?.live===true&&live.data?.stale===false?live.data.stats:null), storedStats=pitchStatistics(stats.data);
    const shots=extractShots(shotmap.data),curve=extractMomentum(momentum.data);
    const minute=number(live.data?.clock?.minute??live.data?.clock?.elapsed??req.query.minute);
    const eventRows=Array.isArray(events.data)?events.data:events.data?.events||[];
    return res.status(200).json({success:true,provider:'PITCHAPI',mode:'DIAGNOSTIC',
      matchId:id,espnMatchId:requested.startsWith('espn:')?requested:null,
      matched:!!id,live:live.data?.live===true,stale:live.data?.stale??null,
      ageSeconds:live.data?.age_seconds??null,minute,
      stats:Object.fromEntries(Object.entries(freshStats).map(([key,value])=>[key,value??storedStats[key]])),shotmap:{count:shots.length,shots},
      momentum:{count:curve.length,points:curve},events:Array.isArray(eventRows)?eventRows.slice(0,100):[],
      recent15:recentFromShots(shots,minute),
      errors:Object.fromEntries(suffixes.map((s,i)=>[s,results[i].error||null]).filter(x=>x[1])),
      sourceShapes:{
        shots:{type:Array.isArray(shotmap.data)?'array':typeof shotmap.data,
          keys:shotmap.data&&typeof shotmap.data==='object'?Object.keys(shotmap.data).slice(0,20):[],
          periods:(shotmap.data?.periods||[]).map(x=>({keys:Object.keys(x||{}).slice(0,12),
            period:x?.period,shotsCount:(x?.shots||[]).length,itemsCount:(x?.items||[]).length,
            sampleKeys:Object.keys((x?.shots||x?.items||[])[0]||{}).slice(0,15)}))},
        momentum:{type:Array.isArray(momentum.data)?'array':typeof momentum.data,
          keys:momentum.data&&typeof momentum.data==='object'?Object.keys(momentum.data).slice(0,20):[],pointCount:(momentum.data?.points||[]).length}},
      signalEligible:false,feedsBetMatrix:false});
  }catch(e){return res.status(503).json({success:false,error:'BRIDGE_UNAVAILABLE',details:String(e.message||e).slice(0,120)})}
};

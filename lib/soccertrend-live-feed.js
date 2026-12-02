const { createHash, timingSafeEqual } = require('node:crypto');
const { githubScheduler } = require('./lfa-scheduler-auth');
const lfa=require('./live-football-api');

function existingFeed(req, footballfree) {
  return new Promise((resolve,reject)=>{
    const adapter={setHeader(){},status(code){this.code=code;return this;},
      json(body){resolve({status:this.code||200,body});}};
    Promise.resolve(footballfree({method:'GET',headers:req.headers,query:{}},adapter)).catch(reject);
  });
}

async function collectorAllowed(req) {
  const secret=process.env.SOCCERTREND_LFA_COLLECT_SECRET;
  const header=req.headers?.authorization;
  const digest=value=>createHash('sha256').update(value).digest();
  if (process.env.VERCEL_ENV!=='production') return false;
  if (secret&&typeof header==='string'&&timingSafeEqual(digest(header),digest('Bearer '+secret))) return true;
  return githubScheduler(header);
}

async function collect(res,snapshot) {
  const date=new Date().toISOString().slice(0,10);
  const calendar=await lfa.get('matches',{date,lang:'en'},true);
  // Preserve a credit reserve. Follow the same fixtures each cycle.
  if (!Number.isFinite(calendar.credits)||calendar.credits<50) {
    return res.status(200).json({success:true,recorded:0,reason:'CREDIT_RESERVE'});
  }
  const leagues=(process.env.SOCCERTREND_LFA_COLLECT_LEAGUES||'LaLiga,Premier League,Serie A,Bundesliga,Ligue 1')
    .split(',').map(value=>value.trim().toLowerCase()).filter(Boolean);
  const games=lfa.fixtures(calendar.data,date).filter(row=>leagues.includes(row.league.toLowerCase()))
    .sort((a,b)=>String(a.utcTime).localeCompare(String(b.utcTime))||a.matchId.localeCompare(b.matchId)).slice(0,2);
  const outcomes=await Promise.allSettled(games.map(async game=>{
    const id=game.matchId.slice(4);
    const data=lfa.detail(await lfa.get('live_match_details',{match_id:id,lang:'en'}),id);
    return data?lfa.withRecent(data,snapshot,false):null;
  }));
  return res.status(200).json({success:true,scanned:games.length,
    recorded:outcomes.filter(row=>row.value?.snapshotStored===true).length,
    errors:outcomes.filter(row=>row.status==='rejected'||!row.value||row.value.snapshotError===true).length});
}

module.exports=async function liveFeed(req,res,footballfree,snapshot) {
  if(req.method!=='GET')return res.status(405).json({success:false});
  if(req.query.collect==='1'){
    res.setHeader('Cache-Control','no-store');
    if(!await collectorAllowed(req))return res.status(401).json({success:false});
    try{return await collect(res,snapshot)}catch{return res.status(503).json({success:false});}
  }
  const match=String(req.query?.matchId||'');
  if(match){
    const id=match.startsWith('lfa:')?match.slice(4):'';
    if(!lfa.idPattern.test(id))return res.status(400).json({success:false});
    try{
      const data=lfa.detail(await lfa.get('live_match_details',{match_id:id,lang:'en'}),id);
      if(!data)return res.status(502).json({success:false});
      res.setHeader('Vercel-CDN-Cache-Control','s-maxage=90');
      const readOnly=process.env.VERCEL_ENV!=='production'||req.query.readOnly==='1';
      return res.status(200).json(await lfa.withRecent(data,snapshot,readOnly));
    }catch{return res.status(503).json({success:false,error:'Statistiche live non disponibili'});}
  }
  const date=new Date().toISOString().slice(0,10);
  const [base,added]=await Promise.all([
    existingFeed(req,footballfree).catch(()=>null),
    lfa.get('matches',{date,lang:'en'}).then(data=>lfa.fixtures(data,date)).catch(()=>null)
  ]);
  if(!added){
    if(base?.body?.success===true){
      res.setHeader('Vercel-CDN-Cache-Control','s-maxage=60');
      return res.status(base.status).json(base.body);
    }
    return res.status(503).json({success:false,error:'Elenco live non disponibile'});
  }
  const liveMatches=lfa.merge(base?.body?.liveMatches||[],added);
  res.setHeader('Vercel-CDN-Cache-Control','s-maxage=120');
  return res.status(200).json({success:true,liveCount:liveMatches.length,liveMatches,allMatches:base?.body?.allMatches||[],additionalProvider:'LIVE_FOOTBALL_API'});
};

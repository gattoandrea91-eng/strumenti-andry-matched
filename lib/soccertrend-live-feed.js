const lfa=require('./live-football-api');

function existingFeed(req, footballfree) {
  return new Promise((resolve,reject)=>{
    const adapter={setHeader(){},status(code){this.code=code;return this;},
      json(body){resolve({status:this.code||200,body});}};
    Promise.resolve(footballfree({method:'GET',headers:req.headers,query:{}},adapter)).catch(reject);
  });
}

module.exports=async function liveFeed(req,res,footballfree) {
  if(req.method!=='GET')return res.status(405).json({success:false});
  const match=String(req.query?.matchId||'');
  if(match){
    const id=match.startsWith('lfa:')?match.slice(4):'';
    if(!lfa.idPattern.test(id))return res.status(400).json({success:false});
    try{
      const data=lfa.detail(await lfa.get('live_match_details',{match_id:id,lang:'en'}),id);
      if(!data)return res.status(502).json({success:false});
      res.setHeader('Vercel-CDN-Cache-Control','s-maxage=90');
      return res.status(200).json(data);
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
  return res.status(200).json({success:true,liveCount:liveMatches.length,liveMatches,additionalProvider:'LIVE_FOOTBALL_API'});
};

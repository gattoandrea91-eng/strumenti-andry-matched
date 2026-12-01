const { loadFootball } = require('./footballfree');
const { espnThreshold } = require('../lib/espn-over-score');
const QUALIFIED_OFFSET=1000000000;
const MAX_SIGNAL_MINUTE=99; // includes stoppage-time opportunities
const MAX_ALERTS_PER_CYCLE=3; // max distinct qualified matches queued each scan
const DAILY_START_BANKROLL=1000;
const DAILY_STAKE=50;
const NEW_RULE_START_UTC='2026-11-22T02:21:00.000Z';
const LATE_MINUTE=89;
function newStakeForSignal(signal){return n(signal.signal_minute)>=LATE_MINUTE?20:50}
const STAKE_CHANGE_DAY='2026-11-02';
const PROGRESSION_START_UTC='2026-11-02T15:03:00.000Z';
const FIXED_30_START_UTC='2026-11-14T23:00:00.000Z';
function fixedStakeForDay(day){return day>=STAKE_CHANGE_DAY?50:20}
const DAILY_TRACKING_START='2026-10-27';
const ROME_TZ='Europe/Rome';
function n(v){const x=Number(v);return Number.isFinite(x)?x:0}
function scoreDisplay(v){const x=Math.abs(n(v));return x>=10000?Math.floor(x/10000):x}
function hasEntryQuote(v){return Math.abs(n(v))>=10000}
function entryQuote(v){const x=Math.abs(n(v));return x>=10000?(x%10000)/100:0}
function settledScore(v,result){const x=Math.abs(n(v));if(x<10000)return n(v);return result==='LOSS'?-x:x}
function isWinrateEligible(messageId){return n(messageId)>=QUALIFIED_OFFSET}
function telegramMessageId(messageId){const x=Math.abs(n(messageId));return x>=QUALIFIED_OFFSET?x-QUALIFIED_OFFSET:x}
function minuteNumber(v){const m=String(v||'').match(/\d+/);return m?Number(m[0]):0}
function overMarket(h,a){return(n(h)+n(a)+.5).toFixed(1)}
function romeParts(date=new Date()){const f=new Intl.DateTimeFormat('en-CA',{timeZone:ROME_TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}),o={};for(const p of f.formatToParts(date))if(p.type!=='literal')o[p.type]=p.value;return{date:`${o.year}-${o.month}-${o.day}`,hour:Number(o.hour),minute:Number(o.minute),second:Number(o.second)}}
function nextDayString(day){const[y,m,d]=day.split('-').map(Number),x=new Date(Date.UTC(y,m-1,d)+86400000);return x.toISOString().slice(0,10)}
function zonedMidnightUtc(day){const[y,m,d]=day.split('-').map(Number),target=Date.UTC(y,m-1,d,0,0,0);let guess=target;for(let i=0;i<4;i++){const p=romeParts(new Date(guess)),shown=Date.UTC(Number(p.date.slice(0,4)),Number(p.date.slice(5,7))-1,Number(p.date.slice(8,10)),p.hour,p.minute,p.second);guess+=target-shown}return new Date(guess)}
function euro(v){const x=Number(v)||0;return x.toLocaleString('it-IT',{style:'currency',currency:'EUR',minimumFractionDigits:2,maximumFractionDigits:2})}
function calculateScore(minute,stats,hg,ag,recent15={}){const corners=n(stats?.corners?.total??(n(stats?.corners?.home)+n(stats?.corners?.away))),touches=n(stats?.touchesBox?.total??(n(stats?.touchesBox?.home)+n(stats?.touchesBox?.away))),big=n(stats?.bigChances?.total??(n(stats?.bigChances?.home)+n(stats?.bigChances?.away))),shots=n(stats?.totalShots?.total??(n(stats?.totalShots?.home)+n(stats?.totalShots?.away))),sot=n(stats?.shotsOnTarget?.total??(n(stats?.shotsOnTarget?.home)+n(stats?.shotsOnTarget?.away))),recentShots=n(recent15?.shots),recentSot=n(recent15?.shotsOnTarget),recentBig=n(recent15?.bigChances),recentXg=n(recent15?.xg),pace=Math.max(25,minute||25);let score=0;score+=Math.min(24,touches*.9);score+=Math.min(20,big*6);score+=Math.min(18,corners*2.5);if(shots>0&&shots<60)score+=Math.min(12,(shots/pace*90)*.45);if(sot>0&&sot<=25)score+=Math.min(12,(sot/pace*90)*1.05);if(minute>=30&&minute<=70)score+=12;else if(minute>=25&&minute<=78)score+=9;else if(minute<=84)score+=5;else score-=8;const goals=n(hg)+n(ag);if(goals<=2)score+=6;else if(goals===3)score+=3;const activity=corners+big*2+touches/4;if(activity<3)score-=18;else if(activity>=8)score+=5;if((big>=2&&touches>=8)||(corners>=5&&touches>=10))score+=7;score=Math.max(0,Math.min(100,Math.round(score)));const recentPressure=recentBig>=2||(recentSot>=3&&touches>=10)||(recentBig>=1&&recentSot>=2&&(touches>=10||corners>=5));return{score,market:`Over ${overMarket(hg,ag)}`,corners,touches,big,shots,sot,recentShots,recentSot,recentBig,recentXg,recentPressure}}

function telegramConfig(){const token=process.env.TELEGRAM_BOT_TOKEN,chatId=process.env.TELEGRAM_CHAT_ID;if(!token||!chatId)throw new Error('Telegram env mancanti');return{token,chatId}}
async function telegramSend(text){const{token,chatId}=telegramConfig(),r=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chatId,text,parse_mode:'HTML',disable_web_page_preview:true})}),d=await r.json();if(!r.ok||!d.ok)throw new Error(`Telegram: ${JSON.stringify(d).slice(0,500)}`);return d.result}
async function telegramEdit(messageId,text){const{token,chatId}=telegramConfig(),r=await fetch(`https://api.telegram.org/bot${token}/editMessageText`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chatId,message_id:messageId,text,parse_mode:'HTML',disable_web_page_preview:true,reply_markup:{inline_keyboard:[]}})}),d=await r.json();if((r.status===400||d?.error_code===400)&&String(d?.description||'').toLowerCase().includes('message is not modified'))return{message_id:messageId,notModified:true};if(!r.ok||!d.ok)throw new Error(`Telegram edit: ${JSON.stringify(d).slice(0,500)}`);return d.result}
async function football(query={}){
  const {status,body}=await loadFootball(query);
  if(!body.success)throw Error(`Fonte calcistica ${status}: ${body.details||body.error}`);
  return body;
}
function signalText(s,result=''){const resultLine=result==='WIN'?'\n\n✅ <b>WIN — GOL ARRIVATO DOPO IL SEGNALE</b>':result==='LOSS'?'\n\n❌ <b>LOSS — NESSUN ALTRO GOL</b>':'';const q=entryQuote(s.score),quoteLine=q?`\n💰 Quota ingresso: <b>${q.toFixed(2)}</b>`:'';const stakeLine=s.entryStake!=null?`\n🎯 <b>Stake ingresso: ${Number(s.entryStake).toFixed(2)} €</b>`:'';return`🔥 💻<b>BetMatrix</b>💻 🔥 — <b>SEGNALE FORTE</b>\n\n⚽ <b>${s.home} - ${s.away}</b>\n⏱ ${s.signal_minute}' | ${s.start_home_goals}-${s.start_away_goals}\n🎯 Mercato: <b>${s.market}</b>\n📊 Over Score: <b>${scoreDisplay(s.score)}/100</b>${quoteLine}${stakeLine}\n\n🚩 Corner: <b>${s.corners}</b>${String(s.match_id||'').startsWith('espn:')?'\n📊 Modello temporaneo ESPN (4 statistiche)':'\n📦 Tocchi in area: <b>${s.touches}</b>\n⭐ Big chances: <b>${s.big_chances}</b>'}\n🥅 Tiri: <b>${n(s.shots)}</b> • in porta: <b>${n(s.sot)}</b>${resultLine}\n\n🔥 💻<b>BetMatrix</b>💻 🔥`}
function supaConfig(){const url=process.env.SUPABASE_URL||'https://aihwrkqfzhwedqdbxbxh.supabase.co',key=process.env.SOCCERTREND_SUPABASE_SECRET_KEY;if(!key)throw new Error('Manca SOCCERTREND_SUPABASE_SECRET_KEY su Vercel');return{url,key}}
async function db(path,opts={}){const{url,key}=supaConfig(),r=await fetch(`${url}/rest/v1/${path}`,{...opts,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',...(opts.headers||{})}}),text=await r.text();if(!r.ok){
  const error=new Error(`Supabase ${r.status}: ${text.slice(0,400)}`);
  try{error.code=JSON.parse(text).code}catch{}
  throw error;
}return text?JSON.parse(text):null}
async function openSignals(){return await db('soccertrend_signals?select=*&or=(message_id.is.null,message_id.gte.0)&order=signal_minute.desc&limit=1000')||[]}

function previousRomeDay(day){const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d)-86400000).toISOString().slice(0,10)}
async function settlementMatches(existing,currentMatches){
  // Fetch the original match days for pending bets. A match finishing across midnight
  // will no longer disappear from the today's-only FotMob feed.
  const byId=new Map(currentMatches.map(m=>[String(m.matchId),m]));
  const currentDay=romeParts().date;
  const needed=new Map();
  for(const sig of existing){
    if(!sig.created_at||n(sig.message_id)<0||byId.has(String(sig.match_id)))continue;
    const day=romeDate(sig.created_at);
    if(day>currentDay)continue;
    const provider=String(sig.match_id).startsWith('espn:')?'espn':'default';
    for(const date of [day,previousRomeDay(day)])needed.set(date+'/'+provider,{date,provider});
  }
  const days=[...needed.values()].sort((a,b)=>a.date.localeCompare(b.date)).slice(0,12);
  const errors=[];
  for(const {date,provider} of days){
    try{
      const feed=await football({date:date.replace(/-/g,''),provider});
      for(const match of feed.allMatches||[])if(!byId.has(String(match.matchId)))byId.set(String(match.matchId),match);
    }catch(e){errors.push({date,provider,error:String(e?.message||e)})}
  }
  return {matches:byId,errors,historyDaysChecked:days.length};
}

async function cleanupLateQueued(){try{await db(`soccertrend_signals?created_at=lt.${encodeURIComponent('2026-10-26T23:00:00.000Z')}`,{method:'DELETE',headers:{Prefer:'return=minimal'}});await db(`soccertrend_signals?signal_minute=gte.80&message_id=is.null&match_id=not.like.espn:*`,{method:'DELETE',headers:{Prefer:'return=minimal'}});const cutoff=new Date(Date.now()-6*60*60*1000).toISOString();await db(`soccertrend_signals?message_id=is.null&created_at=lt.${encodeURIComponent(cutoff)}`,{method:'DELETE',headers:{Prefer:'return=minimal'}})}catch(e){console.error('cleanupLateQueued',e)}}
async function latestDailyMarker(){const rows=await db('soccertrend_signals?match_id=like.DAILY_REPORT_*&select=match_id,score,created_at&order=created_at.desc&limit=1')||[];return rows[0]||null}
async function dailyMarker(day){const rows=await db(`soccertrend_signals?match_id=eq.${encodeURIComponent('DAILY_REPORT_'+day)}&select=match_id,message_id,score&limit=1`)||[];return rows[0]||null}
async function dailyRows(day){const start=zonedMidnightUtc(day).toISOString(),end=zonedMidnightUtc(nextDayString(day)).toISOString();return await db(`soccertrend_signals?select=*&created_at=gte.${encodeURIComponent(start)}&created_at=lt.${encodeURIComponent(end)}&signal_minute=lte.${MAX_SIGNAL_MINUTE}&limit=1000`)||[]}
function romeDate(iso){return romeParts(new Date(iso)).date}
async function cycleRows(day){const cycleStart=day>='2026-12-01'?(day.slice(0,7)+'-01'):(day>='2026-11-21'?'2026-11-21':DAILY_TRACKING_START);const start=zonedMidnightUtc(cycleStart).toISOString(),end=zonedMidnightUtc(nextDayString(day)).toISOString();const rows=[];for(let offset=0;offset<10000;offset+=1000){const page=await db(`soccertrend_signals?select=match_id,created_at,message_id,score,market,signal_minute&created_at=gte.${encodeURIComponent(start)}&created_at=lt.${encodeURIComponent(end)}&signal_minute=lte.${MAX_SIGNAL_MINUTE}&order=created_at.asc,match_id.asc&limit=1000&offset=${offset}`)||[];rows.push(...page);if(page.length<1000)break}return rows}
async function sendDailyReport(day,force=false,editExisting=false){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<DAILY_TRACKING_START)throw Error('Invalid report day');
 const priorMarker=await dailyMarker(day);
 if(!force&&priorMarker)return null;
 const all=await cycleRows(day);
 const stakeRows=await db('soccertrend_signals?market=eq.PROGRESSION_STAKE&select=match_id,corners&limit=1000')||[];
 const stakes=new Map(stakeRows.map(r=>[String(r.match_id).replace(/^STAKE_/,''),n(r.corners)/100]));
 const corrections=await db('soccertrend_signals?market=eq.OFFICIAL_RECAP&select=match_id,away,score,corners,touches,big_chances,shots,sot&order=created_at.desc&limit=1')||[];
 const monthStart=day.slice(0,7)+'-01';
 const officialCandidate=corrections[0]||null;
 const official=officialCandidate&&String(officialCandidate.away||'')>=monthStart?officialCandidate:null,officialDay=official?String(official.away):'';
 const finished=all.filter(r=>/^\d+$/.test(String(r.match_id))&&n(r.message_id)<0&&hasEntryQuote(r.score)&&entryQuote(r.score)>1)
   // Non considerare la WIN Marítimo-Nacional 27/11: gol già avvenuto al momento dell'avviso.
   .filter(r=>!(String(r.match_id)==='5887685'&&String(r.created_at||'').startsWith('2026-11-27')&&String(r.market||'')==='Over 2.5'))
   // Ravenna-Torres: rigore gia' in corso all'arrivo del segnale, WIN non valida.
   .filter(r=>!(String(r.match_id)==='5990964'&&String(r.created_at||'').startsWith('2026-11-29')));
 const opening=DAILY_START_BANKROLL;
 let bank=opening,dayOpening=opening,wins=0,losses=0,dayProfit=0,pending=0;
 if(official&&officialDay<=day){
   bank=n(official.score)/100;
   if(day===officialDay){
     dayOpening=Math.round((bank-n(official.corners)/100)*100)/100;
     wins=n(official.touches);losses=n(official.big_chances);dayProfit=n(official.corners)/100;
   } else dayOpening=bank;
 }
 for(const bet of finished){
   const betDay=romeDate(bet.created_at);
   if(official&&betDay<=officialDay&&officialDay<=day)continue;
   const savedStake=stakes.get(String(bet.match_id));
   const stake=String(bet.created_at)>=NEW_RULE_START_UTC?(savedStake>0?savedStake:newStakeForSignal(bet)):(String(bet.created_at)>=FIXED_30_START_UTC?30:(String(bet.created_at)>=PROGRESSION_START_UTC&&savedStake>0?savedStake:fixedStakeForDay(betDay)));
   const amount=n(bet.score)>0?stake*(entryQuote(bet.score)-1):-stake;
   bank=Math.round((bank+amount)*100)/100;
   if(betDay===day){dayProfit=Math.round((dayProfit+amount)*100)/100;if(n(bet.score)>0)wins++;else losses++;}
 }
 if(!official||officialDay>day){
   const earlier=finished.filter(b=>romeDate(b.created_at)<day);
   dayOpening=opening;
   for(const bet of earlier){
     const savedStake=stakes.get(String(bet.match_id));
     const stake=String(bet.created_at)>=NEW_RULE_START_UTC?(savedStake>0?savedStake:newStakeForSignal(bet)):(String(bet.created_at)>=FIXED_30_START_UTC?30:(String(bet.created_at)>=PROGRESSION_START_UTC&&savedStake>0?savedStake:fixedStakeForDay(romeDate(bet.created_at))));
     dayOpening=Math.round((dayOpening+(n(bet.score)>0?stake*(entryQuote(bet.score)-1):-stake))*100)/100;
   }
 }
 if(official&&officialDay<day){dayOpening=Math.round((bank-dayProfit)*100)/100;}
 for(const bet of all)if(romeDate(bet.created_at)===day&&n(bet.message_id)>=QUALIFIED_OFFSET&&/^\d+$/.test(String(bet.match_id)))pending++;
 const officialToday=official&&day===officialDay;
 const winProfit=officialToday?n(official.shots)/100:null;
 const lossAmount=officialToday?n(official.sot)/100:null;
 const total=wins+losses,rate=total?Math.round(wins/total*1000)/10:0;
 const message='⚽ <b>MBRAIN BETMATRIX — SOCCERTREND</b>\n'+
 '📊 <b>'+(officialToday?'RECAP UFFICIALE RETTIFICATO':'RECAP GIORNALIERO')+'</b>\n'+
 '📅 '+day.split('-').reverse().join('/')+'\n\n'+
 '☑ WIN: <b>'+wins+'</b>\n❌ LOSS: <b>'+losses+'</b>\n🎯 WIN RATE: <b>'+rate.toFixed(1).replace('.',',')+'%</b>\n'+
 (officialToday?'💰 Profitto WIN: <b>+'+euro(winProfit)+'</b>\n📉 Perdite LOSS: <b>−'+euro(lossAmount)+'</b>\n':'')+
 '\n🟢 <b>PROFITTO GIORNALIERO: '+(dayProfit>=0?'+':'')+euro(dayProfit)+'</b>\n\n'+
 '━━━━━━━━━━━━━━\n💼 <b>SITUAZIONE CASSA</b>\n\n'+
 'Cassa precedente: '+euro(dayOpening)+'\nRisultato giornata: '+(dayProfit>=0?'+':'')+euro(dayProfit)+'\n\n'+
 '💚 <b>CASSA ATTUALE: '+euro(bank)+'</b>\n━━━━━━━━━━━━━━\n\n'+
 '🚀 MBrain – BetMatrix SoccerTrend\n'+
 'https://mbrain-tracker.vercel.app/home-odds.html';
 // Modifica il recap Telegram originale anziché inviare un duplicato.
 const sent=editExisting&&priorMarker&&n(priorMarker.message_id)<0
   ?await telegramEdit(Math.abs(n(priorMarker.message_id)),message)
   :await telegramSend(message);
 if(editExisting&&priorMarker){
   await db(`soccertrend_signals?match_id=eq.${encodeURIComponent('DAILY_REPORT_'+day)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({score:Math.round(bank*100)})});
 }
 if(!(await dailyMarker(day)))await claimSignal({match_id:'DAILY_REPORT_'+day,message_id:-Math.abs(n(sent.message_id)||1),home:'SOCCERTREND',away:day,start_home_goals:0,start_away_goals:0,start_goals:0,signal_minute:0,market:'DAILY_REPORT',score:Math.round(bank*100),corners:0,touches:0,big_chances:0,shots:0,sot:0});
 return {day,wins,losses,winRate:rate,profit:dayProfit,opening:dayOpening,closing:bank,official:!!officialToday,telegramMessageId:sent.message_id,pending,regularStake:50,lossStreakStake:70,lateFromMinute:89,lateStake:20};
}
async function maybeSendDailyReport(){
 // Rettifica una sola volta il recap già pubblicato il 27/11, mantenendo lo stesso messaggio.
 // Il marker della vecchia cassa (1635,20) identifica la correzione ancora da eseguire.
 const wrong=await dailyMarker('2026-11-27');
 if(wrong&&n(wrong.score)===163520&&n(wrong.message_id)<0){
   await sendDailyReport('2026-11-27',true,true);
 }
 const now=romeParts();if(now.date<DAILY_TRACKING_START)return null;const prior=previousRomeDay(now.date);if(prior>=DAILY_TRACKING_START&&(now.hour>0||(now.hour===0&&now.minute>=10))&&!await dailyMarker(prior))return await sendDailyReport(prior,false);return null}
async function claimSignal(row){try{const d=await db('soccertrend_signals',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});return Array.isArray(d)&&d[0]?d[0]:row}catch(e){if(e.code==='23505')return null;throw e}}
async function setMessageId(matchId,messageId){await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({message_id:messageId})})}
async function markSettled(matchId,messageId,score,result){const marker=messageId?-Math.abs(telegramMessageId(messageId)):-1;const body={message_id:marker};if(hasEntryQuote(score))body.score=settledScore(score,result);await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(body)})}
async function deleteSignal(matchId){await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}`,{method:'DELETE',headers:{Prefer:'return=minimal'}})}
async function addResult(result){const rows=await db('soccertrend_stats?id=eq.1&select=*')||[],s=rows[0]||{wins:0,losses:0};const body=result==='WIN'?{wins:n(s.wins)+1,updated_at:new Date().toISOString()}:{losses:n(s.losses)+1,updated_at:new Date().toISOString()};await db('soccertrend_stats?id=eq.1',{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(body)});return{wins:result==='WIN'?n(s.wins)+1:n(s.wins),losses:result==='LOSS'?n(s.losses)+1:n(s.losses)}}
async function scanCandidates(matches,existing=[]){
  const seen=new Set(existing.map(row=>String(row.match_id)));
  const candidates=matches.filter(match=>{
    const id=String(match.matchId),minute=minuteNumber(match.minute);
    if(seen.has(id)||minute<25||minute>MAX_SIGNAL_MINUTE)return false;
    seen.add(id);
    return true;
  });
  async function check(match){
    const id=String(match.matchId),liveMinute=minuteNumber(match.minute);
    const info={id,match:`${match.home} - ${match.away}`,minute:liveMinute,score:null};
    try{
      const detail=await football({matchId:id,liveMinute});
      if(String(detail.matchId)!==id)throw Error('Partita diversa nel dettaglio live');
      const espn=detail.provider==='ESPN_FALLBACK';
      if(espn){
        const {overScore,stats}=detail;
        Object.assign(info,{minute:detail.minute,score:overScore.score,threshold:overScore.threshold,
          model:overScore.model,exclusionReason:overScore.reason});
        if(!overScore.eligible)return {info};
        const {homeGoals,awayGoals,minute}=detail;
        const over={score:overScore.score,market:`Over ${overMarket(homeGoals,awayGoals)}`,
          corners:stats.corners.total,shots:stats.totalShots.total,sot:stats.shotsOnTarget.total};
        return {info,qualified:{match:{...match,homeGoals,awayGoals},id,minute,over,espn}};
      }
      if(detail.hasStats===false||detail.signalEligible===false||detail.degraded===true||
          ![match.homeGoals,match.awayGoals].every(Number.isInteger)){
        return {info:{...info,exclusionReason:'insufficient_verified_live_stats'}};
      }
      const over=calculateScore(liveMinute,detail.stats||{},match.homeGoals,match.awayGoals,detail.recent15||{});
      Object.assign(info,{score:over.score,market:over.market,shots:over.shots,sot:over.sot,corners:over.corners});
      if(over.score<84)return {info:{...info,exclusionReason:'score_below_84'}};
      return {info,qualified:{match,id,minute:liveMinute,over,espn}};
    }catch(error){return {info:{...info,error:String(error?.message||error)}}}
  }
  const checked=[],qualified=[];
  // Bound parallel requests while giving every candidate a chance in each cycle.
  for(let i=0;i<candidates.length;i+=8){
    for(const result of await Promise.all(candidates.slice(i,i+8).map(check))){
      checked.push(result.info);
      if(result.qualified)qualified.push(result.qualified);
    }
  }
  qualified.sort((a,b)=>b.over.score-a.over.score||a.id.localeCompare(b.id));
  return {candidates,checked,qualified};
}
module.exports=async(req,res)=>{try{
const dryRun=String(req.query?.dryRun||'')==='1';
res.setHeader('Cache-Control','no-store');
if(!dryRun&&process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=='production'){
  return res.status(403).json({success:false,error:'Usare dryRun=1 fuori produzione'});
}
if(dryRun){
  const feed=await football();
  const {candidates,checked,qualified}=await scanCandidates(feed.liveMatches||[]);
  return res.status(200).json({success:true,mode:'DRY_RUN',candidates:candidates.length,qualified:qualified.length,checked});
}
if(req.query?.reportDay){const day=String(req.query.reportDay);const force=String(req.query.forceReport||'')==='1';const report=await sendDailyReport(day,force);return res.status(200).json({success:true,manualReport:true,report})}if(req.query?.test==='1'){await telegramSend('✅ <b>SoccerTrend Telegram attivo</b>\n\nScanner SoccerTrend attivo. Invio operativo alla conferma della quota.');return res.status(200).json({success:true,mode:'TEST'})}const feed=await football(),matches=Array.isArray(feed.liveMatches)?feed.liveMatches:[],allMatches=Array.isArray(feed.allMatches)?feed.allMatches:matches,settled=[];let existing=await openSignals(),settlementOps=0;const settlementFeed=await settlementMatches(existing,allMatches);for(const sig of existing){const current=settlementFeed.matches.get(String(sig.match_id));if(!current)continue;if(current.cancelled){if(!sig.message_id){await deleteSignal(sig.match_id);settled.push({id:sig.match_id,result:'VOID'})}continue}if(![current.homeGoals,current.awayGoals].every(Number.isInteger))continue;const goals=current.homeGoals+current.awayGoals;let result='';if(goals>n(sig.start_goals))result='WIN';else if(current.finished)result='LOSS';if(!result)continue;if(n(sig.message_id)<0)continue;if(settlementOps>=5)continue;settlementOps++;try{let editResult=null;if(sig.message_id){const newer=await db(`soccertrend_signals?match_id=eq.${encodeURIComponent('STAKE_'+sig.match_id)}&select=corners,touches&limit=1`)||[];const stakeRows=newer.length?newer:(await db(`soccertrend_signals?match_id=eq.${encodeURIComponent('KELLY_STAKE_'+sig.match_id)}&select=corners,touches&limit=1`)||[]);if(stakeRows.length){sig.entryStake=n(stakeRows[0].corners)/100;sig.entryKelly=!newer.length&&n(stakeRows[0].touches)===1;}editResult=await telegramEdit(telegramMessageId(sig.message_id),signalText(sig,result));}let stats=null;if(!editResult?.notModified&&isWinrateEligible(sig.message_id))stats=await addResult(result);await markSettled(sig.match_id,sig.message_id,sig.score,result);settled.push({id:sig.match_id,result,stats,removed:false,keptAsHistory:true,alreadyEdited:!!editResult?.notModified})}catch(e){settled.push({id:sig.match_id,result,error:String(e?.message||e)})}}
await cleanupLateQueued();
existing=await openSignals();
const {candidates,checked,qualified}=await scanCandidates(matches,existing);
const alerts=[];
for(const {match,id,minute,over,espn} of qualified.slice(0,MAX_ALERTS_PER_CYCLE)){
  const row={match_id:id,message_id:null,home:match.home,away:match.away,
    start_home_goals:match.homeGoals,start_away_goals:match.awayGoals,start_goals:match.homeGoals+match.awayGoals,
    signal_minute:minute,market:over.market,score:over.score,corners:over.corners,
    ...(espn?{}:{touches:over.touches,big_chances:over.big}),shots:over.shots,sot:over.sot};
  if(await claimSignal(row)){
    alerts.push({id,score:over.score,market:over.market,match:`${match.home} - ${match.away}`,queued:true,telegramSent:false});
  }
}
const dailyReport=await maybeSendDailyReport();const statsRows=await db('soccertrend_stats?id=eq.1&select=wins,losses')||[];return res.status(200).json({success:true,mode:'OVER_SCORE_V11_MAX79_PROGRESSION50_70',telegramThreshold:84,espnThreshold:espnThreshold(process.env.SOCCERTREND_ESPN_THRESHOLD),recentPressureRequired:false,cumulativeFallback:false,maxAlertsPerCycle:MAX_ALERTS_PER_CYCLE,excludedByScore:checked.filter(x=>x.exclusionReason==='score_below_84').length,qualifiedNotQueuedThisCycle:Math.max(0,qualified.length-MAX_ALERTS_PER_CYCLE),telegramOnlyOnEntry:true,live:matches.length,candidates:candidates.length,qualified:qualified.length,alerts,settled,settlementHistoryDaysChecked:settlementFeed.historyDaysChecked,settlementHistoryErrors:settlementFeed.errors,openSignals:(await openSignals()).length,dailyBankroll:{start:DAILY_START_BANKROLL,stake:DAILY_STAKE,stakeChangedOn:STAKE_CHANGE_DAY,progressionFrom:PROGRESSION_START_UTC,lossStreakStake:70,previousStake:20,trackingFrom:DAILY_TRACKING_START,maxMinute:MAX_SIGNAL_MINUTE,lastReport:dailyReport},stats:statsRows[0]||{wins:0,losses:0},checked})}catch(error){return res.status(500).json({success:false,error:String(error?.message||error)})}}
const { isEspnId, isLfaId, lfaCandidate, isMatchRow, pitchCandidate, attackingBonus } = require('../lib/soccertrend-signal');
const QUALIFIED_OFFSET=1000000000;
const MAX_SIGNAL_MINUTE=99; // includes stoppage-time opportunities
const TELEGRAM_THRESHOLD=78;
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
// Preserve the base score and add a capped bonus only for the measured alternative window.
function calculateScore(minute,stats,hg,ag,recent15={}){
  const readTotal=key=>n(stats?.[key]?.total??(n(stats?.[key]?.home)+n(stats?.[key]?.away)));
  const corners=readTotal('corners'),shots=readTotal('totalShots'),sot=readTotal('shotsOnTarget');
  const recentAvailable=recent15?.available===true&&['ESPN_SNAPSHOT_DELTA','PITCHAPI_SHOT_EVENTS','VERIFIED_COUNTER_WINDOW','MEASURED_ATTACKING_WINDOW','LFA_SNAPSHOT_DELTA'].includes(recent15?.method);
  const recentShots=recentAvailable?n(recent15.shots):0;
  const recentSot=recentAvailable?n(recent15.shotsOnTarget):0;
  const recentCorners=recentAvailable?n(recent15.corners):0;
  const pace=Math.max(25,minute||25);
  let score=0;
  score+=Math.min(18,corners*2.5);
  if(shots>0&&shots<60)score+=Math.min(12,(shots/pace*90)*.45);
  if(sot>0&&sot<=25)score+=Math.min(12,(sot/pace*90)*1.05);
  if(minute>=30&&minute<=70)score+=12;
  else if(minute>=25&&minute<=78)score+=9;
  else if(minute<=84)score+=5;
  else score-=8;
  const goals=n(hg)+n(ag);
  if(goals<=2)score+=6;else if(goals===3)score+=3;
  if(corners<3)score-=18;else if(corners>=8)score+=5;
  if(recentAvailable){
    score+=Math.min(15,recentShots*2.5);
    score+=Math.min(15,recentSot*5);
    score+=Math.min(5,recentCorners*2.5);
  }
  const baseScore=Math.max(0,Math.min(100,Math.round(score)));
  const bonus=attackingBonus(recent15);
  score=Math.max(0,Math.min(100,Math.round(score+bonus)));
  const recentPressure=recentAvailable&&recentShots>=4&&recentSot>=2;
  return {score,baseScore,bonus,method:recentAvailable?recent15.method:null,market:`Over ${overMarket(hg,ag)}`,corners,touches:readTotal('touchesBox'),big:readTotal('bigChances'),
    shots,sot,recentShots,recentSot,recentCorners,recentBig:0,recentXg:recent15.xg??null,
    recentAvailable,recentPressure};
}
function telegramConfig(){const token=process.env.TELEGRAM_BOT_TOKEN,chatId=process.env.TELEGRAM_CHAT_ID;if(!token||!chatId)throw new Error('Telegram env mancanti');return{token,chatId}}
async function telegramSend(text){const{token,chatId}=telegramConfig(),r=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chatId,text,parse_mode:'HTML',disable_web_page_preview:true})}),d=await r.json();if(!r.ok||!d.ok)throw new Error(`Telegram: ${JSON.stringify(d).slice(0,500)}`);return d.result}
async function telegramEdit(messageId,text){const{token,chatId}=telegramConfig(),r=await fetch(`https://api.telegram.org/bot${token}/editMessageText`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chatId,message_id:messageId,text,parse_mode:'HTML',disable_web_page_preview:true,reply_markup:{inline_keyboard:[]}})}),d=await r.json();if((r.status===400||d?.error_code===400)&&String(d?.description||'').toLowerCase().includes('message is not modified'))return{message_id:messageId,notModified:true};if(!r.ok||!d.ok)throw new Error(`Telegram edit: ${JSON.stringify(d).slice(0,500)}`);return d.result}
async function getJson(url){const r=await fetch(url,{cache:'no-store'}),text=await r.text();let d;try{d=JSON.parse(text)}catch{throw new Error(`API ${r.status}: risposta non JSON ${text.slice(0,180)}`)}if(!r.ok||!d?.success)throw new Error(`API ${r.status}: ${JSON.stringify(d).slice(0,500)}`);return d}
const escapeTelegram=value=>String(value??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function signalText(s,result=''){const resultLine=result==='WIN'?'\n\n✅ <b>WIN — GOL ARRIVATO DOPO IL SEGNALE</b>':result==='LOSS'?'\n\n❌ <b>LOSS — NESSUN ALTRO GOL</b>':'';const q=entryQuote(s.score),quoteLine=q?`\n💰 Quota ingresso: <b>${q.toFixed(2)}</b>`:'';const stakeLine=s.entryStake!=null?`\n🎯 <b>Stake ingresso: ${Number(s.entryStake).toFixed(2)} €</b>`:'';return`🔥 💻<b>BetMatrix</b>💻 🔥 — <b>SEGNALE FORTE</b>\n\n⚽ <b>${escapeTelegram(s.home)} - ${escapeTelegram(s.away)}</b>\n⏱ ${s.signal_minute}' | ${s.start_home_goals}-${s.start_away_goals}\n🎯 Mercato: <b>${s.market}</b>\n📊 Over Score: <b>${scoreDisplay(s.score)}/100</b>${quoteLine}${stakeLine}\n\n🚩 Corner: <b>${s.corners}</b>${isLfaId(s.match_id)?'':'\n📦 Tocchi in area: <b>'+s.touches+'</b>\n⭐ Big chances: <b>'+s.big_chances+'</b>'}\n🥅 Tiri: <b>${n(s.shots)}</b> • in porta: <b>${n(s.sot)}</b>${resultLine}\n\n🔥 💻<b>BetMatrix</b>💻 🔥`}
function supaConfig(){const url=process.env.SUPABASE_URL||'https://aihwrkqfzhwedqdbxbxh.supabase.co',key=process.env.SOCCERTREND_SUPABASE_SECRET_KEY;if(!key)throw new Error('Manca SOCCERTREND_SUPABASE_SECRET_KEY su Vercel');return{url,key}}
async function db(path,opts={}){const{url,key}=supaConfig(),r=await fetch(`${url}/rest/v1/${path}`,{...opts,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',...(opts.headers||{})}}),text=await r.text();if(!r.ok)throw new Error(`Supabase ${r.status}: ${text.slice(0,400)}`);return text?JSON.parse(text):null}
async function openSignals(){return await db('soccertrend_signals?select=*&or=(message_id.is.null,message_id.gte.0)&order=signal_minute.desc&limit=1000')||[]}

function previousRomeDay(day){const [y,m,d]=day.split('-').map(Number);return new Date(Date.UTC(y,m-1,d)-86400000).toISOString().slice(0,10)}
async function settlementMatches(base,existing,currentMatches){
  // Fetch the original match days for pending bets. A match finishing across midnight
  // will no longer disappear from the today's-only FotMob feed.
  const byId=new Map(currentMatches.map(m=>[String(m.matchId),m]));
  const lfa=existing.filter(sig=>isLfaId(sig.match_id)&&!byId.has(sig.match_id)).slice(0,5);
  await Promise.allSettled(lfa.map(async sig=>{
    const d=await getJson(base+'/api/footballfree?liveFeed=1&readOnly=1&matchId='+encodeURIComponent(sig.match_id));
    if(d.matchId===sig.match_id&&d.resultVerified===true){
      byId.set(sig.match_id,{...d,homeGoals:d.homeGoals,awayGoals:d.awayGoals});
    }
  }));
  const currentDay=romeParts().date;
  const needed=new Set();
  for(const sig of existing){
    if(isLfaId(sig.match_id)||!sig.created_at||n(sig.message_id)<0||byId.has(String(sig.match_id)))continue;
    const day=romeDate(sig.created_at);
    if(day>currentDay)continue;
    needed.add(day);
    needed.add(previousRomeDay(day)); // kickoff may have been on previous local date
  }
  // Process the oldest unresolved match days first if there is a large backlog.
  const days=[...needed].filter(d=>d<=currentDay).sort().slice(0,12);
  const errors=[];
  for(const day of days){
    try{
      const feed=await getJson(`${base}/api/footballfree?date=${day.replace(/-/g,'')}`);
      for(const match of feed.allMatches||[])if(!byId.has(String(match.matchId)))byId.set(String(match.matchId),match);
      if(feed.provider!=='ESPN_FALLBACK'&&existing.some(row=>isEspnId(row.match_id)&&!byId.has(String(row.match_id)))){
        const espn=await getJson(`${base}/api/footballfree?provider=espn&date=${day.replace(/-/g,'')}`);
        for(const match of espn.allMatches||[])if(!byId.has(String(match.matchId)))byId.set(String(match.matchId),match);
      }
    }catch(e){errors.push({date:day,error:String(e?.message||e)})}
  }
  return {matches:byId,errors,historyDaysChecked:days.length};
}

async function cleanupLateQueued(){try{await db(`soccertrend_signals?created_at=lt.${encodeURIComponent('2026-10-26T23:00:00.000Z')}`,{method:'DELETE',headers:{Prefer:'return=minimal'}});await db(`soccertrend_signals?signal_minute=gte.80&message_id=is.null&and=(match_id.not.like.espn:*,match_id.not.like.lfa:*)`,{method:'DELETE',headers:{Prefer:'return=minimal'}});const cutoff=new Date(Date.now()-6*60*60*1000).toISOString();await db(`soccertrend_signals?message_id=is.null&created_at=lt.${encodeURIComponent(cutoff)}`,{method:'DELETE',headers:{Prefer:'return=minimal'}})}catch(e){console.error('cleanupLateQueued',e)}}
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
 const finished=all.filter(r=>isMatchRow(r)&&n(r.message_id)<0&&hasEntryQuote(r.score)&&entryQuote(r.score)>1)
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
 for(const bet of all)if(romeDate(bet.created_at)===day&&n(bet.message_id)>=QUALIFIED_OFFSET&&isMatchRow(bet))pending++;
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
async function claimSignal(row){try{const d=await db('soccertrend_signals',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify(row)});return Array.isArray(d)&&d[0]?d[0]:row}catch(e){if(String(e.message).includes('23505')||String(e.message).includes('409'))return null;throw e}}
async function setMessageId(matchId,messageId){await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({message_id:messageId})})}
async function markSettled(matchId,messageId,score,result){const marker=messageId?-Math.abs(telegramMessageId(messageId)):-1;const body={message_id:marker};if(hasEntryQuote(score))body.score=settledScore(score,result);await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(body)})}
async function deleteSignal(matchId){await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}`,{method:'DELETE',headers:{Prefer:'return=minimal'}})}
async function addResult(result){const rows=await db('soccertrend_stats?id=eq.1&select=*')||[],s=rows[0]||{wins:0,losses:0};const body=result==='WIN'?{wins:n(s.wins)+1,updated_at:new Date().toISOString()}:{losses:n(s.losses)+1,updated_at:new Date().toISOString()};await db('soccertrend_stats?id=eq.1',{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify(body)});return{wins:result==='WIN'?n(s.wins)+1:n(s.wins),losses:result==='LOSS'?n(s.losses)+1:n(s.losses)}}
async function scanMatches(base,matches,existing=[],dryRun=false){
  const seen=new Set(existing.map(row=>String(row.match_id)));
  const pairKey=row=>[row.home,row.away].map(value=>String(value||'').normalize('NFD')
    .replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]/g,'')).join(':');
  const held=new Set(existing.map(pairKey));
  const heldLfa=new Set(existing.filter(row=>isLfaId(row.match_id)).map(pairKey));
  const wantLfa=matches.some(match=>isLfaId(match.matchId)&&minuteNumber(match.minute)>=25);
  let sampleIds=new Set();
  if(wantLfa&&!dryRun){
    const lower=new Date(Date.now()-25*60000).toISOString();
    const upper=new Date(Date.now()-10*60000).toISOString();
    try{
      const history=await db('soccertrend_espn_snapshots?select=match_id&match_id=like.lfa:*&observed_minute=gte.'+
        encodeURIComponent(lower)+'&observed_minute=lte.'+encodeURIComponent(upper)+'&limit=250');
      sampleIds=new Set((history||[]).map(row=>row.match_id));
    }catch{/* Existing sources keep scanning when snapshot storage is unavailable. */}
  }
  let lfaCount=0;
  const candidates=matches.filter(match=>{
    const id=String(match.matchId),minute=minuteNumber(match.minute);
    if(seen.has(id)||heldLfa.has(pairKey(match))||minute<25||minute>MAX_SIGNAL_MINUTE)return false;
    if(isLfaId(id)){
      if(held.has(pairKey(match))||lfaCount>=2||(!dryRun&&!sampleIds.has(id)))return false;
      lfaCount++;
    }
    seen.add(id);
    return true;
  }).slice(0,24);
  const checked=[],qualified=[];
  async function check(match){
    const id=String(match.matchId),espn=isEspnId(id),lfa=isLfaId(id),liveMinute=minuteNumber(match.minute);
    const info={id,match:`${match.home} - ${match.away}`,minute:liveMinute};
    try{
      const detail=await getJson(`${base}/api/footballfree?matchId=${encodeURIComponent(id)}${lfa?'&readOnly=1&liveFeed=1':('&liveMinute='+liveMinute+((espn||dryRun)?'&readOnly=1':''))}`);
      if((espn&&!pitchCandidate(detail,id,match.homeGoals,match.awayGoals))||
          (lfa&&!lfaCandidate(detail,id,match.homeGoals,match.awayGoals))){
        return {info:{...info,exclusionReason:'verified_stats_required'}};
      }
      const minute=(espn||lfa)?minuteNumber(detail.minute):liveMinute||minuteNumber(detail.minute);
      if((espn||lfa)&&(minute<25||minute>MAX_SIGNAL_MINUTE))return {info:{...info,exclusionReason:'minute_outside_window'}};
      const over=calculateScore(minute,detail.stats||{},match.homeGoals,match.awayGoals,(espn?detail.signalRecent15:detail.recent15)||{});
      Object.assign(info,{minute,score:over.score,baseScore:over.baseScore,attackingBonus:over.bonus,recentMethod:over.method,market:over.market,shots:over.shots,sot:over.sot,
        corners:over.corners,recentShots:over.recentShots,recentSot:over.recentSot,recentPressure:over.recentPressure});
      if(!over.recentAvailable)return {info:{...info,exclusionReason:'recent15_missing'}};
      if(!over.recentPressure)return {info:{...info,exclusionReason:'recent15_pressure_unconfirmed'}};
      if(over.score<TELEGRAM_THRESHOLD)return {info:{...info,exclusionReason:'score_below_'+TELEGRAM_THRESHOLD}};
      return {info,qualified:{match,id,minute,over}};
    }catch(error){return {info:{...info,error:String(error?.message||error)}}}
  }
  for(let i=0;i<candidates.length;i+=6){
    for(const result of await Promise.all(candidates.slice(i,i+6).map(check))){
      checked.push(result.info);
      if(result.qualified)qualified.push(result.qualified);
    }
  }
  return {candidates,checked,qualified};
}
module.exports=async(req,res)=>{try{
const dryRun=String(req.query?.dryRun||'')==='1';
res.setHeader('Cache-Control','no-store');
if(!dryRun&&process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=='production')return res.status(403).json({success:false,error:'Usare dryRun=1 fuori produzione'});
const protocol=(req.headers['x-forwarded-proto']||'https').split(',')[0],host=req.headers.host,base=`${protocol}://${host}`;
if(dryRun){
  const feed=await getJson(`${base}/api/footballfree?liveFeed=1`);
  const {candidates,checked,qualified}=await scanMatches(base,feed.liveMatches||[],[],true);
  return res.status(200).json({success:true,mode:'DRY_RUN',telegramThreshold:TELEGRAM_THRESHOLD,candidates:candidates.length,qualified:qualified.length,checked});
}
if(req.query?.reportDay){const day=String(req.query.reportDay);const force=String(req.query.forceReport||'')==='1';const report=await sendDailyReport(day,force);return res.status(200).json({success:true,manualReport:true,report})}if(req.query?.test==='1'){await telegramSend('✅ <b>SoccerTrend Telegram attivo</b>\n\nFiltro pressione recente attivo. Un solo segnale migliore per ciclo.');return res.status(200).json({success:true,mode:'TEST'})}const feed=await getJson(`${base}/api/footballfree?liveFeed=1`),matches=Array.isArray(feed.liveMatches)?feed.liveMatches:[],allMatches=Array.isArray(feed.allMatches)?feed.allMatches:matches,settled=[];let existing=await openSignals(),settlementOps=0;const settlementFeed=await settlementMatches(base,existing,allMatches);for(const sig of existing){const current=settlementFeed.matches.get(String(sig.match_id));if(!current)continue;if(![current.homeGoals,current.awayGoals].every(Number.isInteger))continue;const goals=current.homeGoals+current.awayGoals;let result='';if(goals>n(sig.start_goals))result='WIN';else if(current.finished)result='LOSS';else if(current.cancelled){await deleteSignal(sig.match_id);settled.push({id:sig.match_id,result:'VOID'});continue}if(!result)continue;if(n(sig.message_id)<0)continue;if(settlementOps>=5)continue;settlementOps++;try{let editResult=null;if(sig.message_id){const newer=await db(`soccertrend_signals?match_id=eq.${encodeURIComponent('STAKE_'+sig.match_id)}&select=corners,touches&limit=1`)||[];const stakeRows=newer.length?newer:(await db(`soccertrend_signals?match_id=eq.${encodeURIComponent('KELLY_STAKE_'+sig.match_id)}&select=corners,touches&limit=1`)||[]);if(stakeRows.length){sig.entryStake=n(stakeRows[0].corners)/100;sig.entryKelly=!newer.length&&n(stakeRows[0].touches)===1;}editResult=await telegramEdit(telegramMessageId(sig.message_id),signalText(sig,result));}let stats=null;if(!editResult?.notModified&&isWinrateEligible(sig.message_id))stats=await addResult(result);await markSettled(sig.match_id,sig.message_id,sig.score,result);settled.push({id:sig.match_id,result,stats,removed:false,keptAsHistory:true,alreadyEdited:!!editResult?.notModified})}catch(e){settled.push({id:sig.match_id,result,error:String(e?.message||e)})}}
await cleanupLateQueued();
existing=await openSignals();
const {candidates,checked,qualified}=await scanMatches(base,matches,existing);
const alerts=[];
qualified.sort((a,b)=>b.over.score-a.over.score);for(const candidate of qualified.slice(0,MAX_ALERTS_PER_CYCLE)){const{match,id,minute,over}=candidate;const row={match_id:id,message_id:null,home:match.home,away:match.away,start_home_goals:n(match.homeGoals),start_away_goals:n(match.awayGoals),start_goals:n(match.homeGoals)+n(match.awayGoals),signal_minute:minute,market:over.market,score:over.score,corners:over.corners,touches:over.touches,big_chances:over.big,shots:over.shots,sot:over.sot};const claimed=await claimSignal(row);if(claimed){alerts.push({id,score:over.score,market:over.market,match:`${match.home} - ${match.away}`,recentBig:over.recentBig,recentSot:over.recentSot,pressureMode:over.recentPressure?'recent15':(over.recentShots===0&&over.recentSot===0&&over.recentBig===0&&over.recentXg===0?'fallback_or_missing':'not_confirmed'),queued:true,telegramSent:false})}}
const dailyReport=await maybeSendDailyReport();const statsRows=await db('soccertrend_stats?id=eq.1&select=wins,losses')||[];return res.status(200).json({success:true,mode:'VERIFIED_RECENT15',telegramThreshold:TELEGRAM_THRESHOLD,recentPressureRequired:true,cumulativeFallback:false,maxAlertsPerCycle:MAX_ALERTS_PER_CYCLE,excludedByScore:checked.filter(x=>x.exclusionReason==='score_below_'+TELEGRAM_THRESHOLD).length,qualifiedNotQueuedThisCycle:Math.max(0,qualified.length-MAX_ALERTS_PER_CYCLE),telegramOnlyOnEntry:true,live:matches.length,candidates:candidates.length,qualified:qualified.length,alerts,settled,settlementHistoryDaysChecked:settlementFeed.historyDaysChecked,settlementHistoryErrors:settlementFeed.errors,openSignals:(await openSignals()).length,dailyBankroll:{start:DAILY_START_BANKROLL,stake:DAILY_STAKE,stakeChangedOn:STAKE_CHANGE_DAY,progressionFrom:PROGRESSION_START_UTC,lossStreakStake:70,previousStake:20,trackingFrom:DAILY_TRACKING_START,maxMinute:MAX_SIGNAL_MINUTE,lastReport:dailyReport},stats:statsRows[0]||{wins:0,losses:0},checked})}catch(error){return res.status(500).json({success:false,error:String(error?.message||error)})}}
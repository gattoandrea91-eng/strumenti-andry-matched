const { isEspnId, isLfaId, lfaCandidate, isMatchRow, pitchCandidate } = require('../lib/soccertrend-signal');
const crypto=require('crypto');
const ENHANCER_KEY_SHA256='e85db21e497769c876fe7e5c129b2fdc31072b9e4816bb8ff02140c0b4c4eedd';
const QUALIFIED_OFFSET=1000000000;
const MIN_WINRATE_ODDS=1.50;
const LATE_MINUTE=89;
const MAX_SIGNAL_MINUTE=99; // 90+ recupero incluso
const LATE_MIN_ODDS=2.5;
const AUTHORIZED_USER_ID='1041101935';
function n(v){const x=Number(v);return Number.isFinite(x)?x:0}
function scoreDisplay(v){const x=Math.abs(n(v));return x>=10000?Math.floor(x/10000):x}
function encodeEntryScore(score,quote){return scoreDisplay(score)*10000+Math.round(Number(quote)*100)}
function entryRules(s){const late=n(s?.signal_minute)>=LATE_MINUTE;return{late,minOdds:late?LATE_MIN_ODDS:MIN_WINRATE_ODDS,stake:0}}
// Preserve previously saved entry stakes. New entries: 50 normal, 70 after 2
// consecutive settled losses, 20 from the 89th minute regardless of streak.
const PROGRESSION_START_UTC='2026-11-22T02:21:00.000Z';
function quoteFromScore(score){const x=Math.abs(n(score));return x>=10000?(x%10000)/100:0}
async function progressiveStake(minute){
 if(n(minute)>=LATE_MINUTE)return {stake:20,consecutiveLosses:0,method:'FIXED_20_FROM_89'};
 const rows=await db(`soccertrend_signals?select=match_id,score,created_at,message_id,market&created_at=gte.${encodeURIComponent(PROGRESSION_START_UTC)}&message_id=lt.0&order=created_at.asc&limit=1000`)||[];
 let streak=0;
 for(const r of rows){
   if(!isMatchRow(r)||quoteFromScore(r.score)<=1)continue;
   streak=n(r.score)>0?0:streak+1;
 }
 return {stake:streak>=2?70:50,consecutiveLosses:streak,method:'FIXED_50_AFTER_2_LOSSES_70_UNTIL_WIN'};
}
function quoteSource(raw){return String(raw||'BETFAIR').toUpperCase()==='22PLAY'?'22PLAY':'BETFAIR'}
function quoteSourceLabel(raw){return quoteSource(raw)==='22PLAY'?'22Play':'Betfair Exchange'}
function safeDirectUrl(raw,source){const u=String(raw||'').trim();if(!/^https:\/\//i.test(u))return'';try{const h=new URL(u).hostname.toLowerCase();if(quoteSource(source)==='22PLAY')return(h==='22play8.com'||h.endsWith('.22play8.com'))?u:'';return(h==='betfair.it'||h.endsWith('.betfair.it')||h==='betfair.com'||h.endsWith('.betfair.com'))?u:''}catch{return''}}
function authorized(req){const k=String(req.headers['x-enhancer-key']||'');if(!k)return false;const h=crypto.createHash('sha256').update(k).digest('hex');try{return crypto.timingSafeEqual(Buffer.from(h),Buffer.from(ENHANCER_KEY_SHA256))}catch{return false}}
function telegramConfig(){const token=process.env.TELEGRAM_BOT_TOKEN,chatId=process.env.TELEGRAM_CHAT_ID;if(!token||!chatId)throw new Error('Telegram env mancanti');return{token,chatId}}
async function tg(method,body){const{token}=telegramConfig(),r=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),d=await r.json();if(!r.ok||!d.ok)throw new Error(`${method}: ${JSON.stringify(d).slice(0,500)}`);return d.result}
async function telegramSend(text,replyMarkup){const{chatId}=telegramConfig(),body={chat_id:chatId,text,parse_mode:'HTML',disable_web_page_preview:true};if(replyMarkup)body.reply_markup=replyMarkup;return await tg('sendMessage',body)}
async function telegramEdit(messageId,text,replyMarkup){const{chatId}=telegramConfig(),body={chat_id:chatId,message_id:messageId,text,parse_mode:'HTML',disable_web_page_preview:true};if(replyMarkup)body.reply_markup=replyMarkup;try{return await tg('editMessageText',body)}catch(e){if(String(e.message).toLowerCase().includes('message is not modified'))return{message_id:messageId,notModified:true};throw e}}
async function answerCallback(id,text,show_alert=false){try{return await tg('answerCallbackQuery',{callback_query_id:id,text,show_alert})}catch{return null}}
async function removeKeyboard(chatId,messageId){try{return await tg('editMessageReplyMarkup',{chat_id:chatId,message_id:messageId,reply_markup:{inline_keyboard:[]}})}catch{return null}}
async function sendAudit(chatId,messageId,text){try{return await tg('sendMessage',{chat_id:chatId,reply_to_message_id:messageId,text,parse_mode:'HTML',disable_web_page_preview:true})}catch{return null}}
async function setupWebhook(req){const proto=(req.headers['x-forwarded-proto']||'https').split(',')[0],host=req.headers.host,url=`${proto}://${host}/api/soccertrend-betfair-enhancer`;const result=await tg('setWebhook',{url,allowed_updates:['callback_query'],drop_pending_updates:false});return{url,result}}
async function handleCallback(cq){const fromId=String(cq?.from?.id||''),data=String(cq?.data||''),msg=cq?.message,chatId=msg?.chat?.id,messageId=msg?.message_id;if(!data.startsWith('st_confirm:')&&!data.startsWith('st_cancel:')){await answerCallback(cq.id,'Comando non riconosciuto');return{success:true,ignored:true}}if(fromId!==AUTHORIZED_USER_ID){await answerCallback(cq.id,'⛔ Non autorizzato',true);return{success:true,authorized:false}}const[action,matchId]=data.split(':',2);if(!chatId||!messageId){await answerCallback(cq.id,'Messaggio non disponibile',true);return{success:true,authorized:true,error:'message_missing'}}await removeKeyboard(chatId,messageId);if(action==='st_confirm'){await answerCallback(cq.id,'✅ Conferma registrata');await sendAudit(chatId,messageId,`✅ <b>CONFERMATA DA ANDREA</b>\nMatch ID: <code>${String(matchId||'')}</code>\n\nConferma manuale registrata. Nessun ordine Betfair viene inviato da questo endpoint.`);return{success:true,authorized:true,status:'CONFIRMED',matchId}}await answerCallback(cq.id,'❌ Segnale annullato');await sendAudit(chatId,messageId,`❌ <b>ANNULLATA DA ANDREA</b>\nMatch ID: <code>${String(matchId||'')}</code>`);return{success:true,authorized:true,status:'CANCELLED',matchId}}
function supaConfig(){const url=process.env.SUPABASE_URL||'https://aihwrkqfzhwedqdbxbxh.supabase.co',key=process.env.SOCCERTREND_SUPABASE_SECRET_KEY;if(!key)throw new Error('Manca SOCCERTREND_SUPABASE_SECRET_KEY');return{url,key}}
async function db(path,opts={}){const{url,key}=supaConfig(),r=await fetch(`${url}/rest/v1/${path}`,{...opts,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',...(opts.headers||{})}}),text=await r.text();if(!r.ok){const error=new Error('Supabase '+r.status+': '+text.slice(0,400));try{error.code=JSON.parse(text).code}catch{}throw error;}return text?JSON.parse(text):null}
async function getJson(url){const r=await fetch(url,{cache:'no-store'}),t=await r.text();let d;try{d=JSON.parse(t)}catch{throw new Error(`API ${r.status}: non JSON`)}if(!r.ok||!d?.success)throw new Error(`API ${r.status}: ${t.slice(0,300)}`);return d}
const escapeTelegram=value=>String(value??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
function signalText(s,quote,recent={},entryNow=false,rules=entryRules(s),source='BETFAIR',directUrl=''){const recentBig=n(recent.bigChances),recentSot=n(recent.shotsOnTarget);const recentLine=['PITCHAPI_SHOT_EVENTS','VERIFIED_COUNTER_WINDOW','MEASURED_ATTACKING_WINDOW','LFA_SNAPSHOT_DELTA'].includes(recent?.method)?"\n🥅 Ultimi "+(recent.toMinute-recent.fromMinute)+"': <b>"+recent.shots+" tiri</b> • <b>"+recentSot+" in porta</b>":(recentBig>0||recentSot>0)?`\n🔥 Ultimi 15': <b>${recentBig} Big Chances</b> • <b>${recentSot} tiri in porta</b>`:'';const fallback=['MEASURED_ATTACKING_WINDOW','LFA_SNAPSHOT_DELTA'].includes(recent?.method);const attackingLine=fallback?[['xG',recent.xg],['In porta ultimi 5′',recent.onTarget5],['Tiri in area ultimi 15′',recent.insideBox15]].filter(([,v])=>Number.isFinite(v)).map(([label,v])=>'\n'+label+': <b>'+v.toFixed(label==='xG'?2:0)+'</b>').join(''):'';const lateLine='';const label=quoteSourceLabel(source),delay=quoteSource(source)==='BETFAIR'?' <i>(ritardata)</i>':'';const stakeLine=entryNow&&rules?.stake?`\n🎯 <b>STAKE: ${Number(rules.stake).toFixed(2)} €</b>`:'';const quoteLine=quote?(entryNow?`\n🚨 <b>ENTRARE ADESSO</b> — ${label}: <b>${Number(quote).toFixed(2)}</b>${delay}`:`\n💰 ${label}: <b>${Number(quote).toFixed(2)}</b>${delay}`):'';const link=safeDirectUrl(directUrl,source),linkLine=link?`\n🔗 <a href="${link}">Apri partita su ${label}</a>`:'';return`🔥 💻<b>BetMatrix</b>💻 🔥 — <b>SEGNALE FORTE</b>\n\n⚽ <b>${escapeTelegram(s.home)} - ${escapeTelegram(s.away)}</b>\n⏱ ${s.signal_minute}' | ${s.start_home_goals}-${s.start_away_goals}\n🎯 Mercato: <b>${s.market}</b>\n📊 Over Score: <b>${scoreDisplay(s.score)}/100</b>${lateLine}${quoteLine}${stakeLine}\n\n🚩 Corner: <b>${s.corners}</b>${fallback?'':'\n📦 Tocchi in area: <b>'+s.touches+'</b>\n⭐ Big chances: <b>'+s.big_chances+'</b>'}${n(s.shots)>0?`\n🥅 Tiri: <b>${s.shots}</b>`:''}${n(s.sot)>0?` • in porta: <b>${s.sot}</b>`:''}${recentLine}${attackingLine}\n\n🔥 💻<b>BetMatrix</b>💻 🔥${linkLine}`}
module.exports=async(req,res)=>{try{
if(process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=='production'&&(req.method==='POST'||req.query?.setupWebhook==='1')){
  return res.status(403).json({success:false,error:'Operazione disponibile solo in produzione'});
}
if(req.method==='GET'){if(String(req.query?.setupWebhook||'')==='1'){const x=await setupWebhook(req);return res.status(200).json({success:true,webhook:x.url,result:x.result})}return res.status(200).json({success:true,service:'SOCCERTREND_BETFAIR_ENHANCER',minWinrateOdds:MIN_WINRATE_ODDS,lateMinute:LATE_MINUTE,lateMinOdds:LATE_MIN_ODDS,maxSignalMinute:MAX_SIGNAL_MINUTE,regularStake:50,lateStake:20,regularStake:50,lossStreakStake:70,entryLock:true,revalidateRecent15AtEntry:false,manualConfirmButtons:false,authorizedUserId:AUTHORIZED_USER_ID,quoteSources:['BETFAIR','22PLAY'],directMatchLinks:true,telegramOnlyOnEntry:true})}
if(req.method!=='POST')return res.status(405).json({success:false,error:'POST required'});
if(req.body?.callback_query){const result=await handleCallback(req.body.callback_query);return res.status(200).json(result)}
if(!authorized(req))return res.status(401).json({success:false,error:'Unauthorized'});
const action=String(req.body?.action||'');
if(action==='pending'){const all=await db('soccertrend_signals?select=*&order=signal_minute.desc&limit=200')||[],rows=all.filter(s=>n(s.signal_minute)<=MAX_SIGNAL_MINUTE&&(s.message_id===null||(n(s.message_id)>0&&n(s.message_id)<QUALIFIED_OFFSET)));return res.status(200).json({success:true,telegramOnlyOnEntry:true,signals:rows.map(s=>{const raw=s.message_id===null?0:n(s.message_id),rules=entryRules(s);return{match_id:String(s.match_id),message_id:raw,home:s.home,away:s.away,market:s.market,signal_minute:n(s.signal_minute),score:scoreDisplay(s.score),entry_locked:false,late:rules.late,min_entry_odds:rules.minOdds,stake:rules.stake}})})}
if(action==='edit'){const matchId=String(req.body?.match_id||''),quote=Number(req.body?.quote),source=quoteSource(req.body?.quote_source),directUrl=safeDirectUrl(req.body?.direct_url,source);if(!matchId||!Number.isFinite(quote)||quote<1.01||quote>1000)return res.status(400).json({success:false,error:'Dati non validi'});const rows=await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}&select=*&limit=1`)||[],s=rows[0];if(!s||n(s.message_id)<0)return res.status(404).json({success:false,error:'Segnale non trovato/aperto'});const rawMessageId=s.message_id===null?0:n(s.message_id),alreadyLocked=rawMessageId>=QUALIFIED_OFFSET,messageId=alreadyLocked?rawMessageId-QUALIFIED_OFFSET:rawMessageId,rules=entryRules(s),eligible=quote>=rules.minOdds;if(alreadyLocked)return res.status(200).json({success:true,edited:false,alreadyLocked:true,match_id:matchId,message_id:messageId,quote_source:source,direct_url:directUrl,winrateEligible:true,minWinrateOdds:rules.minOdds,late:rules.late,stake:rules.stake});if(!eligible){if(rules.late&&quote>=MIN_WINRATE_ODDS)return res.status(409).json({success:false,retry:true,edited:false,silent:true,entryNow:false,entryLocked:false,match_id:matchId,message_id:messageId,quote,quote_source:source,direct_url:directUrl,late:true,stake:rules.stake,minWinrateOdds:rules.minOdds,error:'Late signal: attendere quota 2.50'});return res.status(200).json({success:true,edited:false,silent:true,entryNow:false,entryLocked:false,match_id:matchId,message_id:messageId,quote,quote_source:source,direct_url:directUrl,winrateEligible:false,minWinrateOdds:rules.minOdds,late:rules.late,stake:rules.stake})}const espn=isEspnId(matchId),lfa=isLfaId(matchId),verified=espn||lfa;
const progression=await progressiveStake(s.signal_minute);
rules.stake=progression.stake;
let recent={};
try{
  const protocol=(req.headers['x-forwarded-proto']||'https').split(',')[0],host=req.headers.host;
  const detail=await getJson(protocol+'://'+host+'/api/footballfree?matchId='+encodeURIComponent(matchId)+'&readOnly=1'+(lfa?'&liveFeed=1':''));
  if(verified){
    const candidate=lfa?lfaCandidate:pitchCandidate;
    const window=lfa?detail.recent15:detail.signalRecent15;
    if(!candidate(detail,matchId,s.start_home_goals,s.start_away_goals)||
        window.shots<4||window.shotsOnTarget<2||(lfa&&(detail.minute<25||detail.minute>MAX_SIGNAL_MINUTE))){
      return res.status(409).json({success:false,entryLocked:false,error:'Dati live non più sufficienti per il segnale'});
    }
    recent=window;
  }else recent=detail.recent15||{};
}catch(error){
  if(verified)return res.status(503).json({success:false,entryLocked:false,error:'Verifica live del segnale non disponibile'});
}
// Save the exact stake before posting. The verified-provider stake row also reserves the send.
try{
  await db('soccertrend_signals',{method:'POST',headers:{Prefer:verified?'return=minimal':'resolution=merge-duplicates,return=minimal'},
    body:JSON.stringify({match_id:'STAKE_'+matchId,message_id:-1,home:'PROGRESSION_STAKE',away:matchId,
      start_home_goals:0,start_away_goals:0,start_goals:0,signal_minute:0,market:'PROGRESSION_STAKE',score:0,
      corners:Math.round(rules.stake*100),touches:0,big_chances:0,shots:0,sot:0})});
}catch(error){
  if(verified&&error.code==='23505')return res.status(409).json({success:false,entryLocked:true,error:'Invio già riservato'});
  throw error;
}
let delivered;if(messageId>0)delivered=await telegramEdit(Math.abs(messageId),signalText(s,quote,recent,true,rules,source,directUrl));else delivered=await telegramSend(signalText(s,quote,recent,true,rules,source,directUrl));const finalMessageId=n(delivered?.message_id)||messageId;if(!finalMessageId)return res.status(500).json({success:false,error:'Telegram message_id mancante'});await db(`soccertrend_signals?match_id=eq.${encodeURIComponent(matchId)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({message_id:finalMessageId+QUALIFIED_OFFSET,score:encodeEntryScore(s.score,quote)})});return res.status(200).json({success:true,edited:messageId>0,sent:messageId<=0,telegramConfirmed:true,entryNow:true,entryLocked:true,match_id:matchId,message_id:finalMessageId,quote,quote_source:source,direct_url:directUrl,winrateEligible:true,minWinrateOdds:rules.minOdds,late:rules.late,stake:rules.stake,stakingStrategy:'BASE_50_LOSS_STREAK_70_LATE_89_20',progression,manualConfirm:false})}
if(action==='resetStats'){await db('soccertrend_stats?id=eq.1',{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({wins:0,losses:0,updated_at:new Date().toISOString()})});return res.status(200).json({success:true,reset:true,wins:0,losses:0,minWinrateOdds:MIN_WINRATE_ODDS,lateMinOdds:LATE_MIN_ODDS})}
return res.status(400).json({success:false,error:'Azione sconosciuta'})
}catch(e){return res.status(500).json({success:false,error:String(e?.message||e)})}};

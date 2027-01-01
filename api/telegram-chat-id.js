function channelSignal(p){
 const text=(p.text||p.caption||'').replace(/\u00a0/g,' ');
 if(!/betmatrix/i.test(text)||!/segnale/i.test(text)||/recap giornaliero/i.test(text))return;
 const fixture=text.match(/⚽️?[ \t]*([^\n]+)/u)?.[1]?.trim();
 const market=text.match(/mercato[ \t]*:[ \t]*([^\n]+)/i)?.[1]?.trim();
 if(!fixture||!market||!p.message_id||!p.date)return;
 const number=m=>Number(m?.[1]?.replace(',','.'))||null;
 const odds=number(text.match(/(?:quota(?: ingresso)?|betfair|bet365|exchange)\s*:\s*(\d+(?:[.,]\d+)?)/i));
 const stake=number(text.match(/stake(?: ingresso)?\s*:\s*(\d+(?:[.,]\d+)?)/i));
 const state=text.match(/^\s*(?:✅|❌|🟢|🔴)?\s*(WIN|LOSS)\b/im)?.[1]?.toUpperCase()||'PENDING';
 return {id:p.message_id,fixture:fixture.slice(0,180),market:market.slice(0,100),odds,stake,state,
 posted:new Date(p.date*1000).toISOString(),changed:new Date((p.edit_date||p.date)*1000).toISOString()};
}
const crypto=require('node:crypto');
const channel=-1003922589544;
const db='https://aihwrkqfzhwedqdbxbxh.supabase.co';
const hook='https://mbrain-tracker.vercel.app/api/telegram-chat-id?feed=betmatrix';

function readRecap(text){
 const s=text.toUpperCase().replace(/[\u00a0\u202f]/g,' ').replace(/[−–]/g,'-');
 if(!s.includes('BETMATRIX')||!s.includes('RECAP GIORNALIERO'))return;
 const date=s.match(/(\d{2})\/(\d{2})\/(\d{4})/);
 if(!date)return;
 const day=date[3]+'-'+date[2]+'-'+date[1];
 if(!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day ||
 day>new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Rome'}))return;
 function amount(label){
  const line=s.split(/\r?\n/).find(l=>l.includes(label+':'));
  const v=line?.split(label+':')[1]?.trim().match(/^([+-]?) *(\d+|\d{1,3}(?:\.\d{3})*)(?:,(\d{2}))? *€$/);
  return v?Number(v[1]+v[2].replaceAll('.','')+(v[3]||'00')):NaN;
 }
 const daily=amount('PROFITTO GIORNALIERO'),cash=amount('CASSA ATTUALE'),total=amount('CASSA TOTALE DAL 01/11/2026');
 const wins=Number(s.match(/\bWIN: *(\d+) *$/m)?.[1]),losses=Number(s.match(/\bLOSS: *(\d+) *$/m)?.[1]);
 if(![daily,cash,total,wins,losses].every(Number.isSafeInteger)||amount('CASSA PRECEDENTE')+daily!==cash)return;
 return {day,daily:daily/100,cash:cash/100,total:total/100,wins,losses};
}

async function betmatrix(req,res){
 res.setHeader('Cache-Control','no-store');
 const reply=(status,message)=>res.status(status).json({message});
 if(req.method!=='POST')return reply(405,'Solo POST');
 const token=process.env.BETMATRIX_BOT_TOKEN?.trim();
 const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!key)return reply(503,'Configurazione Vercel incompleta. Verifica le variabili e ridistribuisci il progetto.');
 const secret=token&&crypto.createHmac('sha256',token).update('betmatrix-channel-v1').digest('hex');
 async function telegram(method,body={}){
  const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await r.json();
  if(!data.ok)throw Error();
  return data.result;
 }
 try{
  if(req.query.feed==='setup'){
   const authorization=req.headers.authorization;
   if(!authorization?.startsWith('Bearer '))return reply(401,'Accedi');
   const auth=await fetch(db+'/auth/v1/user',{headers:{authorization,apikey:key}});
   const user=auth.ok&&await auth.json();
   if(!user?.email_confirmed_at||user.email!=='gattoandrea91@gmail.com')return reply(403,'Accesso negato');
   if(!token)return reply(409,'Collegamento gestito dal server. Controlla il prossimo recap in vetrina.');
   if(token===process.env.TELEGRAM_BOT_TOKEN)return reply(409,'Usa un bot dedicato.');
   const info=await telegram('getWebhookInfo');
   if(info.url&&info.url!==hook)return reply(409,'Bot già collegato a un altro servizio.');
   const me=await telegram('getMe');
   const member=await telegram('getChatMember',{chat_id:channel,user_id:me.id});
   if(member.status!=='administrator')return reply(409,'Il bot deve essere amministratore del canale.');
   await telegram('setWebhook',{url:hook,secret_token:secret,allowed_updates:['channel_post','edited_channel_post'],max_connections:1});
   return reply(200,'Bot @'+me.username+' collegato. Verifica il prossimo recap in vetrina.');
  }
  const supplied=req.headers['x-telegram-bot-api-secret-token'];
  const valid=typeof supplied==='string' && (secret ? supplied===secret :
   crypto.createHash('sha256').update(supplied).digest('hex')==='25577d4a52fd9d5b0cbfc34fbcda048f312d66313fbd6d942a3b01bbb17d473b');
  if(!valid)return reply(403,'Accesso negato');
  const p=req.body?.channel_post||req.body?.edited_channel_post;
  if(p?.chat?.type!=='channel'||p.chat.id!==channel||p.forward_origin)return reply(200,'Ignorato');
  const patch=readRecap(p.text||p.caption||'');
  if(!patch){
   const item=channelSignal(p);
   if(!item)return reply(200,'Ignorato');
   const saved=await fetch(db+'/rest/v1/betmatrix_feed?on_conflict=id',{
    method:'POST',headers:{apikey:key,...(key.startsWith('sb_')?{}:{Authorization:'Bearer '+key}),Prefer:'resolution=merge-duplicates','Content-Type':'application/json'},body:JSON.stringify(item)
   });
   return reply(saved.ok?200:502,saved.ok?'OK':'Salvataggio non riuscito');
  }
  const r=await fetch(db+'/rest/v1/betmatrix_board?id=eq.1&day=lte.'+patch.day,{
   method:'PATCH',headers:{apikey:key,...(key.startsWith('sb_')?{}:{Authorization:'Bearer '+key}),'Content-Type':'application/json'},body:JSON.stringify(patch)
  });
  return reply(r.ok?200:502,r.ok?'OK':'Errore di salvataggio');
 }catch{return reply(502,'Verifica il token e i permessi del bot sul canale.')}
}
module.exports = async (req, res) => {
  if(["betmatrix","setup"].includes(req.query?.feed))return betmatrix(req,res);
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;

    if (!token) {
      return res.status(500).json({
        success: false,
        error: "TELEGRAM_BOT_TOKEN non configurato"
      });
    }

    const response = await fetch(`https://api.telegram.org/bot${token}/getUpdates`);
    const data = await response.json();

    if (!data.ok) {
      return res.status(500).json({
        success: false,
        error: "Telegram getUpdates fallito",
        details: data
      });
    }

    const chats = [];

    for (const update of data.result || []) {
      const source =
        update.channel_post ||
        update.edited_channel_post ||
        update.message ||
        update.edited_message;

      const chat = source?.chat;

      if (!chat?.id) continue;

      if (!chats.some(item => String(item.id) === String(chat.id))) {
        chats.push({
          id: chat.id,
          type: chat.type || "",
          title: chat.title || "",
          username: chat.username || ""
        });
      }
    }

    return res.status(200).json({
      success: true,
      count: chats.length,
      chats
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      error: String(error?.message || error)
    });
  }
};

import {isIP} from 'node:net';
async function changeProxy(req,res){
  res.setHeader('Cache-Control','no-store');
  const reply=(status,message)=>res.status(status).json({message});
  const denied=()=>reply(403,'Accesso riservato.');
  const authorization=req.headers.authorization;
  if(!/^Bearer [\w.-]+$/i.test(authorization||''))return denied();
  try{
    const auth=await fetch('https://aihwrkqfzhwedqdbxbxh.supabase.co/auth/v1/user',{
      headers:{authorization,apikey:'sb_publishable_G_glT9ld2cqENlVSup38NQ_q8HWyZPd'},redirect:'error',signal:AbortSignal.timeout(8000)
    });
    if(!auth.ok)return denied();
    const account=await auth.json();
    if(!account.email_confirmed_at||account.email?.toLowerCase()!=='gattoandrea91@gmail.com')return denied();
  }catch{return reply(503,'Verifica della sessione non disponibile.')}
  const key=process.env.AIRPROXY_CHANGE_KEY;
  if(!key)return reply(503,'Servizio non configurato.');
  try{
    const changing=req.query.action==='change-ip';
    const url=new URL(changing?'https://airproxy.io/api/proxy/change_ip/':'https://airproxy.io/api/proxy/ext_ip/');
    url.search=new URLSearchParams({format:'json',key,id:'72',...(changing?{async:'true',show_old_ip:'true'}:{from_cache:'false'})});
    const response=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
    if(response.status===429)return reply(429,'Attendi prima di richiedere un altro cambio IP.');
    const data=await response.json();
    if(!response.ok||data?.success!==true)return reply(502,'Richiesta non riuscita.');
    const valid=value=>typeof value==='string'&&isIP(value)?value:null;
    return res.status(200).json(changing
      ? {previous:valid(data.old_ip),ip:valid(data.new_ip)}
      : {ip:valid(data.ip)});
  }catch{return reply(502,'Esito incerto. Controlla l’IP prima di riprovare.')}
}

export default async function handler(req,res){
  if(['change-ip','current-ip'].includes(req.query?.action)){
    if(req.method!=='POST')return res.status(405).end();
    return changeProxy(req,res);
  }
  try{
    const r=await fetch('https://raw.githubusercontent.com/gattoandrea91-eng/strumenti-andry-matched/main/trackergatto-v2.html',{cache:'no-store'});
    if(!r.ok) throw new Error('Impossibile caricare TrackerGatto');
    let html=await r.text();

    const loginStart=html.indexOf('<div id="loginBox"');
    const appMarker='<div id="app" class="hidden">';
    const appStart=html.indexOf(appMarker,loginStart);
    if(loginStart!==-1&&appStart!==-1){
      html=html.slice(0,loginStart)+'<div id="app">'+html.slice(appStart+appMarker.length);
    }

    html=html.replace("<button onclick=\"location.href='index.html'\">← Strumenti</button>","<button onclick=\"location.href='/'\">← Strumenti</button>");

    const oldLogin="async function login(){loginMsg.textContent='Accesso...';const r=await SUPA.auth.signInWithPassword({email:email.value.trim(),password:password.value});if(r.error){loginMsg.textContent=r.error.message;return}await boot()}";
    html=html.replace(oldLogin,'');

    const oldLogout="async function logout(){await SUPA.auth.signOut();location.reload()}";
    html=html.replace(oldLogout,"async function logout(){await SUPA.auth.signOut();location.replace('/')} ");

    const oldBoot="async function boot(){const r=await SUPA.auth.getUser();user=r.data?.user||null;if(!user)return;loginBox.classList.add('hidden');app.classList.remove('hidden');logoutBtn.classList.remove('hidden');const m=user.user_metadata?.trackergatto;if(m&&typeof m==='object')data={holders:Array.isArray(m.holders)?m.holders:[],bets:Array.isArray(m.bets)?m.bets:[],movements:Array.isArray(m.movements)?m.movements:[]};render()}";
    const newBoot="async function boot(){const r=await SUPA.auth.getSession();user=r.data?.session?.user||null;if(!user){location.replace('/');return}logoutBtn.classList.remove('hidden');const m=user.user_metadata?.trackergatto;if(m&&typeof m==='object')data={holders:Array.isArray(m.holders)?m.holders:[],bets:Array.isArray(m.bets)?m.bets:[],movements:Array.isArray(m.movements)?m.movements:[]};render()}";
    html=html.replace(oldBoot,newBoot);

    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    return res.status(200).send(html);
  }catch(e){
    return res.status(500).send('Errore TrackerGatto: '+e.message);
  }
}

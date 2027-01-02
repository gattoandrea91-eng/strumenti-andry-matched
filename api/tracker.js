import {isIP} from 'node:net';
async function ownerAction(req,res){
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
  if(req.query.action==='mbrain-ai')return res.status(200).json({source:"(function localAI(){\n let generator,reader;\n const status=text=>postMessage({status:text});\n onmessage=async({data})=>{\n  try{\n   if(data.image){\n    status('Lettura dello screenshot…');\n    if(!reader){\n     importScripts('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');\n     reader=await Tesseract.createWorker('ita');\n    }\n    const result=await reader.recognize(data.image);\n    postMessage({ocr:result.data.text.trim()});\n    return;\n   }\n   if(!generator){\n    status('Avvio di Qwen…');\n    const {pipeline,env}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js');\n    env.allowLocalModels=false;\n    env.backends.onnx.wasm.numThreads=1;\n    generator=await pipeline('text-generation','onnx-community/Qwen2.5-0.5B-Instruct',{\n     revision:'22942cb7d7ba4cc81bb4673549ca4d4614469b5e',dtype:'q8',device:'wasm',\n     progress_callback:p=>{\n      if(p.file?.endsWith('.onnx')&&p.status==='progress')status('Modello · '+Math.round(p.loaded/1e6)+' / 512 MB');\n      if(p.file?.endsWith('.onnx')&&p.status==='done')status('Preparazione del modello…');\n     }\n    });\n   }\n   status('Analisi sul dispositivo…');\n   let answer='';\n   const {TextStreamer}=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/transformers.min.js');\n   const streamer=new TextStreamer(generator.tokenizer,{skip_prompt:true,skip_special_tokens:true,callback_function:t=>{answer+=t;postMessage({partial:answer})}});\n   await generator([{role:'system',content:'Sei un assistente italiano. Rispondi in italiano usando solo le informazioni presenti nella domanda.'},{role:'user',content:data.question}],{max_new_tokens:220,do_sample:false,streamer});\n   postMessage({answer:answer.trim()});\n  }catch{postMessage({failed:true})}\n };\n}\n)()"});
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
  if(['change-ip','current-ip','mbrain-ai'].includes(req.query?.action)){
    if(req.method!=='POST')return res.status(405).end();
    return ownerAction(req,res);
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

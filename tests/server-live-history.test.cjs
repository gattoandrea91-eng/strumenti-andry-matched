const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const handler = require('../api/footballfree');
const { pitchSample, liveSample, advancedHistory } = require('../lib/live-history');
const pair = (home, away) => ({ home, away, available: true });
const stats = { totalShots:pair(11,7), shotsOnTarget:pair(5,3), corners:pair(3,2),
  possession:pair(59,41), bigChances:pair(1,0), touchesBox:pair(18,10) };

test('stores the original RTG only with verified fields and keeps real zero', () => {
  assert.deepEqual(pitchSample(stats), { touchesBox:[18,10], bigChances:[1,0], rtg:80.7 });
  assert.equal(pitchSample({...stats,bigChances:null}).rtg,null);
  assert.deepEqual(liveSample({...stats,bigChances:null,touchesBox:null},false),{partialRtg:58.9});
  assert.deepEqual(advancedHistory([
    {match_minute:52,observed_minute:'2026-12-02T00:15:00Z',advanced:{rtg:80.7}},
    {match_minute:52,observed_minute:'2026-12-02T00:14:00Z',advanced:{rtg:80}},
    {match_minute:40,observed_minute:'2026-12-02T00:02:00Z',advanced:{rtg:60}}
  ]).map(x=>[x.minute,x.rtg]),[[40,60],[52,80.7]]);
});

test('uses xG only if both advanced stats are absent, with a capped bonus', () => {
  const absent={...stats,touchesBox:null,bigChances:null,expectedGoals:pair(1.25,0.75)};
  assert.deepEqual(liveSample(absent,false),{partialRtg:62.9,xgBonus:4});
  assert.deepEqual(liveSample({...absent,expectedGoals:pair(4,4)},false),{partialRtg:64.9,xgBonus:6});
  assert.deepEqual(liveSample({...absent,expectedGoals:null},false),{partialRtg:58.9});
  assert.deepEqual(liveSample({...absent,expectedGoals:pair(0,0)},false),{partialRtg:58.9,xgBonus:0});
  assert.deepEqual(liveSample({...absent,bigChances:pair(0,0)},false),{partialRtg:58.9});
  assert.deepEqual(liveSample({...absent,touchesBox:{home:0,away:null,available:false}},false),{partialRtg:58.9});
  assert.equal(liveSample({...stats,expectedGoals:pair(1,1)},true).rtg,80.7);
});

test('server collector saves measurements and read-only view retrieves them', async t => {
  const keys=['PITCHAPI_KEY','SOCCERTREND_SUPABASE_SECRET_KEY','SUPABASE_URL'];
  const old=keys.map(key=>process.env[key]);
  t.after(()=>keys.forEach((key,i)=>old[i]===undefined?delete process.env[key]:process.env[key]=old[i]));
  process.env.PITCHAPI_KEY='fake';process.env.SOCCERTREND_SUPABASE_SECRET_KEY='fake';process.env.SUPABASE_URL='https://db.test';
  const kickoff='2026-12-01T23:20:00Z',id='401936053';
  const event={id,date:kickoff,competitions:[{status:{displayClock:"52'",type:{state:'in'}},competitors:[
    {homeAway:'home',score:'2',team:{name:'Home'}},{homeAway:'away',score:'0',team:{name:'Away'}}
  ]}]};
  const match={id:'m_Ab12C3',time_utc:kickoff,home_team:{id:'1',name:'Home'},away_team:{id:'2',name:'Away'}};
  const measurements=[['total_shots',11,7],['shots_on_target',5,3],['corners',3,2],['possession',59,41],
    ['big_chance',1,0],['touches_opp_box',18,10]].map(([key,home,away])=>({key,home,away}));
  const saved=[];
  let pitchActive=true;
  const core=[['totalShots',11,7],['shotsOnTarget',5,3],['wonCorners',3,2],['possessionPct',59,41],['expectedGoals',1.25,0.75]];
  const boxscore={teams:['home','away'].map((homeAway,i)=>({homeAway,statistics:core.map(([name,home,away])=>({name,displayValue:String(i?away:home)}))}))};
  t.mock.method(globalThis,'fetch',(input,opts)=>{
    const url=new URL(input);
    if(url.hostname==='db.test'){
      if(opts.method==='POST'){saved.push(JSON.parse(opts.body));return new Response(null,{status:204});}
      return Response.json(saved);
    }
    if(url.hostname==='site.api.espn.com')return Response.json(url.pathname.endsWith('/scoreboard')?{events:[event]}:{boxscore});
    assert.equal(url.hostname,'api.pitchapi.dev');
    if(url.pathname.startsWith('/v1/date/'))return Response.json({data:{matches:[match]}});
    if(url.pathname.endsWith('/live'))return Response.json({data:{live:pitchActive,stale:false,age_seconds:3,stats:measurements}});
    return Response.json({data:{}});
  });
  const call=query=>handler({query},{status(){return this},json(body){return body}});
  const collected=await call({collectRecent:'1'});
  assert.equal(collected.collection.recorded,1);
  assert.equal(collected.collection.advancedCovered,1);
  const detail=await call({matchId:'espn:all:'+id,readOnly:'1'});
  assert.equal(detail.advancedHistory[0].rtg,80.7);
  assert.equal(saved.length,1);
  assert.equal(saved[0].advanced.partialRtg,58.9);
  pitchActive=false;
  saved[0].observed_minute=new Date(Date.now()-3*60000).toISOString();
  event.competitions[0].status.displayClock="55'";
  const next=await call({collectRecent:'1'});
  assert.equal(next.collection.partialCovered,1);
  assert.equal(next.collection.recorded,1);
  assert.deepEqual(saved.at(-1).advanced,{partialRtg:62.9,xgBonus:4,expectedGoals:[1.25,0.75]});
  const fallback=await call({matchId:'espn:all:'+id,readOnly:'1'});
  assert.equal(fallback.xgBonus,4);
  assert.equal(fallback.stats.expectedGoals.home,1.25);
});

test('a fresh browser renders recent values from the server with no local history', () => {
  const html=fs.readFileSync(require.resolve('../soccertrend-pro.html'),'utf8');
  const source=html.match(/<script>([\s\S]*?)<\/script>/)[1].split("$('refreshBtn').onclick")[0];
  const cells=new Map();
  const context=vm.createContext({document:{getElementById(id){if(!cells.has(id))cells.set(id,{});return cells.get(id)}},
    data:{matchId:'espn:all:1',supplementalSource:'PITCHAPI',stats,advancedHistory:[
      {minute:39,at:Date.now()-13*60000,rtg:50,touchesBox:[13,9],bigChances:[0,0]}
    ]}});
  vm.runInContext(source+";renderRecentAdvanced(data.matchId,52,data)",context);
  assert.equal(cells.get('rTouchH').textContent,5);
  assert.equal(cells.get('rBigA').textContent,0);
  assert.match(cells.get('rTouchH').title,/13 minuti/);
  assert.equal(vm.runInContext('serverRtgHistory(data,52,80.7).length',context),2);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

test('displays a partial RTG with verified ESPN metrics and restores the original when complete', () => {
  const page=fs.readFileSync(require.resolve('../soccertrend-pro.html'),'utf8');
  const code=page.match(/<script>([\s\S]*?)<\/script>/)[1].split("$('refreshBtn').onclick")[0];
  const cells=new Map(),charts=[];
  const pair=(home,away)=>({home,away,available:true});
  const data={degraded:true,matchId:'espn:all:1',minute:50,stats:{
    totalShots:pair(11,7),shotsOnTarget:pair(5,3),corners:pair(3,2),possession:pair(59,41)
  }};
  const context=vm.createContext({data,charts,document:{getElementById(id){
    if(!cells.has(id))cells.set(id,{style:{},classList:{toggle(){}}});
    return cells.get(id);
  }}});
  vm.runInContext(code+";renderRtgChart=points=>charts.push(points);renderMomentum=()=>{};selectedMatch={home:'Casa',away:'Ospite'};detail=data;renderDetail()",context);
  assert.equal(cells.get('rtg').textContent,'58.9');
  assert.match(cells.get('rtgTrend').textContent,/RTG parziale/);
  assert.match(cells.get('bigVal').innerHTML,/N\/D/);
  assert.equal(charts[0].length,0);
  data.stats.bigChances=pair(1,0);
  data.stats.touchesBox=pair(18,10);
  data.bridgeLive=true;
  vm.runInContext('renderDetail()',context);
  assert.equal(cells.get('rtg').textContent,'80.7');
  assert.equal(cells.get('stateValue').textContent,'RTG LIVE');
  data.stats.possession={home:null,away:41,available:false};
  vm.runInContext('renderDetail()',context);
  assert.equal(cells.get('rtg').textContent,'N/D');
});

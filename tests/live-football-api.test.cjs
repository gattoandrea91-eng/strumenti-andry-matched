const assert=require('node:assert/strict');
const {test}=require('node:test');
const {fixtures, merge, detail}=require('../lib/live-football-api');

const date='2026-12-02';
const sample={id:123,kickoff:'15:00',home:{name:'Kocaelispor',score:'0'},away:{name:'Serik BS',score:'0'},
  status:{is_live:true,display:"42'"}};
test('accepts numeric provider IDs, ignores upcoming fixtures and deduplicates matched teams',()=>{
  const live=fixtures({matches:[sample,sample,{...sample,id:124,status:{is_live:false}}]},date);
  assert.equal(live.length,1);
  assert.equal(live[0].matchId,'lfa:123');
  assert.equal(live[0].homeGoals,0);
  const known={matchId:'espn:all:1',home:'Kocaelispor',away:'Serik Belediyespor',utcTime:'2026-12-02T15:00:00Z'};
  assert.deepEqual(merge([known],live),[known]);
  assert.equal(merge([{...known,utcTime:'2026-12-02T16:00:00Z'}],live).length,2);
});
test('computes RTG only from measured totals and keeps missing values missing',()=>{
  const data={match_id:123,stale:false,header:{status:{is_live:true,minute:'42'}},stats:[
    {type:'shots',home:'8',away:'2'},{type:'shots_on_target',home:'3',away:'0'},
    {type:'corners',home:'2',away:'0'},{type:'possession',home:'58%',away:'42%'},
    {type:'big_chances',home:null,away:'0'},{type:'blocked_shots',home:'2',away:'0'}
  ]};
  const match=detail(data,'123');
  assert.equal(match.partialRtg,26.2);
  assert.equal(match.stats.bigChances,undefined);
  assert.equal(match.stats.shotsOnTarget.away,0);
  assert.equal(match.attackingStats.recentXg,null);
  assert.equal(match.attackingStats.blocked.home,2);
  assert.equal(detail({...data,stale:true},'123').partialRtg,null);
  assert.equal(detail(data,'124'),null);
});

test('gives a verified final score without presenting post-match stats as live',()=>{
  const data={match_id:123,stale:false,header:{status:{is_live:false,state:'postGame'},
    home:{score:'2'},away:{score:'1'}}};
  assert.deepEqual([detail(data,'123').finished,detail(data,'123').homeGoals,
    detail(data,'123').awayGoals,detail(data,'123').resultVerified],[true,2,1,true]);
  assert.equal(detail({...data,stale:true},'123').resultVerified,false);
});

const assert=require('node:assert/strict');
const {test}=require('node:test');
const {detail,withRecent}=require('../lib/live-football-api');

const stats=[
  {type:'shots',home:'8',away:'2'},{type:'shots_on_target',home:'3',away:'0'},
  {type:'corners',home:'2',away:'0'},{type:'possession',home:'58',away:'42'},
  {type:'big_chances',home:'1',away:'0'}
];
const data={match_id:123,stale:false,header:{status:{is_live:true,minute:'42'}},stats};

test('uses the same namespaced fixture, has true zeros, and reports the window length',async()=>{
  const recent={method:'ESPN_SNAPSHOT_DELTA',available:true,fromMinute:28,toMinute:42,
    shotsByTeam:{home:3,away:0,available:true},shotsOnTargetByTeam:{home:1,away:0,available:true},
    cornersByTeam:{home:0,away:0,available:true}};
  const result=await withRecent(detail(data,'123'),async(id,minute,counters,live,readOnly,advanced)=>{
    assert.equal(id,'lfa:123');
    assert.equal(minute,42);
    assert.equal(counters.totalShots.home,8);
    assert.equal(live,true);
    assert.equal(readOnly,true);
    assert.deepEqual(advanced.bigChances,[1,0]);
    return {recent,points:[],stored:false};
  },true);
  assert.equal(result.recent15.method,'LFA_SNAPSHOT_DELTA');
  assert.equal(result.recent15.shotsByTeam.away,0);
  assert.equal(result.recent15.toMinute-result.recent15.fromMinute,14);
  assert.equal(result.attackingStats.recentCorners.minutes,14);
});

test('withholds recent figures while warming up and skips stale provider detail',async()=>{
  const result=await withRecent(detail(data,'123'),async()=>({recent:null,points:[],stored:true}),false);
  assert.equal(result.snapshotStored,true);
  assert.equal(result.recent15,null);
  assert.equal(result.attackingStats.recentOnTarget,null);
  const stale=await withRecent(detail({...data,stale:true},'123'),()=>assert.fail('stale fixture cannot be sampled'),false);
  assert.equal(stale.partialRtg,null);
});

test('handles storage failure without erasing measured totals',async()=>{
  const result=await withRecent(detail(data,'123'),async()=>{throw Error('offline')},true);
  assert.equal(result.snapshotError,true);
  assert.equal(result.stats.shotsOnTarget.home,3);
  assert.equal(result.recent15,undefined);
});

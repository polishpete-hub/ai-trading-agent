import test from 'node:test';
import assert from 'node:assert/strict';
import {recentPaperFills} from '../web/agent-status.js';
const event=(changes={})=>({agent:'a',paper:true,mode:'forward',type:'entry',symbol:'MNQ',time:'2026-11-04T11:47:00Z',receivedAt:'2026-11-04T11:58:07Z',price:28579,quantity:1,direction:1,stop:28572.75,target:28593.75,reason:'Recorded reason',...changes});
test('Fill display separates forward paper records from signals, research and other markets',()=>{
  const events=[event(),event({agent:'b'}),event({paper:false}),event({paper:undefined}),event({mode:'research'}),event({symbol:'ES'}),event({type:'rejected'}),event({type:'signal'}),null,event({symbol:'NQ'})];
  assert.deepEqual(recentPaperFills(events,'a').map(e=>e.symbol),['NQ','MNQ']);assert.deepEqual(recentPaperFills(null,'a'),[]);
});
test('Same-bar entry and exit remain separate records with their own timestamps and net result',()=>{
  const events=[event(),event({type:'exit',price:28572.5,netPnl:-15,reason:'Protective stop'})],before=structuredClone(events),fills=recentPaperFills(events,'a');
  assert.equal(fills.length,2);assert.equal(fills[0].type,'exit');assert.equal(fills[1].type,'entry');assert.equal(fills[0].time,fills[1].time);
  assert.equal(fills[0].receivedAt,'2026-11-04T11:58:07Z');assert.equal(fills[0].netPnl,-15);assert.equal(fills[1].netPnl,null);assert.equal(fills[0].stop,null);assert.equal(fills[1].stop,28572.75);assert.deepEqual(events,before);
});
test('A truncated exit-only journal cannot borrow missing entry details or compute a full trade',()=>{
  const fills=recentPaperFills([event({type:'exit',price:28572.5,quantity:2,netPnl:23.5,direction:-1})],'a');
  assert.equal(fills.length,1);assert.equal(fills[0].quantity,2);assert.equal(fills[0].direction,'short');assert.equal(fills[0].netPnl,23.5);
  assert.equal(fills[0].stop,null);assert.equal(fills[0].target,null);assert.equal(fills[0].entryPrice,undefined);assert.equal(fills[0].fees,undefined);
});
test('Missing or malformed fields stay unavailable instead of borrowing an older priced event',()=>{
  const [latest]=recentPaperFills([event(),event({type:'exit',price:'28572.5',quantity:0,direction:0,netPnl:NaN,time:'bad',receivedAt:undefined,reason:null})],'a');
  for(const key of ['price','quantity','direction','netPnl','time','receivedAt'])assert.equal(latest[key],null,key);
  assert.equal(latest.reason,'Reason not recorded');
  assert.equal(recentPaperFills([event({type:'exit',netPnl:0})],'a')[0].netPnl,0);
});
test('Only the latest six appended fills are shown; repeated timestamps are not deduplicated',()=>{
  const events=Array.from({length:9},(_,i)=>event({price:100+i,type:i%2?'exit':'entry',netPnl:i}));
  assert.deepEqual(recentPaperFills(events,'a').map(e=>e.price),[108,107,106,105,104,103]);
  assert.equal(events[0].price,100);assert.equal(recentPaperFills([event(),event()],'a').length,2);
});

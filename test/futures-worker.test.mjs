import test from 'node:test';
import assert from 'node:assert/strict';
import {collectWorkerFeeds} from '../src/futures-worker.mjs';

const short=root=>({root,ok:false,error:'Insufficient completed one-minute bars'});
const ready=root=>({root,ok:true,meta:{healthy:true},bars:[{time:'2026-11-04T04:57:00Z'}]});
const config={roots:['MNQ','NQ'],historicalRange:'1d',maxFeedAgeMinutes:20};

test('midnight short window retries only affected roots and preserves successful feed',async()=>{
  const calls=[],mnq=ready('MNQ'),nq=ready('NQ');
  const result=await collectWorkerFeeds(config,async request=>{
    calls.push(structuredClone(request));
    return calls.length===1?[mnq,short('NQ')]:[nq];
  });
  assert.deepEqual(calls,[config,{...config,roots:['NQ'],historicalRange:'5d'}]);
  assert.equal(result[0],mnq);assert.equal(result[1],nq);
  assert.deepEqual(config.roots,['MNQ','NQ']);
});

test('ordinary feed failures and existing historical requests do not expand or loop',async()=>{
  for(const [request,feeds] of [[config,[ready('MNQ'),{root:'NQ',ok:false,error:'NQ public feed HTTP 429'}]],[{...config,historicalRange:'5d'},[short('MNQ'),short('NQ')]]]) {
    let calls=0;
    assert.equal(await collectWorkerFeeds(request,async()=>{calls++;return feeds;}),feeds);
    assert.equal(calls,1);
  }
});

test('fallback preserves stale and failed states instead of manufacturing a usable feed',async()=>{
  let calls=0;
  const stale={...ready('MNQ'),meta:{healthy:false,status:'feed-too-old'}},failure={root:'NQ',ok:false,error:'Invalid/future provider timestamp'};
  const result=await collectWorkerFeeds(config,async()=>++calls===1?[short('MNQ'),short('NQ')]:[stale,failure]);
  assert.deepEqual(result,[stale,failure]);assert.equal(calls,2);
});

test('missing fallback root retains its original failure',async()=>{
  let calls=0;const initial=[short('MNQ'),short('NQ')];
  const result=await collectWorkerFeeds(config,async()=>++calls===1?initial:[]);
  assert.deepEqual(result,initial);assert.equal(calls,2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ROOT,loadConfig} from '../src/runtime.mjs';
import {makeDemo} from '../src/demo.mjs';
test('watch resumes after partial writes without replaying trades; lock prevents concurrent writer',()=>{
  const latest=path.join(ROOT,'runs/latest.json');const prior=fs.existsSync(latest)?fs.readFileSync(latest):null;
  fs.mkdirSync(path.join(ROOT,'runs'),{recursive:true});
  const dir=fs.mkdtempSync(path.join(ROOT,'runs/persistence-test-'));
  const feed=path.join(dir,'feed.jsonl'),out=path.join(dir,'output');
  const bars=makeDemo(loadConfig().agents).slice(0,8).map((b,i)=>({...b,symbol:'MNQZ2026',assetClass:'future',pointValue:2,quantityStep:1,tickSize:.25,marginPerUnit:100,
    open:i?20001:20000,high:i?20002:20001,low:19999,close:i?20001.25:20000.25,observations:Object.fromEntries(Object.entries(b.observations).map(([id,o])=>[id,{...o,features:{...o.features,stop:19998,target:20010}}]))}));
  const lines=bars.map(b=>JSON.stringify(b)+'\n');
  const ingest=()=>execFileSync(process.execPath,['src/cli.mjs','watch','--once','--input',feed,'--out',out,'--agent','of-volume-tipping-point'],{cwd:ROOT,windowsHide:true,stdio:'pipe'});
  const state=()=>JSON.parse(fs.readFileSync(path.join(out,'snapshot.json'),'utf8'));
  try {
    fs.writeFileSync(feed,lines.slice(0,4).join('')+lines[4].slice(0,30));ingest();
    const first=state();assert.equal(first.accounts['of-volume-tipping-point'].history.MNQZ2026.length,4);
    assert.equal(first.feed.offset,Buffer.byteLength(lines.slice(0,4).join('')));
    fs.appendFileSync(feed,lines[4].slice(30)+lines.slice(5).join(''));ingest();
    const second=state();assert.equal(second.accounts['of-volume-tipping-point'].history.MNQZ2026.length,8);
    const trades=second.events.filter(e=>e.type==='entry').length;assert.equal(trades,1);
    ingest();assert.equal(state().events.filter(e=>e.type==='entry').length,trades);
    fs.writeFileSync(path.join(out,'.writer.lock'),'test-owner');assert.throws(ingest);
    assert.equal(state().events.length,second.events.length);
  }finally{if(prior)fs.writeFileSync(latest,prior);}
});

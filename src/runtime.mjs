import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {digest,newAccount,processBar,validateBar} from './engine.mjs';
export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export function loadConfig() {
  const catalog=JSON.parse(fs.readFileSync(path.join(ROOT,'catalog.json'),'utf8'));
  // Per-agent files are authoritative so one agent can be inspected or configured independently.
  const agents=catalog.map(a=>JSON.parse(fs.readFileSync(path.join(ROOT,'agents',a.id,'strategy.json'),'utf8')));
  if(new Set(agents.map(a=>a.id)).size!==agents.length)throw Error('Duplicate agent id');
  const risk=JSON.parse(fs.readFileSync(path.join(ROOT,'config/risk.json'),'utf8'));
  for(const [key,value]of Object.entries(risk))if(!Number.isFinite(value)||value<0)throw Error(`Invalid risk parameter ${key}`);
  if(risk.initialEquity<=0||risk.riskPerTrade<=0||risk.riskPerTrade>0.01||risk.dailyLossFraction<=0||risk.dailyLossFraction>0.05)throw Error('Risk settings outside supported lab bounds');
  return {agents,risk};
}
export function startState(agents,risk,label='LOCAL PAPER') {
  return {version:1,label,configHash:digest({agents,risk}),created:new Date().toISOString(),
    accounts:Object.fromEntries(agents.map(a=>[a.id,newAccount(a.id,risk)])),events:[],lastEffectiveTime:null,feed:null};
}
export function runBars(state,agents,risk,bars) {
  // Validate the whole batch before mutation. Caller commits only a successful batch.
  let last=state.lastEffectiveTime;
  for(const b of bars) {
    validateBar(b);const close=Date.parse(b.time)+b.timeframeMinutes*60000;
    if(last!==null&&close<last)throw Error('Feed must be ordered by bar closing time across all symbols');last=close;
  }
  for(const b of bars) {
    for(const agent of agents)state.events.push(...processBar(agent,state.accounts[agent.id],b,risk));
    state.lastEffectiveTime=Date.parse(b.time)+b.timeframeMinutes*60000;
  }
  return state;
}
export function atomic(file,data) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=`${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp,data);
  // Windows readers and scanners can briefly deny an atomic replacement.
  // Retry only sharing/access conflicts; never unlink the committed destination.
  const delays=[25,50,100,200,400];
  for(let attempt=0;;attempt++){
    try{fs.renameSync(tmp,file);return;}
    catch(error){
      if(!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=delays.length)throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,delays[attempt]);
    }
  }
}
export function saveState(dir,state) {
  atomic(path.join(dir,'snapshot.json'),JSON.stringify(state));
  // Derived exports can always be reconstructed from the transaction snapshot.
  for(const [id,account]of Object.entries(state.accounts)) {
    atomic(path.join(dir,'accounts',id,'state.json'),JSON.stringify(account,null,2));
    atomic(path.join(dir,'accounts',id,'journal.jsonl'),state.events.filter(e=>e.agent===id).map(e=>JSON.stringify(e)).join('\n')+'\n');
  }
  atomic(path.join(ROOT,'runs/latest.json'),JSON.stringify({directory:path.resolve(dir)}));
}
export function summary(state) {
  return {label:state.label,agents:Object.keys(state.accounts).length,
    entries:state.events.filter(e=>e.type==='entry').length,exits:state.events.filter(e=>e.type==='exit').length,
    openPositions:Object.values(state.accounts).reduce((n,a)=>n+Object.keys(a.positions).length,0),
    halted:Object.values(state.accounts).filter(a=>a.halted).map(a=>a.id)};
}
export function parseLines(text) {return text.replace(/^\uFEFF/,'').split(/\r?\n/).filter(l=>l.trim()).map((l,i)=>{try{return JSON.parse(l);}catch{throw Error(`Invalid JSON at input line ${i+1}`);}});}
export function lock(dir) {
  fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'.writer.lock');
  const fd=fs.openSync(file,'wx');fs.writeFileSync(fd,String(process.pid));
  return ()=>{fs.closeSync(fd);fs.unlinkSync(file);};
}

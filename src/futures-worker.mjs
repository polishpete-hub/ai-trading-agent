import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,loadConfig,atomic} from './runtime.mjs';
import {digest} from './engine.mjs';
import {loadTradingScope,assertTradingScope} from './trading-scope.mjs';
import {collectFutures} from './futures-data.mjs';
import {archiveBars} from './market-archive.mjs';
import {newFuturesState,seedForward,ingestFutures,researchRun,learningNotes,researchSummary} from './futures-lab-core.mjs';
export function loadFuturesConfig(){return JSON.parse(fs.readFileSync(path.join(ROOT,'config/futures-lab.json'),'utf8'));}
export function loadFuturesAgents(config){
  const extended=config.extendedHours;
  if(extended&&(extended.sessionMode!=='extended-ny-18-16'||!Array.isArray(extended.agents)||extended.agents.some(id=>!['opf-flag','opf-vwap-reclaim','opf-yellow-line'].includes(id))))throw Error('Unsupported extended-hours adaptation');
  return loadConfig().agents.filter(a=>config.enabledAgents.includes(a.id)).map(a=>extended?.agents.includes(a.id)?{...a,parameters:{...a.parameters,sessionMode:extended.sessionMode},sessionAdaptation:'Observed 18:00-anchored VWAP and structure; 18:00–16:00 next day ET; separate v2 paper experiment'}:a);
}
export async function collectWorkerFeeds(config,collector=collectFutures) {
  const feeds=await collector(config);
  // The provider can reset its one-day window before delayed bars for the new
  // day exist. Retry only undersized windows; retain all normal validation and
  // freshness checks, and let existing cursors discard previously seen bars.
  const shortRoots=config.historicalRange==='1d'?feeds.filter(f=>!f.ok&&f.error==='Insufficient completed one-minute bars').map(f=>f.root):[];
  if(!shortRoots.length)return feeds;
  const expanded=await collector({...config,roots:shortRoots,historicalRange:'5d'});
  return feeds.map(f=>shortRoots.includes(f.root)?expanded.find(x=>x.root===f.root)??f:f);
}
export function futuresLock(dir) {
  const lock=path.join(dir,'worker.lock');fs.mkdirSync(dir,{recursive:true});
  if(fs.existsSync(lock)) {const old=JSON.parse(fs.readFileSync(lock));try{process.kill(old.pid,0);throw Error('Futures worker already running');}catch(e){if(e.code!=='ESRCH')throw e;}fs.unlinkSync(lock);}
  const fd=fs.openSync(lock,'wx');fs.writeFileSync(fd,JSON.stringify({pid:process.pid}));
  return()=>{fs.closeSync(fd);if(JSON.parse(fs.readFileSync(lock)).pid===process.pid)fs.unlinkSync(lock);};
}
export async function runFuturesWorker({once=false}={}) {
  const config=loadFuturesConfig(),agents=loadFuturesAgents(config),scope=loadTradingScope();
  const implementationHash=digest(['engine.mjs','strategies.mjs','futures-data.mjs','futures-observations.mjs','futures-lab-core.mjs'].map(f=>[f,fs.readFileSync(path.join(ROOT,'src',f),'utf8')]));
  if(!scope.delayedDataAccepted)throw Error('Delayed paper data must be accepted in the trading scope');
  for(const root of config.roots)assertTradingScope(root,'future');
  if(config.pollSeconds<15||config.maxFeedAgeMinutes>30||config.risk.riskPerTrade>.01)throw Error('Invalid futures test limits');
  const dir=path.resolve(ROOT,config.runDirectory);if(!dir.startsWith(path.join(ROOT,'runs')+path.sep))throw Error('Invalid futures run path');
  const unlock=futuresLock(dir),snapshot=path.join(dir,'snapshot.json'),researchFile=path.join(dir,'research.json'),stopFile=path.join(dir,'stop.json');
  let state=fs.existsSync(snapshot)?JSON.parse(fs.readFileSync(snapshot)):null,research=fs.existsSync(researchFile)?JSON.parse(fs.readFileSync(researchFile)):null,running=true,cycles=0;
  const stop=()=>{running=false;};process.on('SIGINT',stop);process.on('SIGTERM',stop);
  const status=(phase,extra={})=>atomic(path.join(dir,'worker-status.json'),JSON.stringify({phase,pid:process.pid,heartbeat:new Date().toISOString(),cycles,...extra}));
  try {
    if(state&&state.labConfigHash!==digest({agents,config}))throw Error('Lab rules changed; preserve the run and choose a new runDirectory');
    if(state?.implementationHash&&state.implementationHash!==implementationHash)throw Error('Futures implementation changed; preserve the run and choose a new runDirectory');
    if(state&&!state.implementationHash&&state.events.some(e=>e.type==='entry'))throw Error('An older run has fills without an implementation fingerprint; choose a new runDirectory');
    if(state)state.implementationHash=implementationHash;
    if(fs.existsSync(stopFile))fs.unlinkSync(stopFile);
    while(running&&!fs.existsSync(stopFile)) {
      status('polling');
      try {
        const needHistory=!research||research.implementationHash!==implementationHash||Date.now()-Date.parse(research.generatedAt)>86400000;
        const feeds=await collectWorkerFeeds({...config,historicalRange:needHistory?'5d':'1d'});
        // Keep every completed bar: the provider only retains a few days of minute history.
        for(const f of feeds.filter(f=>f.ok)){try{archiveBars(f.root,f.bars);}catch(e){console.error(`Market archive write failed for ${f.root}: ${e.message}`);}}
        if(!feeds.some(f=>f.ok&&f.meta.healthy))throw Error(feeds.map(f=>f.ok?`${f.root}: feed too old`:f.error).join('; '));
        if(needHistory&&feeds.every(f=>f.ok&&f.meta.healthy)) {
          research=researchRun(agents,config,feeds);research.implementationHash=implementationHash;research.learning=learningNotes(research,agents);
          atomic(researchFile,JSON.stringify(research));
          const audit=path.join(dir,'research-source.json');atomic(audit,JSON.stringify(feeds.map(f=>({root:f.root,meta:f.meta,raw:f.raw}))));
        }
        if(research) {
          const reportDir=path.join(dir,'research-reports');fs.mkdirSync(reportDir,{recursive:true});
          const reportFile=path.join(reportDir,research.generatedAt.replace(/[:.]/g,'-')+'.json');
          if(!fs.existsSync(reportFile))atomic(reportFile,JSON.stringify(researchSummary(research,agents,config)));
        }
        if(!state){state=newFuturesState(agents,config,'forward');state.implementationHash=implementationHash;seedForward(state,agents,feeds,config);}
        const candidate=structuredClone(state),controlFile=path.join(dir,'control.json');
        candidate.paused=fs.existsSync(controlFile)&&JSON.parse(fs.readFileSync(controlFile)).paused===true;
        // A previously unavailable root is warmed up before it may process forward bars.
        for(const f of feeds.filter(f=>f.ok&&!candidate.histories[f.root]))seedForward(candidate,agents,[f],config);
        ingestFutures(candidate,agents,config,feeds);candidate.learning=learningNotes(candidate,agents);cycles++;
        atomic(snapshot,JSON.stringify(candidate));state=candidate;
        atomic(path.join(dir,'events.jsonl'),state.events.map(e=>JSON.stringify(e)).join('\n')+'\n');
        status(state.paused?'entries-paused':state.feedErrors.length?'degraded':'running',{lastMarketTime:state.lastMarketTime,errors:state.feedErrors});
        console.log(JSON.stringify({event:'cycle',cycles,processed:state.lastProcessedBars,entries:state.events.filter(e=>e.type==='entry').length,marketTime:state.lastMarketTime}));
      }catch(e){status('error',{error:e.message});console.error(e.stack??e.message);}
      if(once)break;
      for(let i=0;i<config.pollSeconds&&running&&!fs.existsSync(stopFile);i++)await new Promise(r=>setTimeout(r,1000));
    }
    status('stopped');
  }finally{unlock();process.off('SIGINT',stop);process.off('SIGTERM',stop);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))runFuturesWorker({once:process.argv.includes('--once')}).catch(e=>{console.error(e.message);process.exitCode=1;});

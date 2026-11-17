import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,loadConfig,startState,saveState,atomic,summary} from './runtime.mjs';
import {digest} from './engine.mjs';
import {PublicMarketData} from './market-data.mjs';
import {paperCycle} from './live-paper-core.mjs';
import {assertTradingScope} from './trading-scope.mjs';
export function loadPaperConfig(){return JSON.parse(fs.readFileSync(path.join(ROOT,'config/live-paper.json'),'utf8'));}
export function acquireWorkerLock(root=ROOT) {
  const file=path.join(root,'runs/paper-worker.lock');fs.mkdirSync(path.dirname(file),{recursive:true});
  if(fs.existsSync(file)) {
    let old;try{old=JSON.parse(fs.readFileSync(file,'utf8'));}catch{throw Error('Invalid worker lock; inspect it before recovery');}
    let alive=true;try{process.kill(old.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw e;}
    if(alive)throw Error(`Paper worker is already running (PID ${old.pid})`);
    fs.unlinkSync(file);
  }
  const fd=fs.openSync(file,'wx');fs.writeFileSync(fd,JSON.stringify({pid:process.pid,started:new Date().toISOString()}));
  return ()=>{fs.closeSync(fd);const owner=JSON.parse(fs.readFileSync(file,'utf8'));if(owner.pid===process.pid)fs.unlinkSync(file);};
}
export async function runWorker({once=false}={}) {
  const config=loadPaperConfig(),{agents:catalog,risk}=loadConfig();
  // Enforce the user's current instrument restriction before opening a feed or lock.
  for(const symbol of config.cryptoSymbols)assertTradingScope(symbol,'crypto');
  for(const symbol of config.etfSymbols)assertTradingScope(symbol,'stock');
  const agents=config.enabledAgents.map(id=>catalog.find(a=>a.id===id));
  if(agents.some(a=>!a||a.status!=='mechanical'))throw Error('Only defined mechanical agents can be started by this worker');
  if(config.pollSeconds<10||config.maxQuoteAgeSeconds>300)throw Error('Invalid polling/freshness settings');
  const runDir=path.resolve(ROOT,config.runDirectory),runsRoot=path.join(ROOT,'runs')+path.sep;
  if(!runDir.startsWith(runsRoot))throw Error('Live paper run must stay inside the runs directory');
  const release=acquireWorkerLock();
  const statusFile=path.join(runDir,'worker-status.json'),stopFile=path.join(ROOT,'runs/paper-stop.json');
  let running=true;
  const stop=()=>{running=false;};process.on('SIGINT',stop);process.on('SIGTERM',stop);
  let state,cycles=0,lastMessage='';
  const status=(phase,extra={})=>atomic(statusFile,JSON.stringify({phase,pid:process.pid,heartbeat:new Date().toISOString(),pollSeconds:config.pollSeconds,...extra}));
  try {
    if(fs.existsSync(stopFile))fs.unlinkSync(stopFile);
    const snapshot=path.join(runDir,'snapshot.json');
    state=fs.existsSync(snapshot)?JSON.parse(fs.readFileSync(snapshot,'utf8')):startState(agents,risk,'REAL MARKET DATA · LOCAL PAPER');
    const paperHash=digest({agents,risk,config});
    if(state.paperConfigHash&&state.paperConfigHash!==paperHash)throw Error('Paper configuration changed; preserve the existing run and use a new runDirectory');
    if(state.configHash!==digest({agents,risk}))throw Error('Strategy configuration changed; use a new paper runDirectory');
    state.paperConfigHash=paperHash;
    atomic(path.join(ROOT,'runs/active.json'),JSON.stringify({directory:runDir,mode:'real-data-paper'}));
    if(!fs.existsSync(snapshot))saveState(runDir,state);
    const feed=new PublicMarketData(config);
    console.log(JSON.stringify({event:'started',mode:config.mode,agents:agents.map(a=>a.id),runDirectory:runDir,pid:process.pid}));
    while(running) {
      if(fs.existsSync(stopFile))break;
      status('polling');
      try {
        const snapshots=await feed.collect();
        const candidate=structuredClone(state),before=candidate.events.length;
        paperCycle(candidate,agents,risk,config,snapshots);
        const day=new Date().toISOString().slice(0,10),audit=path.join(runDir,'quotes',`${day}.jsonl`);
        fs.mkdirSync(path.dirname(audit),{recursive:true});
        fs.appendFileSync(audit,snapshots.map(s=>JSON.stringify(s.ok?{symbol:s.symbol,quote:s.quote}:{symbol:s.symbol,error:s.error,receivedAt:new Date().toISOString()})).join('\n')+'\n');
        saveState(runDir,candidate);state=candidate;cycles++;
        const errors=snapshots.filter(s=>!s.ok).map(s=>`${s.symbol}: ${s.error}`);
        status(errors.length?'degraded':'running',{errors,cycles});
        const newFills=state.events.slice(before).filter(e=>e.type==='entry'||e.type==='exit');
        const message=JSON.stringify({event:'cycle',...summary(state),errors});
        if(message!==lastMessage||newFills.length){console.log(message);lastMessage=message;}
      }catch(e){status('error',{message:e.message,cycles});console.error(JSON.stringify({event:'cycle-error',message:e.message}));}
      if(once)break;
      // Short sleeps allow stop requests without long blocking waits.
      for(let i=0;i<config.pollSeconds&&running&&!fs.existsSync(stopFile);i++)await new Promise(resolve=>setTimeout(resolve,1000));
    }
    status('stopped',{cycles});
  }finally{release();process.off('SIGINT',stop);process.off('SIGTERM',stop);}
  return state;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))runWorker({once:process.argv.includes('--once')}).catch(e=>{console.error(e.message);process.exitCode=1;});

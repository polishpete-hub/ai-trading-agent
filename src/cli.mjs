import fs from 'node:fs';
import path from 'node:path';
import {loadConfig,ROOT,startState,runBars,saveState,summary,parseLines,lock} from './runtime.mjs';
import {digest} from './engine.mjs';
import {makeDemo} from './demo.mjs';
import {assertTradingScope,loadTradingScope} from './trading-scope.mjs';
const [command,...args]=process.argv.slice(2);
const option=(name,fallback)=>{const i=args.indexOf(`--${name}`);return i<0?fallback:args[i+1];};
async function main() {
  const config=loadConfig();let agents=config.agents;const risk=config.risk;
  const id=option('agent','all');if(id!=='all')agents=agents.filter(a=>a.id===id);
  if(command==='watch')agents=agents.filter(a=>loadTradingScope().eligibleAgents.includes(a.id));
  if(!agents.length)throw Error('Unknown or out-of-scope agent id');
  if(command==='list') {console.table(agents.map(a=>({id:a.id,status:a.status,course:a.course})));return;}
  if(command==='serve') {await import('./server.mjs');return;}
  if(command==='paper') {const {runWorker}=await import('./paper-worker.mjs');await runWorker({once:args.includes('--once')});return;}
  if(command==='paper-stop') {fs.mkdirSync(path.join(ROOT,'runs'),{recursive:true});fs.writeFileSync(path.join(ROOT,'runs/paper-stop.json'),JSON.stringify({requestedAt:new Date().toISOString()}));console.log('Stop requested. Existing paper positions will be preserved, not liquidated.');return;}
  if(!['demo','replay','watch'].includes(command)) {
    console.log('Commands: list | demo | replay --input file.jsonl --out runs/name [--agent id] | watch --input file.jsonl --out runs/name | serve | paper [--once] | paper-stop');return;
  }
  const dir=path.resolve(ROOT,option('out',`runs/${command}-${new Date().toISOString().replace(/[:.]/g,'-')}`));
  const unlock=lock(dir);
  try {
    const snapshot=path.join(dir,'snapshot.json');
    let state=fs.existsSync(snapshot)?JSON.parse(fs.readFileSync(snapshot,'utf8')):startState(agents,risk,command==='demo'?'SYNTHETIC DEMO — NOT MARKET PERFORMANCE':'LOCAL PAPER');
    if(state.configHash!==digest({agents,risk}))throw Error('Configuration changed: use a new output directory');
    if(command==='demo') {
      if(state.events.length)throw Error('Demo output already exists; choose a new --out');
      const bars=makeDemo(agents);
      fs.mkdirSync(path.join(ROOT,'examples'),{recursive:true});
      fs.writeFileSync(path.join(ROOT,'examples/synthetic.jsonl'),bars.map(b=>JSON.stringify(b)).join('\n')+'\n');
      runBars(state,agents,risk,bars);saveState(dir,state);
    }else {
      const input=option('input');if(!input)throw Error('--input is required');
      const file=path.resolve(input);
      if(command==='replay') {
        if(state.events.length)throw Error('Replay output already exists; choose a new --out. Use watch to resume a feed.');
        runBars(state,agents,risk,parseLines(fs.readFileSync(file,'utf8')));saveState(dir,state);
      }else {
        if(state.feed&&state.feed.path!==file)throw Error('Cannot resume with a different input file');
        state.feed??={path:file,offset:0};
        let running=true;process.on('SIGINT',()=>{running=false;});process.on('SIGTERM',()=>{running=false;});
        console.log(`Local paper agents watching ${file}. Append complete JSON lines. No broker orders.`);
        while(running) {
          const buf=fs.readFileSync(file);if(buf.length<state.feed.offset)throw Error('Feed was truncated; use a new run');
          const rest=buf.subarray(state.feed.offset),end=rest.lastIndexOf(10);
          if(end>=0) {
            const bars=parseLines(rest.subarray(0,end+1).toString('utf8'));
            for(const bar of bars)assertTradingScope(bar.symbol,bar.assetClass);
            const candidate=structuredClone(state);runBars(candidate,agents,risk,bars);
            candidate.feed.offset+=end+1;saveState(dir,candidate);state=candidate;
            console.log(JSON.stringify(summary(state)));
          }
          if(args.includes('--once'))break;
          await new Promise(resolve=>setTimeout(resolve,1000));
        }
      }
    }
    console.log(JSON.stringify({...summary(state),output:dir},null,2));
  }finally{unlock();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

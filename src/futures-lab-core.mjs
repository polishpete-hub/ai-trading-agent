import {startState} from './runtime.mjs';
import {processBar,digest} from './engine.mjs';
import {deriveObservations} from './futures-observations.mjs';
export function newFuturesState(agents,config,mode) {
  const state=startState(agents,config.risk,mode==='historical'?'HISTORICAL RESEARCH · DELAYED FUTURES':'FORWARD PAPER · DELAYED FUTURES');
  Object.assign(state,{mode,labConfigHash:digest({agents,config}),histories:{},cursors:{},diagnostics:{},evaluations:{},equityHistory:[],decisionLog:[],feed:{},activatedAt:new Date().toISOString(),paused:false});
  for(const a of agents){state.evaluations[a.id]={bars:0,signals:0,rejections:0};state.diagnostics[a.id]={};}
  return state;
}
export function seedForward(state,agents,feeds,config,now=Date.now()) {
  for(const f of feeds.filter(f=>f.ok)) {
    state.histories[f.root]=f.bars.slice(-1600);state.cursors[f.root]=Date.parse(f.bars.at(-1).time);state.feed[f.root]=f.meta;
    for(const agent of agents) {
      const a=state.accounts[agent.id],last=f.bars.at(-1);
      a.history[f.root]=f.bars.slice(-1600);a.lastTime[f.root]=Date.parse(last.time);a.lastHash[f.root]=digest(last);a.marks[f.root]=last.close;
      const observations=deriveObservations(f.bars.slice(0,-1).slice(-1600),last,config);
      state.diagnostics[agent.id][f.root]={...observations[agent.id].diagnostic,reason:'Indicators seeded; forward fills start with new bars',time:last.closedAt};
    }
  }
  state.warmedThrough={...state.warmedThrough,...Object.fromEntries(feeds.filter(f=>f.ok).map(f=>[f.root,f.bars.at(-1).closedAt]))};
  state.lastMarketTime=Object.values(state.warmedThrough).sort().at(-1);
  state.lastPollAt=new Date(now).toISOString();return state;
}
function processOne(state,agents,config,bar,receivedAt) {
  const history=state.histories[bar.symbol]??=[],observations=deriveObservations(history,bar,config);
  const input={...bar,observations};
  for(const agent of agents) {
    const a=state.accounts[agent.id],e=state.evaluations[agent.id];
    const d=observations[agent.id].diagnostic;
    if(state.paused){delete a.pending[bar.symbol];input.observations[agent.id]={asOf:bar.closedAt,features:{}};}
    const logs=processBar(agent,a,input,config.risk);e.bars++;
    const decision=logs.find(x=>x.type==='decision');if(decision?.action==='enter')e.signals++;
    e.rejections+=logs.filter(x=>x.type==='rejected').length;
    state.diagnostics[agent.id][bar.symbol]={...d,time:bar.closedAt,reason:state.paused?'New entries paused':decision?.action==='wait'&&decision.reason!=='Missing current, timestamped setup observations'?decision.reason:d.reason,action:decision?.action??'wait'};
    for(const log of logs.filter(x=>x.type!=='decision'))state.events.push({...log,marketTime:log.time,receivedAt,mode:state.mode,paper:true});
    const last=state.decisionLog.findLast(x=>x.agent===agent.id&&x.symbol===bar.symbol);
    const reason=state.diagnostics[agent.id][bar.symbol].reason;
    if(!last||last.reason!==reason||decision?.action==='enter')state.decisionLog.push({agent:agent.id,symbol:bar.symbol,time:bar.closedAt,receivedAt,reason,action:decision?.action??'wait'});
  }
  history.push(bar);if(history.length>1600)history.shift();state.histories[bar.symbol]=history;state.cursors[bar.symbol]=Date.parse(bar.time);
}
function sample(state,time) {
  const point={time,equity:Object.fromEntries(Object.entries(state.accounts).map(([id,a])=>[id,a.equity]))};
  if(state.equityHistory.at(-1)?.time===time)state.equityHistory[state.equityHistory.length-1]=point;
  else state.equityHistory.push(point);
}
export function ingestFutures(state,agents,config,feeds,now=Date.now()) {
  const receivedAt=new Date(now).toISOString(),bars=[];
  state.lastPollAt=receivedAt;state.feedErrors=[];
  for(const f of feeds) {
    if(!f.ok){state.feedErrors.push({root:f.root,error:f.error});if(state.feed[f.root])state.feed[f.root].healthy=false;continue;}
    state.feed[f.root]=f.meta;
    if(state.mode!=='historical'&&!f.meta.healthy){state.feedErrors.push({root:f.root,error:'Provider data exceeds the allowed delay'});continue;}
    bars.push(...f.bars.filter(b=>Date.parse(b.time)>(state.cursors[f.root]??-Infinity)));
  }
  bars.sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)||config.roots.indexOf(a.symbol)-config.roots.indexOf(b.symbol));
  for(const b of bars) {
    if(state.mode==='forward'&&!state.histories[b.symbol])throw Error('Forward stream requires indicator warm-up first');
    processOne(state,agents,config,b,receivedAt);sample(state,b.closedAt);
  }
  state.decisionLog=state.decisionLog.slice(-500);
  // Keep research curves compact while preserving every intraday session boundary.
  if(state.equityHistory.length>10000)state.equityHistory=state.equityHistory.slice(-10000);
  state.lastMarketTime=bars.at(-1)?.closedAt??state.lastMarketTime;
  state.lastProcessedBars=bars.length;return state;
}
export function researchRun(agents,config,feeds,now=Date.now()) {
  const state=newFuturesState(agents,config,'historical');
  ingestFutures(state,agents,config,feeds,now);state.generatedAt=new Date(now).toISOString();
  state.sampleStart=feeds.filter(f=>f.ok).map(f=>f.bars[0].time).sort()[0];
  state.sampleEnd=state.lastMarketTime;return state;
}
export function accountMetrics(state,id,initial=10000) {
  const a=state.accounts[id],events=state.events.filter(e=>e.agent===id),exits=events.filter(e=>e.type==='exit'),wins=exits.filter(e=>e.netPnl>0),losses=exits.filter(e=>e.netPnl<0);
  const grossWin=wins.reduce((n,e)=>n+e.netPnl,0),grossLoss=-losses.reduce((n,e)=>n+e.netPnl,0);
  return {equity:a.equity,pnl:a.equity-initial,realized:a.realized,fees:a.fees,maxDrawdown:a.maxDrawdown,entries:events.filter(e=>e.type==='entry').length,
    closed:exits.length,wins:wins.length,losses:losses.length,winRate:exits.length?wins.length/exits.length:null,
    averageTrade:exits.length?exits.reduce((n,e)=>n+e.netPnl,0)/exits.length:null,profitFactor:grossLoss?grossWin/grossLoss:null,
    positions:Object.entries(a.positions).map(([symbol,p])=>({symbol,...p,mark:a.marks[symbol],unrealized:(a.marks[symbol]-p.entry)*p.direction*p.quantity*p.pointValue})),
    rejections:state.evaluations[id].rejections,signals:state.evaluations[id].signals,bars:state.evaluations[id].bars,
    lastDecision:a.lastDecision,halted:a.halted};
}
export function learningNotes(state,agents) {
  const notes=[];
  for(const a of agents) {
    const m=accountMetrics(state,a.id),rejected=state.events.filter(e=>e.agent===a.id&&e.type==='rejected');
    const byReason={};for(const r of rejected)byReason[r.reason]=(byReason[r.reason]??0)+1;
    const biggest=Object.entries(byReason).sort((a,b)=>b[1]-a[1])[0];
    notes.push({agent:a.id,type:'sample',text:m.closed?`${m.closed} closed simulated trades; mean net result $${m.averageTrade.toFixed(2)}. This small sample does not validate an edge.`:'No closed trades in this sample; profitability cannot be estimated.'});
    if(biggest)notes.push({agent:a.id,type:'risk',text:`${biggest[1]} rejected entries: ${biggest[0]}. Rules and limits were kept fixed.`});
    if(m.closed&&m.fees>Math.abs(m.pnl))notes.push({agent:a.id,type:'cost',text:`Simulated fees ($${m.fees.toFixed(2)}) exceed the magnitude of net P/L; execution assumptions matter.`});
  }
  return notes;
}
export function researchSummary(state,agents,config) {
  return {generatedAt:state.generatedAt,sampleStart:state.sampleStart,sampleEnd:state.sampleEnd,
    configHash:state.labConfigHash,implementationHash:state.implementationHash??null,
    interpretation:'Rolling historical windows overlap; they are not independent tests. No thresholds were optimized.',
    metrics:Object.fromEntries(agents.map(a=>[a.id,accountMetrics(state,a.id,config.risk.initialEquity)])),
    notes:state.learning??learningNotes(state,agents)};
}

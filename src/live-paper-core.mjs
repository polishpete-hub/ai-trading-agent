import {evaluate,clockParts} from './strategies.mjs';
import {validateBar,digest,fillPaperOrder,closePaperPosition,markAccount} from './engine.mjs';
import {checkQuote} from './market-data.mjs';
const DAY=86400000;
export function symbolsFor(agent,config){return agent.kind==='allocation'?config.etfSymbols:config.cryptoSymbols;}
function event(state,a,time,symbol,type,data){state.events.push({agent:a.id,time,symbol,type,...data});}
function decide(state,agent,a,bar,prior,now,initial=false) {
  let decision;
  if(initial&&agent.kind==='new_extreme')decision={action:'wait',reason:'Warmed up; waiting for a new daily breakout after activation'};
  else if(initial&&agent.kind==='allocation')decision={action:'target',weight:agent.parameters.weights[bar.symbol],reason:'Initialize equal-thirds allocation at current observed prices'};
  else decision=evaluate(agent,bar,prior,a);
  const position=a.positions[bar.symbol];
  if(decision.action==='target'&&agent.kind!=='allocation'&&Math.sign(decision.weight)===(position?.direction??0))decision={action:'wait',reason:'Latest daily regime already matches paper exposure'};
  if(decision.action==='target') {
    a.pending[bar.symbol]={...decision,signalTime:bar.closedAt,queuedAt:new Date(now).toISOString(),
      validUntil:new Date(Date.parse(bar.closedAt)+(agent.kind==='allocation'?5*DAY:36*3600000)).toISOString()};
  }
  a.lastDecision={...decision,time:new Date(now).toISOString(),symbol:bar.symbol,sourceBar:bar.time};
  a.live.decisions[bar.symbol]=a.lastDecision;
  event(state,a,new Date(now).toISOString(),bar.symbol,'decision',a.lastDecision);
}
export function ingestHistory(state,agent,a,bars,now) {
  if(!bars.length)throw Error('No completed daily history');
  const symbol=bars[0].symbol;
  for(let i=0;i<bars.length;i++) {
    const b=bars[i];validateBar(b);
    if(b.symbol!==symbol||!Number.isFinite(Date.parse(b.closedAt))||Date.parse(b.closedAt)>now||Date.parse(b.closedAt)<=Date.parse(b.time))throw Error('Invalid completed-bar timestamp');
    if(i&&Date.parse(b.time)<=Date.parse(bars[i-1].time))throw Error('History must be unique and chronological');
  }
  const latest=bars.at(-1),maxAge=agent.kind==='allocation'?5*DAY:DAY+10*60000;
  if(now-Date.parse(latest.closedAt)>maxAge)throw Error('Completed daily history is stale');
  if(agent.kind!=='allocation') {
    const last=bars.slice(-21);if(last.length<21)throw Error('Need 21 completed daily candles for warm-up');
    if(last.some((b,i)=>i&&Date.parse(b.time)-Date.parse(last[i-1].time)!==DAY))throw Error('Crypto warm-up contains a missing day');
  }
  a.live??={decisions:{},historyReady:{}};
  if(!a.history[symbol]?.length) {
    // Reconstruct indicator memory only; never execute historical signals or fills.
    const prior=[];
    for(const b of bars) {if(agent.kind==='new_extreme')evaluate(agent,b,prior,a);prior.push(b);}
    a.history[symbol]=prior.slice(-80);a.lastTime[symbol]=Date.parse(latest.time);a.lastHash[symbol]=digest(latest);
    a.marks[symbol]=latest.close;
    a.live.historyReady[symbol]={bars:prior.length,lastClose:latest.closedAt};
    decide(state,agent,a,latest,prior.slice(0,-1),now,true);return;
  }
  const prior=a.history[symbol],newBars=bars.filter(b=>Date.parse(b.time)>a.lastTime[symbol]);
  for(const b of newBars) {
    // Earlier catch-up bars update memory only; only the latest decision can trade now.
    if(b===newBars.at(-1))decide(state,agent,a,b,prior,now);
    else if(agent.kind==='new_extreme')evaluate(agent,b,prior,a);
    prior.push(b);if(prior.length>80)prior.shift();a.lastTime[symbol]=Date.parse(b.time);a.lastHash[symbol]=digest(b);
  }
  a.live.historyReady[symbol]={bars:prior.length,lastClose:latest.closedAt};
}
export function paperCycle(state,agents,risk,config,snapshots,now=Date.now()) {
  const at=new Date(now).toISOString(),bySymbol=new Map(snapshots.map(s=>[s.symbol,s]));
  state.live??={startedAt:at,cycles:0,quotes:{},agentStatus:{},errors:[]};
  state.live.lastPollAt=at;state.live.cycles++;state.live.errors=[];
  for(const s of snapshots) {
    if(s.ok) {
      state.live.quotes[s.symbol]={...s.quote,health:checkQuote(s.quote,now,config)};
    }else {
      state.live.errors.push({symbol:s.symbol,message:s.error,time:at});
      if(state.live.quotes[s.symbol])state.live.quotes[s.symbol].health={ok:false,reason:s.error};
    }
  }
  for(const agent of agents) {
    const a=state.accounts[agent.id],symbols=symbolsFor(agent,config),historyErrors=[];
    for(const symbol of symbols) {
      const s=bySymbol.get(symbol);if(!s?.ok){historyErrors.push(`${symbol}: ${s?.error??'No data'}`);continue;}
      try{ingestHistory(state,agent,a,s.bars,now);}catch(e){historyErrors.push(`${symbol}: ${e.message}`);}
    }
    a.live??={decisions:{},historyReady:{}};
    const day=clockParts(at).day;
    if(a.day!==day){a.day=day;a.dayStartEquity=a.equity;a.entriesToday=0;a.halted=false;}
    for(const symbol of symbols) {
      const s=bySymbol.get(symbol);if(!s?.ok)continue;
      const q=s.quote,health=checkQuote(q,now,config);
      if(health.ok||(health.reason==='Market closed'&&Number.isFinite(q.price)&&now-Date.parse(q.quoteTime)<5*DAY))a.marks[symbol]=q.price;
    }
    markAccount(a);
    if(a.equity<=a.dayStartEquity*(1-risk.dailyLossFraction))a.halted=true;
    const unhealthy=symbols.filter(symbol=>!bySymbol.get(symbol)?.ok||!checkQuote(bySymbol.get(symbol).quote,now,config).ok);
    const allFresh=unhealthy.length===0&&historyErrors.length===0;
    for(const symbol of symbols) {
      const s=bySymbol.get(symbol);if(!s?.ok||!checkQuote(s.quote,now,config).ok)continue;
      const q=s.quote,b={...q,time:at,open:q.price,close:q.price,executionQuote:{bid:q.bid,ask:q.ask}},logs=[];
      if(a.halted) {
        closePaperPosition(a,b,q.price,risk,logs,'Daily equity loss halt at observed quote');delete a.pending[symbol];
      }else if(allFresh&&a.pending[symbol]) {
        const order=a.pending[symbol];
        if(now>Date.parse(order.validUntil))event(state,a,at,symbol,'expired',{reason:'Daily signal validity elapsed'});
        else if(Date.parse(q.receivedAt)>=Date.parse(order.queuedAt)-30000)fillPaperOrder(a,b,order,risk,logs);
        else continue;
        delete a.pending[symbol];
      }
      for(const log of logs)state.events.push({...log,source:q.source,quoteTime:q.quoteTime,priceType:q.priceType,paper:true});
    }
    markAccount(a);
    const closed=unhealthy.length>0&&unhealthy.every(sym=>bySymbol.get(sym)?.ok&&checkQuote(bySymbol.get(sym).quote,now,config).reason==='Market closed');
    state.live.agentStatus[agent.id]={state:a.halted?'risk-halted':allFresh?'running':closed?'market-closed':'waiting-for-data',
      symbols,lastUpdate:at,details:historyErrors.length?historyErrors.join('; '):closed?'Waiting for the next regular session':unhealthy.length?'No new entries until all required quotes are fresh':'Daily signals; fresh quotes update paper positions',
      history:a.live.historyReady};
  }
  state.live.lastCycleCompletedAt=at;
  // Observed account marks only. Older runs begin charting here, without invented backfill.
  const sample={time:at,equity:{},status:{}};
  for(const agent of agents) {
    sample.equity[agent.id]=state.accounts[agent.id].equity;
    sample.status[agent.id]=state.live.agentStatus[agent.id].state;
  }
  const history=state.live.equityHistory??=[];
  if(history.at(-1)?.time===at)history[history.length-1]=sample;
  else history.push(sample);
  state.live.equityHistory=history.filter(p=>Date.parse(p.time)>=now-DAY).slice(-5760);
  return state;
}

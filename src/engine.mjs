import { evaluate, observation, clockParts, sessionFor } from './strategies.mjs';
import { createHash } from 'node:crypto';

const finite=Number.isFinite, EPS=1e-8;
const sum=xs=>xs.reduce((s,n)=>s+n,0);
export const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function validateBar(b) {
  if(!b||typeof b.symbol!=='string'||!/^[A-Za-z0-9_.:-]{1,40}$/.test(b.symbol)) throw Error('Invalid symbol');
  if(typeof b.time!=='string'||!/(Z|[+-]\d\d:\d\d)$/.test(b.time)||!finite(Date.parse(b.time))) throw Error('time must be an ISO timestamp with timezone');
  if(!Number.isInteger(b.timeframeMinutes)||b.timeframeMinutes<1) throw Error('Invalid timeframe');
  for(const key of ['open','high','low','close','pointValue','quantityStep','tickSize']) if(!finite(b[key])||b[key]<=0) throw Error(`Invalid ${key}`);
  if(!finite(b.volume)||b.volume<0) throw Error('Invalid volume');
  if(b.high<Math.max(b.open,b.close,b.low)||b.low>Math.min(b.open,b.close,b.high)) throw Error('Invalid OHLC envelope');
  if(!['stock','future','crypto','index'].includes(b.assetClass)) throw Error('Invalid assetClass');
  if(typeof b.shortable!=='boolean') throw Error('shortable must be explicit');
  if(b.assetClass==='future' && (!(b.marginPerUnit>0)||b.quantityStep!==1)) throw Error('Futures require marginPerUnit and integer contract steps');
  if(b.observations!==undefined&&(typeof b.observations!=='object'||Array.isArray(b.observations)||b.observations===null)) throw Error('Invalid observations');
  return b;
}
export function newAccount(id,risk) {
  return {id,balance:risk.initialEquity,equity:risk.initialEquity,positions:{},pending:{},memory:{},
    marks:{},history:{},lastTime:{},lastHash:{},day:null,dayStartEquity:risk.initialEquity,
    halted:false,entriesToday:0,closedTrades:0,wins:0,fees:0,realized:0,maxDrawdown:0,peak:risk.initialEquity,lastDecision:null};
}
function mark(a) {
  a.equity=a.balance+sum(Object.entries(a.positions).map(([sym,p])=>(a.marks[sym]-p.entry)*p.direction*p.quantity*p.pointValue));
  a.peak=Math.max(a.peak,a.equity); a.maxDrawdown=Math.max(a.maxDrawdown,a.peak-a.equity);
}
function rounded(price,tick,direction) {return +(direction>0?Math.ceil((price-EPS)/tick)*tick:Math.floor((price+EPS)/tick)*tick).toFixed(10);}
function fillPrice(raw,direction,b,r) {
  const price=b.executionQuote?(direction>0?b.executionQuote.ask:b.executionQuote.bid):raw;
  if(b.assetClass==='future'&&finite(r.futuresSlippageTicks))return rounded(price+direction*r.futuresSlippageTicks*b.tickSize,b.tickSize,direction);
  return rounded(price*(1+direction*r.slippageBps/10000),b.tickSize,direction);
}
function fee(price,quantity,b,r) {return b.assetClass==='future'&&finite(r.futuresCommissionPerContract)?quantity*r.futuresCommissionPerContract:price*quantity*b.pointValue*r.commissionBps/10000;}
function emit(log,a,b,type,data={}) {log.push({agent:a.id,time:b.time,symbol:b.symbol,type,...data});}
function close(a,b,raw,r,log,reason,quantity=null) {
  const p=a.positions[b.symbol]; if(!p)return;
  const q=quantity??p.quantity, price=fillPrice(raw,-p.direction,b,r);
  const cost=fee(price,q,b,r), gross=(price-p.entry)*p.direction*q*p.pointValue;
  const allocatedEntryFee=p.entryFees*q/p.quantity;
  a.balance+=gross-cost; a.fees+=cost; a.realized+=gross-cost-allocatedEntryFee;
  a.closedTrades++;if(gross-cost-allocatedEntryFee>0)a.wins++;
  p.quantity-=q;p.entryFees-=allocatedEntryFee;
  emit(log,a,b,'exit',{price,quantity:q,direction:p.direction,netPnl:gross-cost-allocatedEntryFee,reason});
  if(p.quantity<EPS)delete a.positions[b.symbol];
  mark(a);
}
function capacity(a,b,r,excluding=null) {
  const others=Object.entries(a.positions).filter(([s])=>s!==excluding);
  if(b.assetClass==='future') {
    const used=sum(others.map(([,p])=>p.marginPerUnit*p.quantity));
    return Math.max(0,Math.min(r.maxFuturesContracts-sum(others.filter(([,p])=>p.assetClass==='future').map(([,p])=>p.quantity)),(a.equity*r.maxMarginFraction-used)/b.marginPerUnit));
  }
  const used=sum(others.map(([s,p])=>Math.abs(a.marks[s]*p.quantity*p.pointValue)));
  return Math.max(0,(a.equity*r.maxGrossExposure-used)/(b.open*b.pointValue));
}
function enter(a,b,order,r,log) {
  const target=order.action==='target';
  const direction=target?Math.sign(order.weight):order.direction;
  let old=a.positions[b.symbol];
  if(target&&old&&(direction===0||old.direction!==direction)) {close(a,b,b.open,r,log,'Target exposure exit/reversal');old=null;}
  if(!direction)return;
  if(a.halted) {emit(log,a,b,'rejected',{reason:'Daily loss halt'});return;}
  if(!b.shortable&&direction<0) {emit(log,a,b,'rejected',{reason:'Instrument is not shortable'});return;}
  if(!target&&old)return;
  if(!old&&Object.keys(a.positions).length>=r.maxPositions) {emit(log,a,b,'rejected',{reason:'Position limit'});return;}
  const price=fillPrice(b.open,direction,b,r);
  let stop=order.stop,targetPrice=order.target;
  if(!target) {
    if(!finite(stop)||(price-stop)*direction<=0 || (targetPrice!==null && (!finite(targetPrice)||(targetPrice-price)*direction<=0))) {
      emit(log,a,b,'rejected',{reason:'Missing/inverted stop or target after opening gap'});return;
    }
    stop=rounded(stop,b.tickSize,-direction);
    if(targetPrice!==null)targetPrice=rounded(targetPrice,b.tickSize,-direction);
    if((price-stop)*direction<=0||(targetPrice!==null&&(targetPrice-price)*direction<=0)){emit(log,a,b,'rejected',{reason:'Invalid bracket after tick rounding'});return;}
  }
  const riskLeft=Math.max(0,a.equity*r.maxOpenRisk-sum(Object.entries(a.positions).map(([sym,p])=>finite(p.stop)?Math.max(0,(a.marks[sym]-p.stop)*p.direction)*p.quantity*p.pointValue:0)));
  // Budget includes estimated round-trip fees and a tick/slippage allowance at stop.
  const stopSlippage=b.assetClass==='future'&&finite(r.futuresSlippageTicks)?r.futuresSlippageTicks*b.tickSize:stop*r.slippageBps/10000;
  const unitRisk=target?Infinity:(Math.abs(price-stop)+b.tickSize+stopSlippage)*b.pointValue+fee(price,1,b,r)+fee(stop,1,b,r);
  let wanted=target?Math.abs(order.weight)*a.equity/(price*b.pointValue):Math.min(a.equity*r.riskPerTrade,riskLeft)/unitRisk;
  const cap=b.assetClass==='future'?capacity(a,b,r,b.symbol):capacity(a,b,r,b.symbol)*(b.open/price)/(1+r.commissionBps/10000);
  wanted=Math.min(wanted,cap);
  wanted=Math.floor((wanted+EPS)/b.quantityStep)*b.quantityStep;
  if(target&&old&&wanted<old.quantity-EPS) {
    close(a,b,b.open,r,log,'Reduce target exposure',old.quantity-wanted); return;
  }
  const extra=wanted-(old?.quantity??0);
  if(extra<b.quantityStep-EPS) {if(!old)emit(log,a,b,'rejected',{reason:'Risk/exposure budget cannot buy one quantity step',direction,stop,target:targetPrice,
    riskBudget:Math.min(a.equity*r.riskPerTrade,riskLeft),riskPerUnit:target?null:unitRisk,marginPerUnit:b.marginPerUnit??null,marginBudget:a.equity*r.maxMarginFraction,
    expectedEntry:price});return;}
  if(a.entriesToday>=r.maxEntriesPerDay) {emit(log,a,b,'rejected',{reason:'Daily entry limit'});return;}
  const cost=fee(price,extra,b,r);
  a.balance-=cost;a.fees+=cost;a.entriesToday++;
  if(old) {
    old.entry=(old.entry*old.quantity+price*extra)/wanted; old.quantity=wanted;old.entryFees+=cost;
  } else a.positions[b.symbol]={direction,entry:price,quantity:wanted,stop:target?null:stop,target:target?null:targetPrice,
    initialQuantity:wanted,partial:order.partial,partialDone:false,pointValue:b.pointValue,entryFees:cost,
    assetClass:b.assetClass,marginPerUnit:b.marginPerUnit??0,entryTime:b.time};
  emit(log,a,b,'entry',{price,quantity:extra,direction,stop:target?null:stop,target:target?null:targetPrice,reason:order.reason});
  mark(a);
}
function protection(a,b,r,log) {
  const p=a.positions[b.symbol];if(!p||!finite(p.stop))return;
  // Stop wins if stop and target are both crossed; OHLC cannot establish path.
  const hitStop=p.direction===1?b.low<=p.stop:b.high>=p.stop;
  if(hitStop) {close(a,b,p.direction===1?Math.min(b.open,p.stop):Math.max(b.open,p.stop),r,log,'Protective stop (stop-first OHLC policy)');return;}
  const hitTarget=finite(p.target)&&(p.direction===1?b.high>=p.target:b.low<=p.target);
  if(hitTarget) {
    if(p.partial&&!p.partialDone&&p.quantity>=2*b.quantityStep) {
      const qty=Math.floor((p.quantity/2)/b.quantityStep)*b.quantityStep;
      close(a,b,p.target,r,log,'First target: partial profit',qty);
      p.partialDone=true;p.stop=p.entry;p.target=null;
      // Conservative: without tick order, assume a breakeven return if present.
      if(p.direction===1?b.low<=p.stop:b.high>=p.stop)close(a,b,p.stop,r,log,'Breakeven after partial (conservative same-bar path)');
    } else close(a,b,p.target,r,log,'Profit target');
  }
}
export function processBar(agent,a,input,risk) {
  const b=validateBar(input),r=risk,log=[];
  if(b.timeframeMinutes!==agent.timeframeMinutes)return log;
  const t=Date.parse(b.time),last=a.lastTime[b.symbol];
  if(last!==undefined&&t<=last) {
    if(t===last&&digest(b)===a.lastHash[b.symbol])return log;
    throw Error(`Out-of-order or conflicting duplicate bar: ${b.symbol} ${b.time}`);
  }
  const history=a.history[b.symbol]??=[];
  if(history.length) {
    const prev=history.at(-1);
    for(const field of ['pointValue','quantityStep','tickSize','assetClass','timeframeMinutes'])if(prev[field]!==b[field])throw Error(`Instrument specification changed: ${field}`);
    if(t<Date.parse(prev.time)+prev.timeframeMinutes*60000)throw Error('Overlapping bars');
  }
  const now=clockParts(b.time),session=sessionFor(agent,b.time,r.sessionCloseMinuteET);
  if(a.day!==session.key) {
    a.day=session.key;a.dayStartEquity=a.equity;a.halted=false;a.entriesToday=0;
  }
  a.marks[b.symbol]=b.open;mark(a);
  if(a.equity<=a.dayStartEquity*(1-r.dailyLossFraction))a.halted=true;
  let hadExit=false;
  const existing=a.positions[b.symbol];
  if(existing&&agent.market==='intraday'&&sessionFor(agent,existing.entryTime,r.sessionCloseMinuteET).key!==session.key) {
    close(a,b,b.open,r,log,'Missing session-close bar: flatten at next available open');hadExit=true;
  }
  if(a.positions[b.symbol]&&agent.market==='intraday'&&session.cutoffPassed) {
    close(a,b,b.open,r,log,'Session cutoff passed: flatten at next available open');hadExit=true;
  }
  if(a.halted&&a.positions[b.symbol]) {close(a,b,b.open,r,log,'Daily loss halt at available open');hadExit=true;}
  const pending=a.pending[b.symbol];delete a.pending[b.symbol];
  if(pending&&!hadExit) {
    const age=t-Date.parse(pending.signalTime);
    const sameDay=agent.market!=='intraday'||sessionFor(agent,pending.signalTime,r.sessionCloseMinuteET).key===session.key;
    const entrySessionOpen=pending.action==='exit'||agent.market!=='intraday'||(!session.cutoffPassed&&(!session.extended||session.entryOpen));
    if(age>0&&age<=r.maxPendingBarGaps*b.timeframeMinutes*60000&&sameDay&&entrySessionOpen) {
      if(pending.action==='exit') {close(a,b,b.open,r,log,pending.reason);hadExit=true;}
      else enter(a,b,pending,r,log);
    }else emit(log,a,b,'expired',{reason:'Pending signal stale or outside signal session'});
  }
  const before=a.positions[b.symbol];protection(a,b,r,log);
  if(before&&!a.positions[b.symbol])hadExit=true;
  a.marks[b.symbol]=b.close;mark(a);
  if(a.equity<=a.dayStartEquity*(1-r.dailyLossFraction))a.halted=true;
  const f=observation(agent,b),pos=a.positions[b.symbol];
  if(pos&&f?.exitConfirmed===true) a.pending[b.symbol]={action:'exit',reason:'Explicit strategy exit observation',signalTime:b.time};
  if(pos&&agent.kind==='tori'&&f?.linesValid===true&&finite(f.safetyLine)) {
    if((b.close-f.safetyLine)*pos.direction<=0)a.pending[b.symbol]={action:'exit',reason:'Safety-line cross',signalTime:b.time};
    else pos.stop=pos.direction===1?Math.max(pos.stop,f.safetyLine):Math.min(pos.stop,f.safetyLine);
  }
  if(a.halted&&a.positions[b.symbol])a.pending[b.symbol]={action:'exit',reason:'Daily loss halt',signalTime:b.time};
  const endOfSession=agent.market==='intraday'&&(session.extended?(session.cutoffPassed||(now.minute<1080&&now.minute+b.timeframeMinutes>=session.closeMinute)):now.minute+b.timeframeMinutes>=r.sessionCloseMinuteET);
  if(endOfSession) {
    close(a,b,b.close,r,log,'Lab session-close fill');delete a.pending[b.symbol];
  }
  let decision;
  if(endOfSession)decision={action:'wait',reason:'Session closed'};
  else if(a.halted)decision={action:'wait',reason:'Daily loss halt'};
  else if(a.pending[b.symbol]?.action==='exit')decision={action:'wait',reason:'Exit queued for next open'};
  else if(hadExit)decision={action:'wait',reason:'No re-entry on an exit bar'};
  else if(a.positions[b.symbol]&&agent.market!=='daily')decision={action:'wait',reason:'Managing existing position'};
  else decision=evaluate(agent,b,history,a);
  if(['enter','target'].includes(decision.action)) {
    const cur=a.positions[b.symbol];
    // Target strategies only rebalance on a state change, except monthly allocation.
    if(decision.action==='target'&&agent.kind!=='allocation'&&Math.sign(decision.weight)===(cur?.direction??0))decision={action:'wait',reason:'Target direction unchanged'};
    else a.pending[b.symbol]={...decision,signalTime:b.time};
  }
  a.lastDecision={...decision,time:b.time,symbol:b.symbol};
  emit(log,a,b,'decision',decision);
  history.push(b);if(history.length>1600)history.shift();
  a.lastTime[b.symbol]=t;a.lastHash[b.symbol]=digest(b);mark(a);
  return log;
}
// Reuse accounting for real-data paper quotes without passing invented OHLC bars.
export {enter as fillPaperOrder,close as closePaperPosition,mark as markAccount};

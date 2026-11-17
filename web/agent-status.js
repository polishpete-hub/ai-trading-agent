// Read-only presentation of current controls and the last recorded evaluation.
// This module never authorizes an entry or changes execution state.
const clock=minute=>Number.isInteger(minute)&&minute>=0&&minute<=1440?`${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`:'unknown';
const stamp=value=>typeof value==='string'&&value?Date.parse(value):NaN;
export function agentStatus(lab,id,root='MNQ',mode='forward') {
  const agent=lab?.agents?.find(a=>a.id===id),view=lab?.[mode],metric=view?.metrics?.[id],diag=view?.diagnostics?.[id]?.[root],feed=lab?.feed?.[root];
  const start=agent?.parameters?.start??570,end=Math.min(agent?.parameters?.end??960,lab?.config?.risk?.sessionCloseMinuteET??960);
  const entryWindow=agent?.parameters?.sessionMode==='extended-ny-18-16'?'18:00–16:00 next day ET':`${clock(start)}–${clock(end)} ET`,now=stamp(lab?.at),barTime=stamp(feed?.lastCompletedBar);
  const barAgeMinutes=Number.isFinite(now)&&Number.isFinite(barTime)?(now-barTime)/60000:null;
  const base={entryWindow,lastReason:diag?.reason??null,reasonAt:diag?.time??null,lastCompletedBar:feed?.lastCompletedBar??null,barAgeMinutes};
  const result=(code,label,detail)=>({...base,code,label,detail});
  if(!agent?.experiment)return result('missing-inputs','Waiting for footprint data','Required bid/ask footprint observations are not supplied by these OHLCV candles.');
  if(mode==='research')return result('historical','Historical sample','Saved simulation; current controls and feed health do not change this result.');
  if(!lab?.worker?.fresh||!['running','polling','entries-paused','degraded','error'].includes(lab.worker.phase))return result('offline','Worker offline','The worker is not reporting a fresh operating heartbeat.');
  if(lab.worker.phase==='error')return result('worker-error','Worker needs data',lab.worker.error??'The worker reported a collection error.');
  if(view?.paused)return result('paused','Entries paused','New entries are disabled. Existing paper exits continue to be checked when usable bars arrive.');
  if(metric?.halted)return result('risk-halt','Risk halt','The recorded account risk halt blocks new entries.');
  if(!feed?.healthy)return result('feed-unavailable','Waiting for feed','An accepted delayed feed is required for this market.');
  if(barAgeMinutes===null||barAgeMinutes<0||barAgeMinutes>(lab.config?.maxFeedAgeMinutes??25))return result('bars-unavailable','Waiting for recent bars','The quote timestamp alone does not confirm a recent completed candle.');
  if(metric?.positions?.length)return result('position-open','Managing paper position',`${metric.positions.length} existing paper position(s); decisions use completed delayed bars.`);
  if(!diag||diag.reason==='New entries paused'||!Number.isFinite(stamp(diag.time))||stamp(diag.time)<barTime)return result('awaiting-evaluation','Awaiting next evaluation','Entries are enabled; the latest completed-bar evaluation has not caught up to the current state.');
  if(['Outside entry window','Session closed'].includes(diag.reason))return result('outside-window','Outside entry window','The last evaluated delayed bar is outside the configured entry window.');
  if(diag.action==='enter')return result('setup','Setup detected','The last completed bar produced a setup. A signal is not a confirmed fill; check the journal.');
  return result('monitoring','Monitoring setups',diag.reason??'Waiting for a qualifying completed-bar setup.');
}

export function latestRejection(events,id,root=null) {
  return (events??[]).findLast(e=>e.agent===id&&e.type==='rejected'&&(root===null||e.symbol===root))??null;
}

// Individual recorded fills, newest appended first. Never infer a complete trade,
// join across a truncated journal, or borrow aggregate fees/current account data.
export function recentPaperFills(events,id) {
  const validTime=x=>Number.isFinite(stamp(x))?x:null;
  const price=x=>Number.isFinite(x)&&x>0?x:null;
  return (Array.isArray(events)?events:[]).filter(e=>e&&e.agent===id&&e.paper===true&&e.mode==='forward'&&['NQ','MNQ'].includes(e.symbol)&&['entry','exit'].includes(e.type)).slice(-6).reverse().map(e=>({
    type:e.type,symbol:e.symbol,direction:e.direction===1?'long':e.direction===-1?'short':null,
    quantity:Number.isInteger(e.quantity)&&e.quantity>0?e.quantity:null,price:price(e.price),
    time:validTime(e.time),receivedAt:validTime(e.receivedAt),reason:typeof e.reason==='string'?e.reason:'Reason not recorded',
    netPnl:e.type==='exit'&&Number.isFinite(e.netPnl)?e.netPnl:null,
    stop:e.type==='entry'?price(e.stop):null,target:e.type==='entry'?price(e.target):null
  }));
}

// Historical event fields only: never substitute current account values or an older attempt.
export function rejectionDetails(events,id,root) {
  if(!['NQ','MNQ'].includes(root))return null;
  const event=latestRejection(events,id,root);if(!event)return null;
  const amount=(value,positive=false)=>Number.isFinite(value)&&(positive?value>0:value>=0)?value:null;
  const riskPerContract=amount(event.riskPerUnit,true),riskBudget=amount(event.riskBudget);
  const marginPerContract=amount(event.marginPerUnit,true),marginAllowance=amount(event.marginBudget);
  const shortfall=(required,budget)=>required===null||budget===null?null:Math.max(0,required-budget);
  return {symbol:root,reason:event.reason??'Reason not recorded',time:event.marketTime??event.time??null,receivedAt:event.receivedAt??null,
    riskPerContract,riskBudget,riskShortfall:shortfall(riskPerContract,riskBudget),marginPerContract,marginAllowance,marginShortfall:shortfall(marginPerContract,marginAllowance)};
}

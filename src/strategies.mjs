// Deterministic signals. Source ambiguity is preserved in each strategy.json.
export const wait = reason => ({ action: 'wait', reason });
const finite = Number.isFinite;
export function clockParts(time) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(new Date(time)).map(x=>[x.type,x.value]));
  return { day:`${p.year}-${p.month}-${p.day}`, minute:+p.hour*60 + +p.minute };
}
export function sessionFor(agent,time,closeMinute=960) {
  const now=clockParts(time),p=agent.parameters??{},extended=p.sessionMode==='extended-ny-18-16';
  if(p.sessionMode&&!extended)throw Error('Unsupported strategy session mode');
  if(!extended)return {...now,key:now.day,extended:false,entryOpen:now.minute>=(p.start??570)&&now.minute<(p.end??960),cutoffPassed:now.minute>=closeMinute,closeMinute};
  const key=now.minute>=1080?new Date(Date.parse(now.day+'T12:00:00Z')+86400000).toISOString().slice(0,10):now.day;
  const weekday=new Date(key+'T12:00:00Z').getUTCDay(),businessDay=weekday>=1&&weekday<=5;
  return {...now,key,extended:true,entryOpen:businessDay&&(now.minute>=1080||now.minute<960),cutoffPassed:!businessDay||(now.minute>=960&&now.minute<1080),closeMinute:960};
}
export function observation(agent, bar) {
  const o = bar.observations?.[agent.id];
  if (!o || !o.features || !finite(Date.parse(o.asOf))) return null;
  const t=Date.parse(o.asOf), end=Date.parse(bar.time)+bar.timeframeMinutes*60000;
  if(t<Date.parse(bar.time)||t>end) return null;
  return o.features;
}
function directional(direction, stop, target, reason, partial=false) {
  return {action:'enter', direction, stop, target, reason, partial};
}
function crossed(previous, now, level, direction) {
  return finite(level) && (direction===1 ? previous<=level && now>level : previous>=level && now<level);
}
export function evaluate(agent, bar, history, account) {
  if(agent.status==='blocked') return wait(agent.blockedReason);
  if(bar.timeframeMinutes!==agent.timeframeMinutes) return wait(`Requires ${agent.timeframeMinutes}-minute bars`);
  const p=agent.parameters, f=observation(agent,bar) || {}, prev=history.at(-1);
  const pos=account.positions[bar.symbol];
  const now=clockParts(bar.time);
  if(agent.market==='intraday' && !sessionFor(agent,bar.time).entryOpen) return wait('Outside entry window');
  if(agent.kind==='allocation') {
    const weight=p.weights[bar.symbol];
    if(!weight) return wait('Not in the VTI/TLT/GLD portfolio');
    if(bar.assetClass!=='stock') return wait('Allocation requires stock/ETF bars');
    if(prev && prev.time.slice(0,7)===bar.time.slice(0,7)) return wait('Monthly rebalance not due');
    return {action:'target',weight,reason:'Monthly equal-thirds allocation'};
  }
  if(['age_high','new_extreme'].includes(agent.kind)) {
    if(bar.assetClass!=='crypto') return wait('Original strategy requires crypto prices');
    if(bar.timeframeMinutes!==1440) return wait('Requires daily bars');
    if(history.length<p.lookback) return wait('Warm-up: need 20 prior daily bars');
    // Reject missing daily observations instead of counting missing days as bars.
    const recent=[...history.slice(-p.lookback),bar];
    if(recent.some((b,i)=>i && Date.parse(b.time)-Date.parse(recent[i-1].time)!==86400000)) return wait('Crypto daily history contains a gap');
    if(agent.kind==='age_high') {
      const window=recent.slice(-p.lookback); let extreme=-Infinity, last=0;
      window.forEach((b,i)=>{if(b.high>=extreme){extreme=b.high;last=i;}});
      const age=window.length-1-last;
      return {action:'target',weight:age<=p.longAge?p.weight:age>=p.shortAge?-p.weight:0,reason:`20-day high age ${age}`};
    }
    const old=history.slice(-p.lookback), high=bar.high>Math.max(...old.map(b=>b.high)), low=bar.low<Math.min(...old.map(b=>b.low));
    // Both extremes in one daily bar have unknown intrabar order.
    if(high&&low) return wait('Both new extremes in one bar; ambiguous order');
    const memory=account.memory[bar.symbol]??={};
    if(high) memory.lastHigh=bar.time;
    if(low) memory.lastLow=bar.time;
    const age=t=>t ? (Date.parse(bar.time)-Date.parse(t))/86400000 : Infinity;
    if(high) return {action:'target',weight:p.weight,reason:'New high above prior 20 daily highs'};
    if(low&&!p.longOnly) return {action:'target',weight:-p.weight,reason:'New low below prior 20 daily lows'};
    if(pos && age(pos.direction===1?memory.lastHigh:memory.lastLow)>=p.expiry) return {action:'target',weight:0,reason:'Five days without a new extreme'};
    return wait('No new extreme or expiry');
  }
  if(agent.kind==='volatility') {
    if(bar.symbol!=='SPVIXSTR_SIM'||bar.assetClass!=='index') return wait('Requires SPVIXSTR_SIM index observations, not spot VIX or an unvalidated proxy');
    if(!(f.vix>0&&f.vix3m>0)) return wait('Missing contemporaneous VIX and VIX3M');
    const h=f.vix3m<15?.85:f.vix3m<17?.90:f.vix3m<20?.95:f.vix3m<25?1:1.1;
    const q=f.vix/f.vix3m;
    return {action:'target',weight:q<h?-p.weight:q>1.1?p.weight:0,reason:`VIX/VIX3M=${q.toFixed(4)}; short threshold ${h}; long threshold 1.10`};
  }
  if(!prev) return wait('Need a previous completed bar');
  if(!observation(agent,bar)) return wait('Missing current, timestamped setup observations');
  for(const feature of agent.requiredFeatures) if(f[feature]!==true) return wait(`Required confirmation: ${feature}`);
  let direction=p.direction??f.direction;
  if(p.warrior) {
    direction=1;
    if(bar.assetClass!=='stock') return wait('Warrior gap/float filters require stocks; no automatic futures substitution');
    if(!(f.gapPercent>4&&f.floatShares>0&&f.floatShares<50e6&&bar.close>=1.5&&bar.close<=10)) return wait('Warrior lab stock-selection filter not met');
    if(p.micro && !(f.floatShares<10e6)) return wait('Micro pullback requires float under 10 million');
    if(p.pullbackNumber && f.pullbackNumber!==p.pullbackNumber) return wait(`Requires pullback ${p.pullbackNumber}`);
  }
  if(agent.id.startsWith('sml-') && bar.assetClass!=='stock') return wait('SML original strategy requires stock bars; futures adaptation is not enabled');
  if(agent.kind==='orb') {
    const window=history.filter(b=>{const c=clockParts(b.time);return c.day===now.day&&c.minute>=570&&c.minute<570+p.rangeMinutes;});
    if(window.length!==p.rangeMinutes||window.some((b,i)=>clockParts(b.time).minute!==570+i)) return wait('Opening range incomplete');
    const high=Math.max(...window.map(b=>b.high)),low=Math.min(...window.map(b=>b.low));
    direction=crossed(prev.close,bar.close,high,1)?1:crossed(prev.close,bar.close,low,-1)?-1:0;
    if(p.warrior&&direction!==1) return wait('Warrior is long only');
    if(!direction) return wait('No confirmed close beyond opening range');
    return directional(direction,p.rangeMinutes===1?low:f.stop,f.target,'Opening range close breakout',!!p.warrior);
  }
  if(agent.kind==='tori') {
    const pf=observation(agent,prev);
    if(!pf||![pf.actionLine,f.actionLine,f.safetyLine].every(finite)) return wait('Need current and previous action line plus current safety line');
    direction=f.direction;
    if(![1,-1].includes(direction)) return wait('Direction must be +1 or -1');
    const cross=direction===1?prev.close<=pf.actionLine&&bar.close>f.actionLine:prev.close>=pf.actionLine&&bar.close<f.actionLine;
    if(!cross) return wait('No closed-bar action-line cross');
    return directional(direction,f.safetyLine,p.horizontal?f.target:null,'Closed-bar trendline cross (lab timing variant)');
  }
  if(agent.kind==='skew'||agent.kind==='dna') {
    const pf=observation(agent,prev);
    if(!pf||!finite(pf.delta)) return wait('Need previous bar footprint delta');
    if(Date.parse(bar.time)-Date.parse(prev.time)!==bar.timeframeMinutes*60000) return wait('Confirmation must be the very next time bar');
    if(agent.kind==='skew') {
      if(!(pf.priceLevels>=6)) return wait('Signal bar needs at least six price levels (lab boundary)');
      if([pf.volumeTopThird,pf.volumeBottomThird].some(v=>v!==undefined&&(!finite(v)||v<0||v>1))) return wait('Footprint volume shares must be fractions between zero and one');
      const long=prev.close>prev.open&&pf.delta>0&&pf.volumeTopThird>=.7&&bar.high>prev.high;
      const short=prev.close<prev.open&&pf.delta<0&&pf.volumeBottomThird>=.7&&bar.low<prev.low;
      direction=long?1:short?-1:0;
    } else {
      const short=prev.close>prev.open&&pf.delta<0&&bar.close<bar.open&&bar.low<prev.low;
      const long=prev.close<prev.open&&pf.delta>0&&bar.close>bar.open&&bar.high>prev.high;
      direction=long?1:short?-1:0;
    }
    if(!direction) return wait('Two-bar footprint rule not met');
    return directional(direction,f.stop,f.target,'Next-bar footprint confirmation; supplied lab exits');
  }
  if(agent.kind==='imbalance') {
    if(!(f.buyImbalanceRatio>=4&&f.sellImbalanceRatio>=4&&finite(f.buyImbalancePrice)&&finite(f.sellImbalancePrice))) return wait('Need 4:1 buy/sell imbalances and their prices');
    direction=bar.close>bar.open&&f.sellImbalancePrice<f.buyImbalancePrice?1:bar.close<bar.open&&f.buyImbalancePrice>f.sellImbalancePrice?-1:0;
    if(!direction) return wait('No ordered imbalance');
    return directional(direction,f.stop,f.target,'Ordered imbalances plus supplied price confirmation');
  }
  if(agent.kind!=='context') return wait('No executable evaluator');
  if(![1,-1].includes(direction)) return wait('Direction must be +1 or -1');
  if(p.trigger) {
    const level=p.trigger==='previous'?(direction===1?prev.high:prev.low):f[p.trigger];
    if(!crossed(prev.close,bar.close,level,direction)) return wait(`No close-confirmed ${p.trigger} crossing`);
    if(p.trigger==='roundLevel'&&Math.abs(level*2-Math.round(level*2))>1e-7) return wait('Round level must be a whole or half dollar');
  }
  return directional(direction,p.roundStop?bar.close-.10:f.stop,p.targetField?f[p.targetField]:f.target,'All explicit setup observations satisfied',!!p.warrior);
}

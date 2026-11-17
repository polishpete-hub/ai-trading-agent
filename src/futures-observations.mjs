const mean=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const max=bs=>Math.max(...bs.map(b=>b.high));
const min=bs=>Math.min(...bs.map(b=>b.low));
function ema(bs,n){let v=bs[0]?.close;for(const b of bs.slice(1))v=b.close*2/(n+1)+v*(1-2/(n+1));return v;}
function contiguous(bs){return bs.every((b,i)=>!i||Date.parse(b.time)-Date.parse(bs[i-1].time)===60000);}
export function contextFor(history,bar,h,extended=false) {
  const recent=history.slice(-80),all=[...recent,bar],cashHistory=history.filter(b=>b.marketDay===bar.marketDay&&b.marketMinute>=570&&b.marketMinute<960);
  const cash=[...cashHistory,...(bar.marketMinute>=570&&bar.marketMinute<960?[bar]:[])];
  const anchorDay=bar.marketMinute>=1080?bar.marketDay:new Date(Date.parse(bar.marketDay+'T12:00:00Z')-86400000).toISOString().slice(0,10);
  const nextDay=new Date(Date.parse(anchorDay+'T12:00:00Z')+86400000).toISOString().slice(0,10);
  const inExtended=b=>(b.marketDay===anchorDay&&b.marketMinute>=1080)||(b.marketDay===nextDay&&b.marketMinute<960);
  const today=extended?history.filter(inExtended):cashHistory,contextBars=extended?[...today,...(inExtended(bar)?[bar]:[])]:cash;
  const anchor=contextBars.find(b=>b.marketMinute===1080),anchorObserved=!extended||!!anchor;
  const vol=contextBars.reduce((n,b)=>n+b.volume,0),vwap=vol?contextBars.reduce((n,b)=>n+(b.high+b.low+b.close)/3*b.volume,0)/vol:null;
  const ranges=all.slice(-(h.atrPeriod+1)).slice(1).map((b,i)=>Math.max(b.high-b.low,Math.abs(b.high-all.slice(-(h.atrPeriod+1))[i].close),Math.abs(b.low-all.slice(-(h.atrPeriod+1))[i].close)));
  const trendEma=all.length>=h.emaPeriod?ema(all,h.emaPeriod):null,priorEma=all.length>h.emaPeriod+3?ema(all.slice(0,-3),h.emaPeriod):null;
  const direction=Number.isFinite(priorEma)&&trendEma&&vwap&&bar.close>vwap&&trendEma>priorEma?1:Number.isFinite(priorEma)&&trendEma&&vwap&&bar.close<vwap&&trendEma<priorEma?-1:0;
  const prev=history.at(-1),structure=[...history.slice(-(h.structureBars-1)),bar];
  return {recent,all,today,cash,vwap,ema:trendEma,atr:ranges.length>=h.atrPeriod?mean(ranges):null,direction,prev,structure,anchorObserved,contextBars:contextBars.length,expectedContextBars:extended&&anchor?Math.round((Date.parse(bar.time)-Date.parse(anchor.time))/60000)+1:null,
    valid:anchorObserved&&!!prev&&history.length>=h.emaPeriod&&contiguous(all.slice(-Math.max(h.impulseBars+h.structureBars,h.atrPeriod+1))),
    priorClose:history.findLast(b=>b.marketDay<bar.marketDay&&b.marketMinute===959)?.close};
}
export const variantNotes={
  'opf-opening-range':'First 15 cash-session bars; close outside the range; session VWAP and rising/falling EMA20 agree. Stop beyond the latest three bars; 2R target.',
  'opf-flag':'Eight-bar impulse of at least 1.5 ATR, a three-bar countertrend pullback no wider than 1.5 ATR, then a close beyond its range with VWAP/EMA agreement.',
  'opf-vwap-reclaim':'Long-only test: price was below current session VWAP within eight bars, the last three bars hold above it in a range at most 1.5 ATR, then close above the range.',
  'opf-gap-fill':'At least one ATR between the 9:30 open and previous 15:59 close; three-bar range break toward that prior close with VWAP/EMA agreement and at least 2R room.',
  'opf-yellow-line':'Two confirmed swing anchors (two bars on either side), lower highs for long or higher lows for short; close crosses their projected line with VWAP/EMA agreement.'
};
export function deriveObservations(history,bar,config) {
  if(history.length&&Date.parse(history.at(-1).time)>=Date.parse(bar.time))throw Error('Observation history must precede the signal bar');
  const h=config.hypotheses,cashContext=contextFor(history,bar,h),extendedContext=config.extendedHours?contextFor(history,bar,h,true):null,output={};
  const p=history.slice(-3);
  for(const id of config.enabledAgents) {
    const extended=config.extendedHours?.agents.includes(id)===true,c=extended?extendedContext:cashContext,stopFor=d=>d===1?min(c.structure)-bar.tickSize:max(c.structure)+bar.tickSize;
    let direction=0,trigger=null,target=null,reason='Waiting for the quantified setup',checks=[],ok=false;
    const add=(label,pass)=>checks.push({label,pass:!!pass});
    if(extended)add('18:00 session anchor observed',c.anchorObserved);
    if(!c.valid||!c.atr||!c.vwap||p.length<3){output[id]={asOf:bar.closedAt,features:{},diagnostic:{reason:extended&&!c.anchorObserved?'Waiting for an observed 18:00 session anchor':'Warming indicators or a gap in minute bars',checks}};continue;}
    if(id==='opf-opening-range') {
      const range=c.today.filter(b=>b.marketMinute<585),complete=range.length===15&&range.every((b,i)=>b.marketMinute===570+i);
      if(complete)direction=c.prev.close<=max(range)&&bar.close>max(range)?1:c.prev.close>=min(range)&&bar.close<min(range)?-1:0;
      add('Complete 9:30–9:45 range',complete);add('Close crosses range',direction);add('VWAP + EMA alignment',direction&&direction===c.direction);
      ok=checks.every(x=>x.pass);reason=ok?'Quantified opening-range breakout':'Waiting for an aligned opening-range break';
    } else if(id==='opf-flag') {
      const impulse=history.slice(-(h.impulseBars+3),-3),move=impulse.at(-1).close-impulse[0].open;
      direction=move>=h.impulseAtr*c.atr?1:move<=-h.impulseAtr*c.atr?-1:0;
      const counter=direction===1?p.at(-1).close<p[0].open:direction===-1&&p.at(-1).close>p[0].open;
      trigger=direction===1?max(p):min(p);
      add('Impulse at least 1.5 ATR',direction);add('Three-bar pullback',counter);add('Compression within 1.5 ATR',max(p)-min(p)<=h.compressionAtr*c.atr);
      add('Close beyond pullback',direction&&((bar.close-trigger)*direction>0)&&((c.prev.close-trigger)*direction<=0));add('VWAP + EMA alignment',direction&&direction===c.direction);
      ok=checks.every(x=>x.pass);reason=ok?'Quantified flag break':'Waiting for impulse, pullback and aligned break';
    } else if(id==='opf-vwap-reclaim') {
      direction=1;trigger=max(p);
      add('Recent price below session VWAP',(extended?c.today:history).slice(-h.reclaimBars).some(b=>(extended||(b.marketDay===bar.marketDay&&b.marketMinute>=570))&&b.close<c.vwap));
      add('Three closes hold above VWAP',p.every(b=>b.close>c.vwap));add('Compression within 1.5 ATR',max(p)-min(p)<=h.compressionAtr*c.atr);
      add('Close breaks consolidation',c.prev.close<=trigger&&bar.close>trigger);add('Uptrend alignment',c.direction===1);
      ok=checks.every(x=>x.pass);reason=ok?'Quantified VWAP reclaim continuation':'Waiting for reclaim, support and renewed breakout';
    } else if(id==='opf-gap-fill') {
      const open=c.cash.find(b=>b.marketMinute===570)?.open;
      direction=c.priorClose>open?1:c.priorClose<open?-1:0;target=c.priorClose;trigger=direction===1?max(p):min(p);
      add('Prior close and cash open known',Number.isFinite(open)&&Number.isFinite(c.priorClose));add('Gap at least one ATR',Math.abs(open-c.priorClose)>=c.atr);
      add('Gap still unfilled',direction&&(target-bar.close)*direction>0);add('Break toward gap',direction&&(bar.close-trigger)*direction>0&&(c.prev.close-trigger)*direction<=0);
      add('VWAP + EMA alignment',direction&&direction===c.direction);add('At least 2R to previous close',direction&&(target-bar.close)*direction>=Math.abs(bar.close-stopFor(direction))*h.targetR);
      ok=checks.every(x=>x.pass);reason=ok?'Quantified gap-fill continuation':'Waiting for an aligned break with room to the prior close';
    } else if(id==='opf-yellow-line') {
      const bs=c.today.slice(-60),n=h.pivotLeftRight,highs=[],lows=[];
      for(let i=n;i<bs.length-n;i++) {const near=bs.slice(i-n,i+n+1);if(bs[i].high===max(near)&&near.filter(x=>x.high===bs[i].high).length===1)highs.push(bs[i]);if(bs[i].low===min(near)&&near.filter(x=>x.low===bs[i].low).length===1)lows.push(bs[i]);}
      const candidates=[{d:1,anchors:highs.slice(-2),field:'high'},{d:-1,anchors:lows.slice(-2),field:'low'}];let anchored=false;
      for(const z of candidates) {
        if(z.anchors.length!==2)continue;const [a,b]=z.anchors;
        if((b[z.field]-a[z.field])*z.d>=0)continue;anchored=true;
        const slope=(b[z.field]-a[z.field])/(Date.parse(b.time)-Date.parse(a.time)),line=t=>b[z.field]+slope*(Date.parse(t)-Date.parse(b.time));
        if((c.prev.close-line(c.prev.time))*z.d<=0&&(bar.close-line(bar.time))*z.d>0&&c.direction===z.d){direction=z.d;trigger=line(bar.time);break;}
      }
      add('Two confirmed swing anchors',anchored);add('Aligned close through projected line',direction);
      ok=checks.every(x=>x.pass);reason=ok?'Quantified two-anchor trendline break':'Waiting for confirmed anchors and an aligned line break';
    }
    const stop=direction?stopFor(direction):null;
    if(ok&&target===null)target=bar.close+direction*Math.abs(bar.close-stop)*h.targetR;
    const features=ok?{direction,stop,target,breakout:trigger,priorClose:target,marketAligned:true,trendAligned:true,flagConfirmed:true,vwapReclaimed:true,supportConfirmed:true,squeezeConfirmed:true,gapPresent:true,gapFillConfirmed:true,lineValid:true,lineBreakConfirmed:true}:{};
    output[id]={asOf:bar.closedAt,features,diagnostic:{reason,checks,vwap:c.vwap,ema:c.ema,atr:c.atr,direction:ok?direction:0,stop:ok?stop:null,target:ok?target:null,variant:extended?'quantified-extended-v2':'quantified-lab-v1',contextBasis:extended?'Observed bars since 18:00 ET':'Cash-session bars',contextBars:c.contextBars,expectedContextBars:c.expectedContextBars}};
  }
  return output;
}

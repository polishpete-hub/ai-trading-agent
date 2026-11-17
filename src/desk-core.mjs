import {hash,mergeNews,newsTimestamp,SOURCES} from './desk-sources.mjs';
import {tradeDate,zonedParts,inQuietPeriod} from './desk-time.mjs';
import {treasuryContext} from './desk-treasury.mjs';
export const CHECKLIST=[
  {id:'data',title:'Confirm price timestamps and source delay',basis:'Live-data readiness'},
  {id:'events',title:'Review scheduled releases and missing calendar coverage',basis:'SML: catalyst and trading environment preparation'},
  {id:'levels',title:'Mark prior cash and overnight levels; check coverage',basis:'SML: watchlist and multiple-timeframe preparation'},
  {id:'setup',title:'Write the trigger, invalidation and intended exit before entry',basis:'SML: constructing setups; OPF: written trading plan'},
  {id:'risk',title:'Check size, costs and remaining drawdown before entry',basis:'SML: position sizing; OPF: risk management'},
  {id:'journal',title:'Record the setup and review the outcome after the session',basis:'SML: trade journal and KPI review'}
];
export const initialDesk=()=>({version:1,createdAt:new Date().toISOString(),market:{},feed:{},news:[],calendar:[],context:{},sources:{},alerts:[],changes:[],completed:{},briefs:[],levelCursors:{}});
const severity={low:0,medium:1,high:2};
export const sourcePollMinutes=(kind,settings)=>['calendar','daily-context'].includes(kind)?settings.calendarPollMinutes:settings.newsPollMinutes;
export function sourceCondition(health,kind,settings,now){
  const success=Date.parse(health?.lastSuccessAt),age=now-success,limit=sourcePollMinutes(kind,settings)*120000;
  const status=health?.state==='error'?'error':!health?.lastSuccessAt?'missing':!Number.isFinite(age)||age<0||age>limit?'stale':health.state==='ok'?'fresh':'missing';
  return {status,lastSuccessAt:health?.lastSuccessAt??null,lastAttemptAt:health?.lastAttemptAt??null,ageMinutes:Number.isFinite(age)?age/60000:null,checkedAt:new Date(now).toISOString()};
}
export function validateSettings(input,base){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['briefTimes','alerts'].includes(k)))throw Error('Unsupported setting');
  const next=structuredClone(base),clock=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x);
  if(input.briefTimes!==undefined){if(!Array.isArray(input.briefTimes)||input.briefTimes.length!==2||!input.briefTimes.every(clock)||new Set(input.briefTimes).size!==2||input.briefTimes.some(t=>t<'06:00'||t>'16:00'))throw Error('Choose two different briefing times between 06:00 and 16:00 ET');next.briefTimes=[...input.briefTimes].sort();}
  if(input.alerts!==undefined){const a=input.alerts;if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).some(k=>!['enabled','minimumSeverity','categories','reminderMinutes','quietStart','quietEnd','levelCrossings'].includes(k)))throw Error('Unsupported alert setting');
    if(a.enabled!==undefined&&typeof a.enabled!=='boolean'||a.levelCrossings!==undefined&&typeof a.levelCrossings!=='boolean')throw Error('Invalid alert switch');
    if(a.minimumSeverity!==undefined&&!Object.hasOwn(severity,a.minimumSeverity))throw Error('Invalid severity');
    if(a.categories!==undefined&&(!Array.isArray(a.categories)||a.categories.some(c=>!['rates','economy','trade','technology','geopolitics','general'].includes(c))))throw Error('Invalid category');
    if(a.reminderMinutes!==undefined&&(!Array.isArray(a.reminderMinutes)||a.reminderMinutes.some(m=>![5,15,30].includes(m))))throw Error('Invalid reminder time');
    for(const k of ['quietStart','quietEnd'])if(a[k]!==undefined&&!clock(a[k]))throw Error('Invalid quiet-period time');
    Object.assign(next.alerts,a);
  }return next;
}
export function applySource(state,source,result,now){
  const at=new Date(now).toISOString(),oldHealth=state.sources[source.id];
  state.sources[source.id]={id:source.id,name:source.name,url:source.url,kind:source.kind,lastAttemptAt:at,lastSuccessAt:at,state:'ok',itemCount:result.items.length,bodyHash:result.bodyHash};
  if(oldHealth?.state==='error')state.changes.push({id:hash([source.id,at,'recovery']),at,kind:'source-recovery',text:`${source.name} recovered.`,url:source.url});
  if(source.kind==='daily-context'){
    state.context??={};state.context[source.id]=structuredClone(result.items);
    state.sources[source.id].requestUrls=result.requestUrls??[];
  }else if(source.kind==='calendar'){
    const old=state.calendar.filter(x=>x.sourceId===source.id),next=new Map(result.items.map(x=>[x.id,x]));
    for(const item of old){const newer=next.get(item.id);if(newer&&newer.scheduledAt!==item.scheduledAt)state.changes.push({id:hash([item.id,newer.scheduledAt]),at,kind:'calendar-change',text:`Schedule changed: ${item.title}`,url:source.url});
      else if(!newer&&Date.parse(item.scheduledAt)>now)state.changes.push({id:hash([item.id,at,'removed']),at,kind:'calendar-change',text:`No longer listed by publisher: ${item.title}. Cancellation is not confirmed.`,url:source.url});}
    state.calendar=[...state.calendar.filter(x=>x.sourceId!==source.id),...result.items].sort((a,b)=>Date.parse(a.scheduledAt)-Date.parse(b.scheduledAt));
  }else{const merged=mergeNews(state.news,result.items,at);state.news=merged.items;state.changes.push(...merged.changes);}
}
export function sourceFailed(state,source,error,now){
  const at=new Date(now).toISOString(),previous=state.sources[source.id];
  if(previous?.state!=='error')state.changes.push({id:hash([source.id,at,'error']),at,kind:'source-error',text:`${source.name} unavailable; retained items may be stale.`,url:source.url});
  state.sources[source.id]={...previous,id:source.id,name:source.name,url:source.url,kind:source.kind,state:'error',lastAttemptAt:at,error:String(error).slice(0,180)};
}
export function generateAlerts(state,settings,levels,now){
  const known=new Set(state.alerts.map(a=>a.id)),at=new Date(now).toISOString(),quiet=inQuietPeriod(now,settings.alerts.quietStart,settings.alerts.quietEnd),a=settings.alerts;
  const add=item=>{if(known.has(item.id))return;known.add(item.id);state.alerts.push({...item,at,muted:quiet||!a.enabled,muteReason:!a.enabled?'Alerts disabled':quiet?'Quiet period':null});};
  for(const n of state.news){const stamp=newsTimestamp(n),age=now-Date.parse(stamp.time),isNew=Date.parse(n.firstSeenAt)>Date.parse(state.createdAt)+1000;
    if(isNew&&age>=0&&age<30*60000&&a.categories.includes(n.category)&&severity[n.severity]>=severity[a.minimumSeverity])add({id:`news-${n.id}-${n.version}`,kind:'news',title:(stamp.timeBasis==='Publisher updated'?'Publisher update: ':'')+n.title,url:n.url,severity:n.severity,...stamp});}
  for(const e of state.calendar){const source=state.sources[e.sourceId],lead=(Date.parse(e.scheduledAt)-now)/60000;if(sourceCondition(source,'calendar',settings,now).status!=='fresh')continue;
    if(!a.categories.includes(e.category)||severity[e.severity]<severity[a.minimumSeverity])continue;
    const threshold=[...a.reminderMinutes].sort((x,y)=>x-y).find(m=>lead>0&&lead<=m);
    if(threshold!==undefined)add({id:`event-${e.id}-${e.scheduledAt}-${threshold}`,kind:'calendar',title:`${e.title} in ${Math.ceil(lead)} minutes`,url:e.url,severity:e.severity,scheduledAt:e.scheduledAt});
  }
  for(const [root,l]of Object.entries(levels)){const prev=state.levelCursors[root];
    if(a.levelCrossings&&severity[a.minimumSeverity]<=severity.medium&&l.fresh&&l.prior?.complete&&prev?.day===l.day&&prev.bar!==l.lastBarTime&&Number.isFinite(prev.close)){
      for(const [name,price]of [['prior cash high',l.prior.high],['prior cash low',l.prior.low]]){if((prev.close<=price&&l.lastClose>price)||(prev.close>=price&&l.lastClose<price))add({id:`level-${root}-${l.lastBarTime}-${name}`,kind:'level',title:`${root} crossed ${name} ${price.toFixed(2)} on delayed closed-bar data`,url:l.sourceUrl,severity:'medium'});}
    }
    if(l.fresh)state.levelCursors[root]={day:l.day,bar:l.lastBarTime,close:l.lastClose};
  }
  // Bounded retention; dedup window is longer than all supported alert lifetimes.
  state.alerts=state.alerts.filter(x=>now-Date.parse(x.at)<7*86400000).slice(-500);
  state.changes=[...new Map(state.changes.map(c=>[c.id,c])).values()].slice(-300);
}
export function buildBrief(state,levels,settings,now,slot=null){
  const day=slot?.day??tradeDate(now),events=state.calendar.filter(e=>zonedParts(e.scheduledAt).day===day),news=state.news.filter(n=>{const t=Date.parse(newsTimestamp(n).time);return n.severity!=='low'&&t<=now&&now-t<24*3600000;}).slice(0,10);
  const sourceCoverage=SOURCES.map(s=>({id:s.id,name:s.name,url:s.url,...sourceCondition(state.sources[s.id],s.kind,settings,now)}));
  const condition=id=>sourceCoverage.find(s=>s.id===id)??{status:'missing',checkedAt:new Date(now).toISOString()};
  const facts=[...events.map(e=>({kind:'scheduled-event',text:e.title,time:e.scheduledAt,url:e.url,source:e.source,sourceId:e.sourceId,sourceCondition:condition(e.sourceId)})),...news.map(n=>({kind:n.kind,text:n.title,...newsTimestamp(n),url:n.url,source:n.source,sourceId:n.sourceId,sourceCondition:condition(n.sourceId)}))];
  const dailyContext=treasuryContext(state.context?.treasury,condition('treasury'),now);
  const previous=state.briefs.at(-1),signature=hash([day,facts.map(f=>[f.text,f.time]),Object.entries(levels).map(([r,l])=>[r,l.lastClose,l.overnight.high,l.overnight.low]),dailyContext.observationDate,dailyContext.yields,dailyContext.changesBps]);
  const changes=previous?[`Since ${previous.generatedAt}: ${facts.filter(f=>!previous.facts.some(old=>old.text===f.text&&old.time===f.time)).length} new or rescheduled facts.`,...Object.entries(levels).filter(([r,l])=>Number.isFinite(l.lastClose)&&Number.isFinite(previous.levels[r]?.lastClose)).map(([r,l])=>`${r} closed-bar price change: ${(l.lastClose-previous.levels[r].lastClose).toFixed(2)} points.`)]:['First briefing: no earlier archive to compare.'];
  const observations=Object.entries(levels).filter(([,l])=>Number.isFinite(l.lastClose)&&Number.isFinite(l.overnight.open)).map(([root,l])=>({kind:'calculation',text:`${root} is ${(l.lastClose-l.overnight.open).toFixed(2)} points from the observed 18:00 ET open. Observed overnight range: ${l.overnight.low.toFixed(2)}–${l.overnight.high.toFixed(2)}. ${l.overnight.complete?'Coverage complete through the delayed timestamp.':'Coverage is incomplete.'}${l.fresh?'':' Price feed is stale or unavailable; this is a historical observation.'}`,source:l.source,url:l.sourceUrl,time:l.lastBarTime,sourceCondition:{status:l.fresh?'delayed-current':'stale',lastSuccessAt:l.receivedAt??null,checkedAt:new Date(now).toISOString()}}));
  return {id:slot?.key??`preview-${day}`,day,generatedAt:new Date(now).toISOString(),scheduledAt:slot?.scheduledAt??null,lateByMinutes:slot?Math.max(0,(now-Date.parse(slot.scheduledAt))/60000):0,method:'Deterministic source-linked desk brief; no AI-generated news',signature,facts,observations,sourceCoverage,dailyContext,levels,changes,limitations:['Treasury yields are daily observations, not live quotes; fetch freshness is separate from observation age.','Prices are delayed continuous futures; no live or executable quote is supplied.','Publisher statements are attributed claims. Relevance and scenarios are interpretations.','Calendar coverage is BLS and BEA only; missing coverage does not mean no events.',...sourceCoverage.filter(s=>s.status!=='fresh').map(s=>`${s.name}: ${s.status}; confirm retained items with the publisher.`),...settings.integrationGaps.map(x=>`${x.name}: ${x.status}.`)]};
}

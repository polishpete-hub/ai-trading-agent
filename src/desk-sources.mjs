import {createHash} from 'node:crypto';
import {XMLParser,XMLValidator} from 'fast-xml-parser';
import * as cheerio from 'cheerio';
import {zonedInstant} from './desk-time.mjs';
import {TREASURY_DOCS,treasuryRequests,parseTreasury} from './desk-treasury.mjs';

export const SOURCES=[
  {id:'fed',name:'Federal Reserve releases',type:'rss',kind:'official-release',url:'https://www.federalreserve.gov/feeds/press_all.xml'},
  {id:'speeches',name:'Federal Reserve published speeches',type:'rss',kind:'official-statement',url:'https://www.federalreserve.gov/feeds/speeches_and_testimony.xml'},
  {id:'whitehouse',name:'White House statements',type:'html',kind:'official-statement',url:'https://www.whitehouse.gov/news/'},
  {id:'bls',name:'Bureau of Labor Statistics calendar',type:'ics',kind:'calendar',url:'https://www.bls.gov/schedule/news_release/bls.ics'},
  {id:'bea',name:'Bureau of Economic Analysis calendar',type:'html',kind:'calendar',url:'https://www.bea.gov/news/schedule'},
  {id:'apple',name:'Apple Newsroom',type:'atom',kind:'company-statement',company:'Apple',url:'https://www.apple.com/newsroom/rss-feed.rss'},
  {id:'treasury',name:'U.S. Treasury daily par yields',type:'treasury-xml',kind:'daily-context',url:TREASURY_DOCS}
];
export const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
export function safeLink(value,base){try{const u=new URL(value,base);if(u.protocol!=='https:'||u.username||u.password)return null;u.hash='';for(const k of [...u.searchParams.keys()])if(k.startsWith('utm_'))u.searchParams.delete(k);return u.href;}catch{return null;}}
export function plain(value){const $=cheerio.load(String(value??''));$('script,style,iframe,object').remove();return $.text().replace(/\s+/g,' ').trim().slice(0,2000);}
const iso=value=>{const t=Date.parse(value);return Number.isFinite(t)?new Date(t).toISOString():null;};
// Feed activity is distinct from collection time and does not imply first publication.
export function newsTimestamp(item){
  const published=iso(item.publishedAt),updated=iso(item.sourceUpdatedAt);
  if(updated&&(!published||Date.parse(updated)>Date.parse(published)))return {time:item.sourceUpdatedAt,timeBasis:'Publisher updated'};
  return {time:published?item.publishedAt:null,timeBasis:published?'Published':'Time unavailable'};
}
export function relevance(text){
  const rules=[['rates',/fomc|interest rate|monetary|powell|inflation|consumer price|producer price/i,'high','Interest-rate and inflation expectations can affect Nasdaq valuations.'],['economy',/employment|payroll|job|gdp|gross domestic|personal income|productivity|retail|economic/i,'medium','Growth and labor releases can change expectations for demand and policy.'],['trade',/tariff|trade|export|import|sanction/i,'medium','Trade policy and international demand can affect technology supply chains.'],['technology',/semiconductor|chip|artificial intelligence|technology|cyber/i,'medium','Technology policy may affect Nasdaq constituents.'],['geopolitics',/war|military|iran|china|russia|ukraine/i,'medium','Geopolitical developments can change market risk appetite.']];
  const r=rules.find(([,re])=>re.test(text));return r?{category:r[0],severity:r[2],relevance:r[3]}:{category:'general',severity:'low',relevance:'No specific Nasdaq transmission channel assigned by this keyword classifier.'};
}
function newsItem(source,title,url,publishedAt,summary,ingestedAt,sourceUpdatedAt){
  title=plain(title);url=safeLink(url,source.url);if(!title||!url||new URL(url).hostname!==new URL(source.url).hostname)return null;
  const text=plain(summary)||title;
  let impact=relevance(title+' '+text);
  if(source.company&&/\b(financial results|quarterly results|revenue|earnings)\b/i.test(title+' '+text))impact={category:'technology',severity:'medium',relevance:'Company financial statements may change expectations for technology-sector earnings. No index impact is quantified.'};
  else if(source.company&&impact.category==='technology')impact={...impact,relevance:'Company technology developments may affect sector expectations. No index impact is quantified.'};
  return {id:`${source.id}-${hash(url)}`,sourceId:source.id,source:source.name,kind:source.kind,title,url,publishedAt:iso(publishedAt),...(sourceUpdatedAt!==undefined?{sourceUpdatedAt:iso(sourceUpdatedAt)}:{}),ingestedAt,summary:text,summaryMethod:text===title?'Publisher headline only':'Publisher feed description',...impact,relevanceMethod:'Rule-based interpretation, not an official impact rating',contentHash:hash([title,text]),version:1};
}
export function parseRSS(body,source,now){
  if(/<!DOCTYPE|<!ENTITY/i.test(body)||XMLValidator.validate(body)!==true)throw Error('Unsupported or invalid XML');
  const doc=new XMLParser({ignoreAttributes:false,processEntities:false,cdataPropName:'__cdata'}).parse(body);
  const val=x=>typeof x==='object'?(x?.__cdata??x?.['#text']??''):x;
  const raw=doc?.rss?.channel?.item;if(!raw)throw Error('RSS contains no items');
  return (Array.isArray(raw)?raw:[raw]).map(x=>newsItem(source,val(x.title),val(x.link),val(x.pubDate),val(x.description),now)).filter(Boolean);
}
export function parseAtom(body,source,now){
  if(/<!DOCTYPE|<!ENTITY/i.test(body)||XMLValidator.validate(body)!==true)throw Error('Unsupported or invalid XML');
  const doc=new XMLParser({ignoreAttributes:false,processEntities:false,cdataPropName:'__cdata'}).parse(body);
  const feed=doc?.feed,raw=feed?.entry;
  if(feed?.['@_xmlns']!=='http://www.w3.org/2005/Atom'||!raw)throw Error('Unsupported Atom feed or no entries');
  const val=x=>typeof x==='object'?(x?.__cdata??x?.['#text']??''):x;
  const items=(Array.isArray(raw)?raw:[raw]).map(x=>{
    const links=Array.isArray(x.link)?x.link:[x.link];
    const link=links.find(l=>l?.['@_href']&&(!l['@_rel']||l['@_rel']==='alternate')&&(!l['@_type']||['text/html','application/xhtml+xml'].includes(l['@_type'])));
    if(!link)return null;
    return newsItem(source,val(x.title),link['@_href'],val(x.published),val(x.summary)||val(x.content),now,val(x.updated)??null);
  }).filter(Boolean);
  if(!items.length)throw Error('Atom feed contains no supported articles');return items;
}
export function parseWhiteHouse(body,source,now){
  const $=cheerio.load(body),items=[];
  $('.wp-block-whitehouse-post-template__content').each((_,el)=>{const a=$(el).find('h2.wp-block-post-title a').first(),date=$(el).find('time[datetime]').attr('datetime');const n=newsItem(source,a.text(),a.attr('href'),date,'',now);if(n)items.push(n);});
  if(!items.length)throw Error('News page structure changed or has no articles');return [...new Map(items.map(x=>[x.id,x])).values()];
}
function calendarItem(source,id,title,start,now,extra={}){return {id:`${source.id}-${hash(id)}`,sourceId:source.id,source:source.name,title:plain(title),scheduledAt:start,timeZone:'America/New_York',url:source.url,ingestedAt:now,...relevance(title),...extra};}
export function parseICS(body,source,now){
  const unfolded=body.replace(/\r?\n[ \t]/g,''),blocks=[...unfolded.matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)];
  if(!blocks.length)throw Error('Calendar contains no events');const out=[];
  for(const [,block]of blocks){const fields={};for(const line of block.split(/\r?\n/)){const split=line.indexOf(':');if(split>0){const [name,...params]=line.slice(0,split).split(';');fields[name]={value:line.slice(split+1).replace(/\\n/gi,' ').replace(/\\([,;\\])/g,'$1'),params};}}
    if(fields.STATUS?.value==='CANCELLED')continue;
    const d=fields.DTSTART;if(!d||!fields.UID||!fields.SUMMARY)continue;
    const match=d.value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);if(!match)continue;
    const [,y,m,day,h,min,sec,z]=match,tz=d.params.find(p=>p.startsWith('TZID='))?.slice(5);
    if(!z&&!['US-Eastern','America/New_York'].includes(tz))throw Error('Calendar event has an unsupported timezone');
    const start=z?`${y}-${m}-${day}T${h}:${min}:${sec}Z`:zonedInstant(`${y}-${m}-${day}`,`${h}:${min}:${sec}`);
    out.push(calendarItem(source,fields.UID.value,fields.SUMMARY.value,start,now,{sequence:Number(fields.SEQUENCE?.value??0),timeBasis:'Publisher calendar timezone'}));
  }
  if(!out.length)throw Error('No supported calendar events');return out;
}
export function parseBEA(body,source,now){
  const $=cheerio.load(body),year=$('#release-schedule-table thead').text().match(/20\d{2}/)?.[0],out=[];
  if(!year)throw Error('BEA calendar year missing');
  $('#release-schedule-table tr.scheduled-releases-type-press').each((_,el)=>{
    const date=$(el).find('.release-date').text().trim(),clock=$(el).find('.scheduled-date small').text().trim(),title=$(el).find('.release-title').text().trim();
    const d=new Date(`${date}, ${year} 12:00:00 GMT`),m=clock.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);if(!title||!Number.isFinite(d.getTime())||!m)return;
    const h=(Number(m[1])%12)+(m[3].toUpperCase()==='PM'?12:0),day=d.toISOString().slice(0,10);
    const trade=/International Trade in Goods and Services/i.test(title);
    out.push(calendarItem(source,title,title,zonedInstant(day,`${String(h).padStart(2,'0')}:${m[2]}`),now,{timeBasis:trade?'Eastern time; joint trade release confirmed by Census schedule':'Eastern time assumed for BEA schedule; confirm with publisher',timeSourceUrl:trade?'https://www.census.gov/foreign-trade/schedule.html':source.url}));
  });
  if(!out.length)throw Error('BEA calendar structure changed');return out;
}
export function parseSource(body,source,now=new Date().toISOString()){
  const items=source.type==='treasury-xml'?parseTreasury(body,source,now):source.type==='rss'?parseRSS(body,source,now):source.type==='atom'?parseAtom(body,source,now):source.id==='bls'?parseICS(body,source,now):source.id==='bea'?parseBEA(body,source,now):parseWhiteHouse(body,source,now);
  return {items,bodyHash:hash(body)};
}
async function fetchText(url){
  const response=await fetch(url,{signal:AbortSignal.timeout(15000),redirect:'error',headers:{'User-Agent':'PersonalMorningDesk/1.0 (local research reader)','Accept':'application/rss+xml, application/atom+xml, text/calendar, text/html, application/xml;q=0.9'}});
  if(!response.ok)throw Error(`Source returned HTTP ${response.status}`);
  let body='',bytes=0;const decoder=new TextDecoder();for await(const chunk of response.body){bytes+=chunk.byteLength;if(bytes>2000000)throw Error('Source exceeds size limit');body+=decoder.decode(chunk,{stream:true});}body+=decoder.decode();
  return {body,bytes};
}
export async function fetchSource(source,now=new Date().toISOString()){
  const known=SOURCES.find(s=>s.id===source.id&&s.url===source.url);
  if(!known)throw Error('Source is not allowlisted');
  if(known.type==='treasury-xml'){
    const requests=treasuryRequests(now),parts=await Promise.all(requests.map(async request=>{
      const result=await fetchText(request.url);return {...result,items:parseTreasury(result.body,known,now,request.month)};
    }));
    const items=parts.flatMap(p=>p.items).sort((a,b)=>a.observationDate.localeCompare(b.observationDate));
    if(!items.length)throw Error('Treasury feed has no eligible observations');
    return {items,bodyHash:hash(parts.map(p=>p.body)),bytes:parts.reduce((sum,p)=>sum+p.bytes,0),requestUrls:requests.map(r=>r.url)};
  }
  const {body,bytes}=await fetchText(known.url);return {...parseSource(body,known,now),bytes};
}
export function mergeNews(previous,incoming,now){
  const map=new Map(previous.map(x=>[x.id,x])),changes=[];
  for(const item of incoming){
    const old=map.get(item.id),publishedAt=iso(item.publishedAt),oldPublishedAt=iso(old?.publishedAt);
    const updatedAt=iso(item.sourceUpdatedAt),oldUpdatedAt=iso(old?.sourceUpdatedAt);
    const contentChanged=old?.contentHash!==item.contentHash,timeChanged=!!old&&publishedAt!==oldPublishedAt,updateChanged=!!old&&updatedAt!==oldUpdatedAt;
    if(old&&!contentChanged&&!timeChanged&&!updateChanged){map.set(item.id,{...old,lastSeenAt:now});continue;}
    const next={...item,publishedAt:publishedAt===null?null:item.publishedAt,firstSeenAt:old?.firstSeenAt??now,lastSeenAt:now,version:(old?.version??0)+1};
    if(Object.hasOwn(item,'sourceUpdatedAt'))next.sourceUpdatedAt=updatedAt===null?null:item.sourceUpdatedAt;
    if(old){
      next.changedFields=[];next.changedAt=now;
      if(old.title!==item.title){next.changedFields.push('title');next.previousTitle=old.title;}
      if((old.summary??null)!==(item.summary??null)){next.changedFields.push('summary');next.previousSummary=old.summary??null;}
      if(timeChanged){next.changedFields.push('publishedAt');next.previousPublishedAt=oldPublishedAt===null?null:old.publishedAt;}
      if(updateChanged){next.changedFields.push('sourceUpdatedAt');next.previousSourceUpdatedAt=oldUpdatedAt===null?null:old.sourceUpdatedAt;}
      if(!next.changedFields.length)next.changedFields.push('content');
      const label=[contentChanged?'content':null,timeChanged?'publication time':null,updateChanged?'update time':null].filter(Boolean).join(' and ');
      changes.push({id:hash([item.id,next.version,item.contentHash,publishedAt,updatedAt]),at:now,kind:'source-update',text:`Publisher ${label} changed: ${item.title}`,url:item.url});
    }
    map.set(item.id,next);
  }
  return {items:[...map.values()].sort((a,b)=>Date.parse(newsTimestamp(b).time??b.firstSeenAt)-Date.parse(newsTimestamp(a).time??a.firstSeenAt)).slice(0,250),changes};
}

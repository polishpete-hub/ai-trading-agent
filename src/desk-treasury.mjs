import {XMLParser,XMLValidator} from 'fast-xml-parser';
import {zonedParts} from './desk-time.mjs';

const base='https://home.treasury.gov/resource-center/data-chart-center/interest-rates';
export const TREASURY_DOCS='https://home.treasury.gov/treasury-daily-interest-rate-xml-feed';
export const treasuryTable=month=>`${base}/TextView?type=daily_treasury_yield_curve&field_tdr_date_value_month=${month}`;
export function treasuryRequests(now){
  const day=zonedParts(now).day,current=day.slice(0,7).replace('-','');
  const previous=new Date(day.slice(0,7)+'-01T12:00:00Z');previous.setUTCMonth(previous.getUTCMonth()-1);
  return [current,previous.toISOString().slice(0,7).replace('-','')].map(month=>({month,url:`${base}/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=${month}`}));
}
const value=x=>x&&typeof x==='object'?x['#text']:x;
function rate(x){
  if(x?.['@_m:null']==='true')return null;
  const raw=value(x);if(typeof raw!=='string'||!/^\d+(?:\.\d+)?$/.test(raw.trim()))return null;
  const n=Number(raw);return Number.isFinite(n)?n:null;
}
export function parseTreasury(body,source,now,expectedMonth=null){
  if(/<!DOCTYPE|<!ENTITY/i.test(body)||XMLValidator.validate(body)!==true)throw Error('Unsupported or invalid Treasury XML');
  const feed=new XMLParser({ignoreAttributes:false,processEntities:false,parseTagValue:false}).parse(body)?.feed;
  if(feed?.['@_xmlns']!=='http://www.w3.org/2005/Atom'||feed?.['@_xmlns:d']!=='http://schemas.microsoft.com/ado/2007/08/dataservices'||feed?.['@_xmlns:m']!=='http://schemas.microsoft.com/ado/2007/08/dataservices/metadata'||value(feed.title)!=='DailyTreasuryYieldCurveRateData')throw Error('Unsupported Treasury schema');
  const today=zonedParts(now).day,rows=new Map();
  for(const entry of feed.entry===undefined?[]:Array.isArray(feed.entry)?feed.entry:[feed.entry]){
    const p=entry?.content?.['m:properties'],raw=value(p?.['d:NEW_DATE']);
    if(typeof raw!=='string'||!/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(raw))throw Error('Invalid Treasury observation date');
    const day=raw.slice(0,10),t=Date.parse(day+'T00:00:00Z');
    if(!Number.isFinite(t)||new Date(t).toISOString().slice(0,10)!==day)throw Error('Invalid Treasury observation date');
    const month=day.slice(0,7).replace('-','');
    if(expectedMonth&&month!==expectedMonth)throw Error('Treasury response is outside the requested month');
    if(day>today)continue;
    const yields={twoYear:rate(p['d:BC_2YEAR']),tenYear:rate(p['d:BC_10YEAR']),thirtyYear:rate(p['d:BC_30YEAR'])};
    if(rows.has(day)&&JSON.stringify(rows.get(day).yields)!==JSON.stringify(yields))throw Error('Conflicting Treasury observations');
    // NEW_DATE identifies a daily observation, not an intraday publication time.
    rows.set(day,{id:`treasury-${day}`,sourceId:source.id,source:source.name,observationDate:day,yields,unit:'percent',collectedAt:now,url:treasuryTable(month)});
  }
  return [...rows.values()].sort((a,b)=>a.observationDate.localeCompare(b.observationDate));
}
const bps=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)?Math.round((a-b)*10000)/100:null;
export function treasuryContext(rows,condition,now){
  const today=zonedParts(now).day,valid=(rows??[]).filter(x=>x.observationDate<=today).slice().sort((a,b)=>a.observationDate.localeCompare(b.observationDate));
  const latest=valid.at(-1),prior=valid.at(-2),keys=['twoYear','tenYear','thirtyYear'];
  return {source:'U.S. Treasury daily par yields',sourceId:'treasury',frequency:'daily',unit:'percent',live:false,
    observationDate:latest?.observationDate??null,previousObservationDate:prior?.observationDate??null,
    observationAgeDays:latest?Math.round((Date.parse(today)-Date.parse(latest.observationDate))/86400000):null,
    yields:Object.fromEntries(keys.map(k=>[k,Number.isFinite(latest?.yields[k])?latest.yields[k]:null])),
    changesBps:Object.fromEntries(keys.map(k=>[k,bps(latest?.yields[k],prior?.yields[k])])),
    tenTwoSpreadBps:bps(latest?.yields.tenYear,latest?.yields.twoYear),sourceCondition:{...condition},
    url:latest?.url??TREASURY_DOCS,collectedAt:latest?.collectedAt??null,
    method:'Daily Treasury par curve estimates, not live quotes or transactions. Changes compare the prior available observation; missing maturities stay unavailable.'};
}

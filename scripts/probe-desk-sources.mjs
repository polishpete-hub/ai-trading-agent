import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/runtime.mjs';
const sources={fed:'https://www.federalreserve.gov/feeds/press_all.xml',speeches:'https://www.federalreserve.gov/feeds/speeches_and_testimony.xml',bls:'https://www.bls.gov/schedule/news_release/bls.ics',bea:'https://www.bea.gov/news/schedule',whitehouse:'https://www.whitehouse.gov/news/'};
const dir=path.join(ROOT,'runs/morning-desk/source-probes');fs.mkdirSync(dir,{recursive:true});
await Promise.all(Object.entries(sources).map(async([id,url])=>{try{const r=await fetch(url,{headers:{'User-Agent':'NasdaqStrategyLab/1.0 (personal research reader)','Accept':'application/rss+xml, text/calendar, text/html, application/xml'},signal:AbortSignal.timeout(15000)});const body=await r.text();fs.writeFileSync(path.join(dir,id+'.txt'),body);console.log(JSON.stringify({id,status:r.status,url:r.url,type:r.headers.get('content-type'),length:body.length,begin:body.slice(0,140)}));}catch(e){console.log(JSON.stringify({id,error:e.message,cause:e.cause?.message}));}}));

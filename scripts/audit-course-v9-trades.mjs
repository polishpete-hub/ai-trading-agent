import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const ROOT=fileURLToPath(new URL('../',import.meta.url));
const atomic=(file,text)=>{fs.writeFileSync(file+'.tmp',text);fs.renameSync(file+'.tmp',file);};
const dir=path.join(ROOT,'runs/tradingview-backtests');
const names=['course-v9-macd-trades-dom.txt',...Array.from({length:4},(_,i)=>`course-v9-macd-trades-dom-${i+2}.txt`)];
const byId=new Map();
const num=x=>Number(x.replaceAll(',','').replaceAll('−','-'));
const dt=s=>{const m=s.match(/^(Oct|Nov) (\d+), 2026, (\d\d:\d\d)$/);if(!m)throw Error(s);return `2026-${m[1]==='Oct'?'10':'11'}-${m[2].padStart(2,'0')} ${m[3]}`;};
const inputs=[];
for(const name of names){
  const file=path.join(dir,name),text=fs.readFileSync(file,'utf8');
  inputs.push({path:file,sha256:crypto.createHash('sha256').update(text).digest('hex')});
  for(const line of text.split('\n').filter(x=>/row "\d+(Short|Long)/.test(x))){
    const m=line.match(/row "(\d+)(Short|Long) Exit Entry ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ((?:Oct|Nov) \d+, 2026, \d\d:\d\d) ([\d,.]+) USD ([\d,.]+) USD (\d+) [\d,.]+ [KM]?USD ([+−\-\d,.]+) USD/);
    if(!m)throw Error(`Unparsed native row: ${line}`);
    const row={trade:Number(m[1]),side:m[2].toLowerCase(),exit:dt(m[3]),entry:dt(m[4]),exitPrice:num(m[5]),entryPrice:num(m[6]),qty:Number(m[7]),net:num(m[8])};
    const implied=(row.exitPrice-row.entryPrice)*(row.side==='long'?1:-1)*2*row.qty-2*row.qty;
    if(implied!==row.net)throw Error(`Price/quantity/base fee mismatch trade${row.trade}`);
    if(byId.has(row.trade)&&JSON.stringify(byId.get(row.trade))!==JSON.stringify(row))throw Error('Conflicting duplicate row');
    byId.set(row.trade,row);
  }
}
const trades=[...byId.values()].sort((a,b)=>a.trade-b.trade);
if(trades.length!==27||trades.some((r,i)=>r.trade!==i+1)||trades.reduce((s,r)=>s+r.net,0)!==2688)throw Error('Native full table does not reconcile');
const daily=[];
for(let d=new Date('2026-10-03T00:00:00Z');d<new Date('2026-11-04T00:00:00Z');d.setUTCDate(d.getUTCDate()+1)){
  if([0,6].includes(d.getUTCDay()))continue;
  const date=d.toISOString().slice(0,10),rows=trades.filter(r=>r.exit.slice(0,10)===date);
  daily.push({date,trades:rows.length,pnl:rows.reduce((s,r)=>s+r.net,0)});
}
if(daily.length!==22)throw Error('Wrong weekday count');
const development=trades.filter(r=>r.entry<'2026-10-19'),later=trades.filter(r=>r.entry>='2026-10-19');
if(development.reduce((s,r)=>s+r.net,0)!==1993||later.reduce((s,r)=>s+r.net,0)!==695)throw Error('Split mismatch');
const report={createdAt:new Date().toISOString(),source:'Native rendered trade tables, not CSV export',inputs,
  trades:27,net:2688,perAll22Weekdays:2688/22,observedNativeDrawdown:722,
  baseFeesAndDisplayedPricesReconciled:true,development:{net:1993,trades:15},later:{net:695,trades:12},
  actualContractRange:[Math.min(...trades.map(r=>r.qty)),Math.max(...trades.map(r=>r.qty))],
  bySide:Object.fromEntries(['long','short'].map(s=>[s,{trades:trades.filter(r=>r.side===s).length,net:trades.filter(r=>r.side===s).reduce((n,r)=>n+r.net,0)}])),
  daysAtLeast200:daily.filter(r=>r.pnl>=200).length,tradedDays:daily.filter(r=>r.trades).length,
  positiveDays:daily.filter(r=>r.pnl>0).length,negativeDays:daily.filter(r=>r.pnl<0).length,zeroDays:daily.filter(r=>r.pnl===0).length,
  bestDay:Math.max(...daily.map(r=>r.pnl)),worstDay:Math.min(...daily.map(r=>r.pnl)),
  worstTrade:Math.min(...trades.map(r=>r.net)),tradesLosingMoreThanPlanned200:trades.filter(r=>r.net < -200).length,
  nativeMarginCalls:0,nativeLiquidatedVolume:0,
  daily,tradeRows:trades,
  status:'Lower-drawdown alternative, not the return leader. Original full-return gate failed; three separately declared post-screen supplementary cost/detail checks completed. See course-v9-outcome.json.',
  limitations:'Two native CSV download attempts timed out. Direct table audit recovers all27 unique trades with overlapping rows and reconciles displayed prices, quantity and base fees. It does not recover CSV-only excursion fields or reconstruct intratrade drawdown. Full/later/dev results are dependent and exploratory. Supplementary stress and high-detail results are saved separately in course-v9-outcome.json.'};
atomic(path.join(dir,'course-v9-trade-audit.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,inputs:undefined,daily:undefined,tradeRows:undefined},null,2));

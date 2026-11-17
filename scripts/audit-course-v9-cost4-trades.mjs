import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const ROOT=fileURLToPath(new URL('../',import.meta.url));
const atomic=(file,text)=>{fs.writeFileSync(file+'.tmp',text);fs.renameSync(file+'.tmp',file);};
const dir=path.join(ROOT,'runs/tradingview-backtests');
const names=Array.from({length:4},(_,i)=>`course-v9-macd-cost4-trades-dom-${i+1}.txt`);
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
    const implied=(row.exitPrice-row.entryPrice)*(row.side==='long'?1:-1)*2*row.qty-4*row.qty;
    if(implied!==row.net)throw Error(`Price/quantity/base fee mismatch trade${row.trade}`);
    if(byId.has(row.trade)&&JSON.stringify(byId.get(row.trade))!==JSON.stringify(row))throw Error('Conflicting duplicate row');
    byId.set(row.trade,row);
  }
}
const trades=[...byId.values()].sort((a,b)=>a.trade-b.trade);
if(trades.length!==27||trades.some((r,i)=>r.trade!==i+1)||trades.reduce((s,r)=>s+r.net,0)!==2319.5)throw Error('Native full table does not reconcile');
const daily=[];
for(let d=new Date('2026-10-03T00:00:00Z');d<new Date('2026-11-04T00:00:00Z');d.setUTCDate(d.getUTCDate()+1)){
  if([0,6].includes(d.getUTCDay()))continue;
  const date=d.toISOString().slice(0,10),rows=trades.filter(r=>r.exit.slice(0,10)===date);
  daily.push({date,trades:rows.length,pnl:rows.reduce((s,r)=>s+r.net,0)});
}
if(daily.length!==22)throw Error('Wrong weekday count');
const development=trades.filter(r=>r.entry<'2026-10-19'),later=trades.filter(r=>r.entry>='2026-10-19');
const devNet=development.reduce((s,r)=>s+r.net,0),laterNet=later.reduce((s,r)=>s+r.net,0);
const report={createdAt:new Date().toISOString(),source:'Native rendered trade tables, not CSV export',inputs,
  trades:27,net:2319.5,perAll22Weekdays:2319.5/22,observedNativeDrawdown:807,
  stressFeesAndDisplayedPricesReconciled:true,development:{net:devNet,trades:development.length},later:{net:laterNet,trades:later.length},
  actualContractRange:[Math.min(...trades.map(r=>r.qty)),Math.max(...trades.map(r=>r.qty))],
  bySide:Object.fromEntries(['long','short'].map(s=>[s,{trades:trades.filter(r=>r.side===s).length,net:trades.filter(r=>r.side===s).reduce((n,r)=>n+r.net,0)}])),
  daysAtLeast200:daily.filter(r=>r.pnl>=200).length,tradedDays:daily.filter(r=>r.trades).length,
  positiveDays:daily.filter(r=>r.pnl>0).length,negativeDays:daily.filter(r=>r.pnl<0).length,zeroDays:daily.filter(r=>r.pnl===0).length,
  bestDay:Math.max(...daily.map(r=>r.pnl)),worstDay:Math.min(...daily.map(r=>r.pnl)),
  worstTrade:Math.min(...trades.map(r=>r.net)),tradesLosingMoreThanPlanned200:trades.filter(r=>r.net < -200).length,
  nativeMarginCalls:0,nativeLiquidatedVolume:0,
  daily,tradeRows:trades,
  status:'Supplemental four-tick stress audit; original base return gate not met; v6 remains selected.',
  limitations:'Native rendered tables recover all27 trades and reconcile displayed prices, quantity and doubled fees; not a CSV export or reconstruction of native intratrade drawdown. Post-screen supplemental test on an already inspected month.'};
atomic(path.join(dir,'course-v9-cost4-trade-audit.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,inputs:undefined,daily:undefined,tradeRows:undefined},null,2));

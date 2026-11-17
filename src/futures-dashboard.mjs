import fs from 'node:fs';
import path from 'node:path';
import {ROOT,loadConfig} from './runtime.mjs';
import {loadFuturesConfig,loadFuturesAgents} from './futures-worker.mjs';
import {accountMetrics} from './futures-lab-core.mjs';
import {variantNotes} from './futures-observations.mjs';
import {loadTradingScope} from './trading-scope.mjs';
function read(file){return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;}
function compact(state,config) {
  if(!state)return null;
  const metrics=Object.fromEntries(Object.keys(state.accounts).map(id=>[id,accountMetrics(state,id,config.risk.initialEquity)]));
  const rejected=state.events.filter(e=>e.type==='rejected'),fit={};
  for(const root of config.roots) {
    const values=rejected.filter(e=>e.symbol===root&&Number.isFinite(e.riskPerUnit)).map(e=>e.riskPerUnit).sort((a,b)=>a-b);
    fit[root]={count:values.length,min:values[0]??null,median:values.length?values[Math.floor(values.length/2)]:null,max:values.at(-1)??null};
  }
  const dates=[...new Set(state.equityHistory.map(p=>p.time.slice(0,10)))];
  const stride=Math.max(1,Math.ceil(state.equityHistory.length/900));
  return {mode:state.mode,activatedAt:state.activatedAt,generatedAt:state.generatedAt,sampleStart:state.sampleStart,sampleEnd:state.sampleEnd,dates,
    lastPollAt:state.lastPollAt,lastMarketTime:state.lastMarketTime,paused:state.paused,lastProcessedBars:state.lastProcessedBars,warmedThrough:state.warmedThrough,
    metrics,diagnostics:state.diagnostics,equityHistory:state.equityHistory.filter((_,i)=>i%stride===0||i===state.equityHistory.length-1),
    events:state.events.slice(-400),decisionLog:state.decisionLog.slice(-120),learning:state.learning??[],riskFit:fit,
    totals:{bars:Object.values(metrics).reduce((n,m)=>n+m.bars,0),signals:Object.values(metrics).reduce((n,m)=>n+m.signals,0),
      rejections:Object.values(metrics).reduce((n,m)=>n+m.rejections,0),entries:Object.values(metrics).reduce((n,m)=>n+m.entries,0),
      closed:Object.values(metrics).reduce((n,m)=>n+m.closed,0),pnl:Object.values(metrics).reduce((n,m)=>n+m.pnl,0),positions:Object.values(metrics).reduce((n,m)=>n+m.positions.length,0)}};
}
export function futuresDashboard() {
  const config=loadFuturesConfig(),dir=path.join(ROOT,config.runDirectory),state=read(path.join(dir,'snapshot.json')),research=read(path.join(dir,'research.json')),worker=read(path.join(dir,'worker-status.json'));
  const scope=loadTradingScope(),catalog=loadConfig().agents,active=loadFuturesAgents(config),now=Date.now();
  if(worker){worker.fresh=now-Date.parse(worker.heartbeat)<Math.max(90000,config.pollSeconds*3000);if(!worker.fresh&&worker.phase!=='stopped')worker.phase='offline';}
  const feed=structuredClone(state?.feed??{});
  const reportDir=path.join(dir,'research-reports');
  const researchReports=fs.existsSync(reportDir)?fs.readdirSync(reportDir).filter(f=>/^\d{4}-.*\.json$/.test(f)).sort().reverse().slice(0,10).map(f=>read(path.join(reportDir,f))):[];
  for(const f of Object.values(feed)){f.ageMinutes=(now-Date.parse(f.marketTime))/60000;f.collectorAgeSeconds=(now-Date.parse(f.receivedAt))/1000;f.healthy=f.healthy&&f.ageMinutes<=config.maxFeedAgeMinutes&&f.collectorAgeSeconds<120;}
  return {at:new Date(now).toISOString(),config,scope,worker,feed,researchReports,
    agents:scope.eligibleAgents.map(id=>{const a=active.find(a=>a.id===id)??catalog.find(a=>a.id===id);return {...a,experiment:config.enabledAgents.includes(id),variantNote:(variantNotes[id]??'Requires true footprint observations; no OHLC substitute is enabled.')+(a.sessionAdaptation?' '+a.sessionAdaptation+'.':'')};}),
    forward:compact(state,config),research:compact(research,config),
    charts:Object.fromEntries(Object.entries(state?.histories??{}).map(([root,bars])=>[root,bars.slice(-180).map(({time,closedAt,open,high,low,close,volume})=>({time,closedAt,open,high,low,close,volume}))])),
    paperAccounts:read(path.join(ROOT,'config/tradingview-paper-accounts.json')),researchNotes:read(path.join(ROOT,'data/futures-research-notes.json'))??[]};
}

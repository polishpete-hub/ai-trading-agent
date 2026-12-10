import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {ROOT,loadConfig,summary} from './runtime.mjs';
import {checkQuote} from './market-data.mjs';
import {loadTradingScope} from './trading-scope.mjs';
import {futuresDashboard} from './futures-dashboard.mjs';
import {loadFuturesConfig} from './futures-worker.mjs';
import {atomic} from './runtime.mjs';
import {morningDashboard,updateMorning} from './desk-dashboard.mjs';
import {evidenceDashboard} from './evidence.mjs';
import {dailyDashboard} from './daily-research.mjs';
import {intradayDashboard} from './intraday-replication.mjs';
import {searchDashboard} from './strategy-search.mjs';
import {paperDashboard} from './noise-band-paper.mjs';
export function dashboardData() {
  const {agents,risk}=loadConfig();let state=null;
  const paperConfig=JSON.parse(fs.readFileSync(path.join(ROOT,'config/live-paper.json'),'utf8'));
  const tradingViewPaper=JSON.parse(fs.readFileSync(path.join(ROOT,'config/tradingview-paper-accounts.json'),'utf8'));
  const active=path.join(ROOT,'runs/active.json');
  const latest=fs.existsSync(active)?active:path.join(ROOT,'runs/latest.json');
  let worker=null;
  if(fs.existsSync(latest)) {
    const {directory}=JSON.parse(fs.readFileSync(latest,'utf8'));
    state=JSON.parse(fs.readFileSync(path.join(directory,'snapshot.json'),'utf8'));
    const workerFile=path.join(directory,'worker-status.json');
    if(fs.existsSync(workerFile)) {
      worker=JSON.parse(fs.readFileSync(workerFile,'utf8'));
      worker.fresh=Date.now()-Date.parse(worker.heartbeat)<Math.max(60000,paperConfig.pollSeconds*4000);
      if(!worker.fresh&&worker.phase!=='stopped')worker.phase='offline';
    }
  }
  if(state?.live?.quotes) {
    for(const q of Object.values(state.live.quotes))q.health=checkQuote(q,Date.now(),paperConfig);
    if(!worker?.fresh||worker.phase==='stopped')for(const status of Object.values(state.live.agentStatus)) {
      status.state='offline';status.details='Worker stopped or heartbeat stale; no new paper orders are executing.';
    }
  }
  return {agents,risk,tradingScope:loadTradingScope(),tradingViewPaper,execution:{mode:'local-paper',brokerConnected:false},paperConfig,worker,live:state?.live??null,run:state?summary(state):null,
    accounts:state?Object.fromEntries(Object.entries(state.accounts).map(([id,a])=>[id,{...a,history:undefined,lastHash:undefined}])):{},
    trades:state?.events.filter(e=>['entry','exit','rejected','expired'].includes(e.type)).slice(-500)??[]};
}
const server=http.createServer(async(req,res)=>{
  if(req.method==='POST'&&req.url==='/api/morning/control'){
    if(req.headers.origin!=='http://127.0.0.1:8765'||req.headers.host!=='127.0.0.1:8765'){res.writeHead(403);res.end('Local dashboard only');return;}
    try{let body='';for await(const chunk of req){body+=chunk;if(body.length>8192)throw Error('Request too large');}const result=updateMorning(JSON.parse(body));res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));}catch(e){res.writeHead(400);res.end(e.message);}return;
  }
  if(req.method==='POST'&&req.url==='/api/futures/control') {
    if(req.headers.origin!=='http://127.0.0.1:8765'||req.headers.host!=='127.0.0.1:8765'){res.writeHead(403);res.end('Local dashboard only');return;}
    try {let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)throw Error('Request too large');}
      const {action}=JSON.parse(body);if(!['pause','resume'].includes(action))throw Error('Invalid action');
      atomic(path.join(ROOT,loadFuturesConfig().runDirectory,'control.json'),JSON.stringify({paused:action==='pause',updatedAt:new Date().toISOString()}));
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ok:true,paused:action==='pause'}));
    }catch(e){res.writeHead(400);res.end(e.message);}return;
  }
  if(req.method!=='GET'){res.writeHead(405);res.end('Method not allowed');return;}
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  try {
    if(req.url==='/api/morning'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(morningDashboard()));return;}
    if(['/morning.js','/morning.css','/risk-plan.js','/agent-status.js','/session-coverage.js'].includes(req.url)){res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');res.end(fs.readFileSync(path.join(ROOT,'web',req.url.slice(1))));return;}
    if(req.url==='/api/state'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(dashboardData()));return;}
    if(req.url==='/api/evidence/paper'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(paperDashboard()));return;}
    if(req.url==='/api/evidence/search'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(searchDashboard()));return;}
    if(req.url==='/api/evidence/intraday'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(intradayDashboard()));return;}
    if(req.url==='/api/evidence/daily'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(dailyDashboard()));return;}
    if(req.url==='/api/evidence'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(evidenceDashboard()));return;}
    if(req.url==='/evidence'||req.url==='/evidence.html'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(ROOT,'web/evidence.html')));return;}
    if(req.url==='/api/futures'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(futuresDashboard()));return;}
    if(req.url==='/app.js'||req.url==='/style.css'){res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript; charset=utf-8':'text/css; charset=utf-8');res.end(fs.readFileSync(path.join(ROOT,'web',req.url.slice(1))));return;}
    if(req.url==='/backtests'||req.url==='/backtests.html'){
      res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(ROOT,'web/backtests.html')));return;
    }
    if(req.url==='/lab'||req.url==='/index.html'){
      res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(ROOT,'web/index.html')));return;
    }
    if(req.url==='/'||req.url==='/morning'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(fs.readFileSync(path.join(ROOT,'web/morning.html')));return;}
    res.writeHead(404);res.end('Not found');
  }catch{res.writeHead(500);res.end('Unable to load local run; check the CLI output.');}
});
server.listen(8765,'127.0.0.1',()=>console.log('Strategy Lab: http://127.0.0.1:8765 — independent local paper trading'));

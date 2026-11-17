import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,atomic} from './runtime.mjs';
import {loadFuturesConfig,futuresLock} from './futures-worker.mjs';
import {SOURCES,fetchSource} from './desk-sources.mjs';
import {sessionLevels,mergeMarketBars} from './desk-levels.mjs';
import {dueBriefSlots} from './desk-time.mjs';
import {initialDesk,validateSettings,applySource,sourceFailed,generateAlerts,buildBrief,sourcePollMinutes} from './desk-core.mjs';
export const DESK_DIR=path.join(ROOT,'runs/morning-desk');
export function readJSON(file,fallback=null){return fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):fallback;}
export function deskSettings(){const base=readJSON(path.join(ROOT,'config/morning-desk.json'));return validateSettings(readJSON(path.join(DESK_DIR,'preferences.json'),{}),base);}
export function deskLevels(state,now){return Object.fromEntries(['NQ','MNQ'].map(root=>[root,sessionLevels(state.market[root],state.feed[root],now)]));}
export function recoverBriefs(state,dir=DESK_DIR){
  const archive=path.join(dir,'briefs');if(!fs.existsSync(archive))return;
  for(const f of fs.readdirSync(archive).filter(f=>/^\d{4}-\d{2}-\d{2}_\d{4}\.json$/.test(f)).sort()){
    const brief=readJSON(path.join(archive,f));state.completed[brief.id]=brief.generatedAt;if(!state.briefs.some(b=>b.id===brief.id))state.briefs.push(brief);
  }state.briefs.sort((a,b)=>Date.parse(a.generatedAt)-Date.parse(b.generatedAt));state.briefs=state.briefs.slice(-20);
}
export async function deskCycle(state,settings,{now=Date.now(),fetcher=fetchSource,paperState=null}={}){
  if(paperState)for(const root of ['NQ','MNQ']){state.market[root]=mergeMarketBars(state.market[root],paperState.histories?.[root],now);if(paperState.feed?.[root])state.feed[root]=paperState.feed[root];}
  const due=SOURCES.filter(s=>!state.sources[s.id]?.lastAttemptAt||now-Date.parse(state.sources[s.id].lastAttemptAt)>=sourcePollMinutes(s.kind,settings)*60000);
  const results=await Promise.allSettled(due.map(s=>fetcher(s,new Date(now).toISOString())));
  results.forEach((result,i)=>{if(result.status==='fulfilled')applySource(state,due[i],result.value,now);else sourceFailed(state,due[i],result.reason.message??result.reason,now);});
  const levels=deskLevels(state,now);generateAlerts(state,settings,levels,now);state.preview=buildBrief(state,levels,settings,now);state.updatedAt=new Date(now).toISOString();return levels;
}
export async function runDesk({once=false}={}){
  const unlock=futuresLock(DESK_DIR),snapshot=path.join(DESK_DIR,'snapshot.json'),state=readJSON(snapshot,initialDesk());let running=true,cycles=0;
  recoverBriefs(state);const stop=()=>{running=false;};process.on('SIGTERM',stop);process.on('SIGINT',stop);
  const status=(phase,extra={})=>atomic(path.join(DESK_DIR,'worker-status.json'),JSON.stringify({phase,cycles,pid:process.pid,heartbeat:new Date().toISOString(),...extra}));
  try{while(running){try{
    const settings=deskSettings();status('collecting');const paper=readJSON(path.join(ROOT,loadFuturesConfig().runDirectory,'snapshot.json'));
    const levels=await deskCycle(state,settings,{paperState:paper}),now=Date.now();
    for(const slot of dueBriefSlots(now,settings,state.completed)){
      const brief=buildBrief(state,levels,settings,now,slot),file=path.join(DESK_DIR,'briefs',slot.key.replace('@','_').replace(':','')+'.json');
      // Archive first. A restart recovers this record before considering the slot again.
      if(!fs.existsSync(file))atomic(file,JSON.stringify(brief,null,2));
      const saved=readJSON(file);state.completed[slot.key]=saved.generatedAt;if(!state.briefs.some(b=>b.id===saved.id))state.briefs.push(saved);state.briefs=state.briefs.slice(-20);
      state.changes.push({id:`brief-${slot.key}`,at:saved.generatedAt,kind:'brief',text:`${slot.time} ET briefing archived for ${slot.day}.`});
    }
    atomic(snapshot,JSON.stringify(state));cycles++;status(Object.values(state.sources).some(s=>s.state==='error')?'degraded':'running');
    console.log(JSON.stringify({event:'desk-cycle',cycles,news:state.news.length,calendar:state.calendar.length,briefs:state.briefs.length}));
  }catch(error){status('error',{error:error.message});console.error(error.stack??error.message);}
    if(once)break;for(let i=0;i<60&&running;i++)await new Promise(r=>setTimeout(r,1000));
  }status('stopped');}finally{unlock();process.off('SIGTERM',stop);process.off('SIGINT',stop);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))runDesk({once:process.argv.includes('--once')}).catch(e=>{console.error(e.message);process.exitCode=1;});

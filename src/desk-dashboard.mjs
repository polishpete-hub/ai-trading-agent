import path from 'node:path';
import {ROOT,atomic} from './runtime.mjs';
import {DESK_DIR,readJSON,deskSettings,deskLevels} from './desk-worker.mjs';
import {CHECKLIST,validateSettings,buildBrief,sourceCondition} from './desk-core.mjs';
import {tradeDate} from './desk-time.mjs';
import {SOURCES} from './desk-sources.mjs';
import {researchDashboard} from './research-dashboard.mjs';
import {strategyAudit} from './strategy-audits.mjs';
import {briefScheduleStatus} from './desk-schedule.mjs';
export function morningDashboard(now=Date.now()){
  const settings=deskSettings(),state=readJSON(path.join(DESK_DIR,'snapshot.json')),worker=readJSON(path.join(DESK_DIR,'worker-status.json')),ui=readJSON(path.join(DESK_DIR,'ui.json'),{checklists:{},acknowledged:[]});
  const day=tradeDate(now);if(worker){worker.fresh=now-Date.parse(worker.heartbeat)<150000;if(!worker.fresh)worker.phase='offline';}
  const levels=state?deskLevels(state,now):{};
  return {at:new Date(now).toISOString(),day,worker,settings,briefSchedule:briefScheduleStatus(settings,state,worker,now),checklist:CHECKLIST.map(c=>({...c,done:ui.checklists[day]?.includes(c.id)??false})),
    preview:state?buildBrief(state,levels,settings,now):null,briefs:state?.briefs??[],levels,strategyAudit:strategyAudit(),
    news:state?.news??[],calendar:(state?.calendar??[]).filter(e=>Date.parse(e.scheduledAt)>=now-24*3600000&&Date.parse(e.scheduledAt)<now+14*86400000),
    sources:SOURCES.map(s=>{const health=state?.sources[s.id],condition=sourceCondition(health,s.kind,settings,now);return {...s,...health,condition,stale:condition.status!=='fresh'};}),
    alerts:(state?.alerts??[]).slice(-80).reverse().map(a=>({...a,acknowledged:ui.acknowledged.includes(a.id)})),changes:(state?.changes??[]).slice(-40).reverse(),
    research:researchDashboard(),courses:readJSON(path.join(ROOT,'data/course-desk-library.json'),{cards:[],coverage:[]}),dataAccess:readJSON(path.join(ROOT,'data/market-data-options.json'),{})};
}
export function updateMorning(input){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid request');
  if(input.action==='settings'){
    const settings=validateSettings(input.settings,deskSettings());atomic(path.join(DESK_DIR,'preferences.json'),JSON.stringify({briefTimes:settings.briefTimes,alerts:settings.alerts},null,2));return {ok:true};
  }
  const ui=readJSON(path.join(DESK_DIR,'ui.json'),{checklists:{},acknowledged:[]});
  if(input.action==='checklist'){
    if(!CHECKLIST.some(c=>c.id===input.id)||typeof input.done!=='boolean')throw Error('Invalid checklist item');const day=tradeDate(),checked=new Set(ui.checklists[day]??[]);if(input.done)checked.add(input.id);else checked.delete(input.id);ui.checklists[day]=[...checked];
    for(const key of Object.keys(ui.checklists).sort().slice(0,-30))delete ui.checklists[key];
  }else if(input.action==='acknowledge'){
    const state=readJSON(path.join(DESK_DIR,'snapshot.json'));if(!state?.alerts.some(a=>a.id===input.id))throw Error('Unknown alert');ui.acknowledged=[...new Set([...ui.acknowledged,input.id])].slice(-500);
  }else throw Error('Unsupported action');
  atomic(path.join(DESK_DIR,'ui.json'),JSON.stringify(ui));return {ok:true};
}

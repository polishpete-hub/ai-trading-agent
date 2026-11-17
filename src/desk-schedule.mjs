import {zonedParts,zonedInstant,shiftDay,weekday,nextWeekday} from './desk-time.mjs';

// Read-only view of the configured calendar and persisted completion records.
// Does not run jobs, write archives, or decide whether an archive may be generated.
export function briefScheduleStatus(settings,state,worker,now=Date.now()){
  const day=zonedParts(now).day,isWeekday=![0,6].includes(weekday(day));
  const heartbeat=Date.parse(worker?.heartbeat),ageSeconds=Number.isFinite(heartbeat)?(now-heartbeat)/1000:null;
  const recent=ageSeconds!==null&&ageSeconds>=0&&ageSeconds<150;
  const available=recent&&['running','collecting','degraded'].includes(worker?.phase);
  const collector={available,status:!recent?'unavailable':worker?.phase??'unavailable',heartbeat:worker?.heartbeat??null,ageSeconds};
  const slot=(d,time)=>{const scheduledAt=zonedInstant(d,time);return {id:`${d}@${time}`,day:d,time,scheduledAt,catchUpUntil:new Date(Date.parse(scheduledAt)+settings.catchUpMinutes*60000).toISOString()};};
  const slots=isWeekday?settings.briefTimes.map(time=>{
    const s=slot(day,time),start=Date.parse(s.scheduledAt),end=Date.parse(s.catchUpUntil);
    const record=state?.briefs?.find(b=>b?.id===s.id),marker=state?.completed?.[s.id],generated=Date.parse(record?.generatedAt);
    const confirmed=record&&marker&&Number.isFinite(generated)&&generated>=start&&generated<=now&&record.day===day&&Date.parse(record.scheduledAt)===start&&Date.parse(marker)===generated;
    const status=confirmed?'archived':!state?'unknown':record||marker?'unconfirmed':now<start?'scheduled':now<end?'due':'missed';
    return {...s,status,generatedAt:confirmed?record.generatedAt:null,lateByMinutes:confirmed?(generated-start)/60000:null};
  }):[];
  const next=slots.find(s=>Date.parse(s.scheduledAt)>now)??slot(nextWeekday(shiftDay(day,1)),settings.briefTimes[0]);
  return {asOf:new Date(now).toISOString(),day,isWeekday,stateAvailable:!!state,collector,slots,nextScheduled:{id:next.id,scheduledAt:next.scheduledAt},catchUpMinutes:settings.catchUpMinutes};
}

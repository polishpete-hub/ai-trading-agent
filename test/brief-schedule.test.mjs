import test from 'node:test';
import assert from 'node:assert/strict';
import {briefScheduleStatus} from '../src/desk-schedule.mjs';
import {dueBriefSlots} from '../src/desk-time.mjs';
const settings={briefTimes:['08:00','09:15'],catchUpMinutes:90};
const empty=()=>({briefs:[],completed:{}});
const run=(iso,state=empty(),worker)=>{const now=Date.parse(iso);return briefScheduleStatus(settings,state,worker??{phase:'running',heartbeat:iso},now);};
const archive={id:'2026-11-04@08:00',day:'2026-11-04',scheduledAt:'2026-11-04T13:00:00.000Z',generatedAt:'2026-11-04T13:01:00.000Z'};
test('Before the morning slot, pending times are not archives and inputs stay unchanged',()=>{
  const state=empty(),copy=structuredClone(state),s=run('2026-11-04T12:00:00Z',state);
  assert.deepEqual(s.slots.map(x=>x.status),['scheduled','scheduled']);assert.equal(s.nextScheduled.scheduledAt,archive.scheduledAt);
  assert.equal(s.slots[0].generatedAt,null);assert.equal(s.collector.available,true);assert.deepEqual(state,copy);
});
test('Due and missed boundaries agree with the existing 90-minute scheduling window',()=>{
  for(const iso of ['2026-11-04T12:59:59.999Z','2026-11-04T13:00:00Z','2026-11-04T14:29:59.999Z','2026-11-04T14:30:00Z']){
    const s=run(iso),due=dueBriefSlots(Date.parse(iso),settings,{}).map(x=>x.key);
    assert.deepEqual(s.slots.filter(x=>x.status==='due').map(x=>x.id),due);
  }
  assert.equal(run('2026-11-04T14:30Z').slots[0].status,'missed');
  assert.equal(run('2026-11-04T13:00Z').nextScheduled.id,'2026-11-04@09:15');
});
test('Recorded archives need a matching completion marker and plausible generation time',()=>{
  const state={briefs:[archive],completed:{[archive.id]:archive.generatedAt}};
  const s=run('2026-11-04T13:05Z',state);
  assert.equal(s.slots[0].status,'archived');assert.equal(s.slots[0].lateByMinutes,1);assert.equal(s.slots[0].generatedAt,archive.generatedAt);
  assert.deepEqual(dueBriefSlots(Date.parse('2026-11-04T13:05Z'),settings,state.completed),[]);
  for(const changed of [{...state,briefs:[]},{...state,completed:{}},{...state,completed:{[archive.id]:'bad'}},{...state,briefs:[{...archive,generatedAt:'2026-11-04T12:59Z'}]},{...state,briefs:[{...archive,day:'2026-11-03'}]},{...state,briefs:[{...archive,scheduledAt:'2026-11-04T13:02Z'}]}]){
    const slot=run('2026-11-04T13:05Z',changed).slots[0];assert.equal(slot.status,'unconfirmed');assert.equal(slot.generatedAt,null);
  }
  assert.equal(run('2026-11-04T13:00Z',state).slots[0].status,'unconfirmed');
});
test('Weekends, after-hours and daylight saving use calendar-day New York slots',()=>{
  const evening=run('2026-11-04T23:30Z');assert.equal(evening.day,'2026-11-04');assert.equal(evening.nextScheduled.id,'2026-11-05@08:00');assert.equal(evening.slots[0].status,'missed');
  const weekend=run('2026-11-07T13:00Z');assert.equal(weekend.slots.length,0);assert.equal(weekend.nextScheduled.id,'2026-11-09@08:00');
  assert.equal(run('2026-10-30T21:00Z').nextScheduled.scheduledAt,'2026-11-02T13:00:00.000Z');
  assert.equal(run('2026-03-06T22:00Z').nextScheduled.scheduledAt,'2026-03-09T12:00:00.000Z');
});
test('Collector freshness, source degradation and archival completion are separate',()=>{
  const now='2026-11-04T13:05:00Z',state={briefs:[archive],completed:{[archive.id]:archive.generatedAt}};
  for(const worker of [null,{}, {phase:'running',heartbeat:'invalid'},{phase:'running',heartbeat:'2026-11-04T13:05:01Z'},{phase:'running',heartbeat:'2026-11-04T13:02:30Z'},{phase:'error',heartbeat:now},{phase:'stopped',heartbeat:now}]){
    const s=briefScheduleStatus(settings,state,worker,Date.parse(now));assert.equal(s.collector.available,false);assert.equal(s.slots[0].status,'archived');
  }
  const degraded=run(now,empty(),{phase:'degraded',heartbeat:now});assert.equal(degraded.collector.available,true);assert.equal(degraded.slots[0].status,'due');
  const missing=briefScheduleStatus(settings,null,null,Date.parse(now));assert.equal(missing.stateAvailable,false);assert.equal(missing.collector.available,false);assert.equal(missing.slots[0].status,'unknown');
});
test('Custom configured times are represented without mutating their order or creating records',()=>{
  const config={briefTimes:['07:30','15:45'],catchUpMinutes:90};const state=empty();
  const s=briefScheduleStatus(config,state,{phase:'collecting',heartbeat:'2026-11-04T13:00Z'},Date.parse('2026-11-04T13:00Z'));
  assert.deepEqual(s.slots.map(x=>x.status),['due','scheduled']);assert.equal(s.nextScheduled.id,'2026-11-04@15:45');assert.equal(s.collector.available,true);assert.deepEqual(state,empty());
});

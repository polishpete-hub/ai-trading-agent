import test from 'node:test';
import assert from 'node:assert/strict';
import {agentStatus,latestRejection} from '../web/agent-status.js';

function lab(){return {at:'2026-11-04T15:00:00Z',config:{maxFeedAgeMinutes:25,risk:{sessionCloseMinuteET:660}},agents:[{id:'orb',experiment:true,parameters:{start:585,end:660}},{id:'footprint',experiment:false}],worker:{fresh:true,phase:'running'},feed:{MNQ:{healthy:true,lastCompletedBar:'2026-11-04T14:50:00Z'}},forward:{paused:false,metrics:{orb:{halted:false,positions:[]}},diagnostics:{orb:{MNQ:{reason:'Outside entry window',action:'wait',time:'2026-11-04T14:50:00Z'}}}}};}

test('reports the recorded delayed-bar entry window instead of generic evaluating',()=>{
 const input=lab(),before=JSON.stringify(input),status=agentStatus(input,'orb');
 assert.equal(status.code,'outside-window');assert.equal(status.entryWindow,'09:45–11:00 ET');assert.equal(status.barAgeMinutes,10);
 assert.equal(JSON.stringify(input),before);
});
test('extended-hours display does not apply the morning cutoff to overnight agents',()=>{
 const input=lab();input.agents[0].parameters.sessionMode='extended-ny-18-16';
 assert.equal(agentStatus(input,'orb').entryWindow,'18:00–16:00 next day ET');
});
test('resume never presents an old paused evaluation as a current pause',()=>{
 const input=lab();input.forward.diagnostics.orb.MNQ.reason='New entries paused';
 assert.equal(agentStatus(input,'orb').code,'awaiting-evaluation');
 input.forward.paused=true;assert.equal(agentStatus(input,'orb').code,'paused');
 input.forward.paused=false;input.forward.diagnostics.orb.MNQ.time='2026-11-04T14:49:00Z';
 assert.equal(agentStatus(input,'orb').code,'awaiting-evaluation');
});
test('a fresh quote cannot conceal missing, old, future or invalid completed bars',()=>{
 for(const lastCompletedBar of [null,'bad','2026-11-04T14:30:00Z','2026-11-04T15:01:00Z']) {
  const input=lab();input.feed.MNQ.lastCompletedBar=lastCompletedBar;
  assert.equal(agentStatus(input,'orb').code,'bars-unavailable');
 }
 const input=lab();input.feed.MNQ.healthy=false;assert.equal(agentStatus(input,'orb').code,'feed-unavailable');
});
test('worker errors, offline heartbeats and risk halts override stale success labels',()=>{
 const input=lab();input.worker.fresh=false;assert.equal(agentStatus(input,'orb').code,'offline');
 input.worker.fresh=true;input.worker.phase='error';assert.equal(agentStatus(input,'orb').code,'worker-error');
 input.worker.phase='running';input.forward.metrics.orb.halted=true;assert.equal(agentStatus(input,'orb').code,'risk-halt');
});
test('historical and footprint states stay separate from forward execution',()=>{
 const input=lab();input.worker.fresh=false;input.forward.paused=true;
 assert.equal(agentStatus(input,'orb','MNQ','research').code,'historical');
 assert.equal(agentStatus(input,'footprint').code,'missing-inputs');
});
test('a setup is not labeled a fill and an open position has its own state',()=>{
 const input=lab();input.forward.diagnostics.orb.MNQ.action='enter';input.forward.diagnostics.orb.MNQ.reason='Confirmed break';
 assert.equal(agentStatus(input,'orb').code,'setup');
 input.forward.metrics.orb.positions=[{symbol:'MNQ'}];assert.equal(agentStatus(input,'orb').code,'position-open');
});
test('latest rejection uses the persisted event agent field and ignores other agents',()=>{
 const events=[{agent:'orb',type:'rejected',reason:'Too much risk'},{agent:'other',type:'rejected',reason:'Other account'},{agent:'orb',type:'entry'}];
 assert.equal(latestRejection(events,'orb').reason,'Too much risk');assert.equal(latestRejection(events,'none'),null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {buildResearch,researchDashboard} from '../src/research-dashboard.mjs';

const decision={currentVersion:4,candidate:'flag',candidateSymbol:'MNQ1!',capital:50000,riskDollars:200,trailingDrawdown:2000,periodFrom:'2026-10-03',periodThrough:'2026-11-03',maxMNQ:30,maxNQ:3};
const base={id:'base',version:4,strategy:'flag',phase:'Full month',symbol:'MNQ1!',capital:50000,riskDollars:200,trailingDrawdown:2000,weekdays:2,pnl:300,drawdown:150,trades:3,profitFactor:1.5,averagePerWeekday:9999};
const daily={strategy:'flag',symbol:'MNQ1!',riskDollars:200,dateFrom:'2026-10-03',dateThrough:'2026-11-03',weekdays:2,pnl:300,trades:3,daily:[{date:'2026-10-05',pnl:400,trades:2},{date:'2026-10-06',pnl:-100,trades:1}],contractDistribution:[{contracts:1,trades:2},{contracts:3,trades:1}]};

test('research selects matching baseline, never a higher-profit different scope or cost test',()=>{
  const variants=[{riskDollars:150},{phase:'Validation'},{version:3},{costStress:true},{barMagnifier:true},{capital:10000},{periodFrom:'2026-09-03'}].map((change,i)=>({...base,...change,id:`variant-${i}`,pnl:10000}));
  const r=buildResearch({results:[...variants,base],decision,daily});
  assert.equal(r.candidate.id,'base');assert.equal(r.candidate.averagePerWeekday,150);
  assert.equal(r.rows.filter(x=>x.currentBaseline).length,1);
  assert.equal(r.testCount,8);assert.deepEqual(r.warnings,[]);
});

test('daily outcome rates are recomputed and reconciled instead of trusting stale aggregates',()=>{
  const r=buildResearch({results:[base],decision,daily:{...daily,daysAtLeast200:99,daysTwoOrMoreTrades:99}});
  assert.equal(r.daily.daysAtLeast200,1);assert.equal(r.daily.daysTwoOrMoreTrades,1);
  assert.deepEqual(r.daily.actualContracts,{min:1,max:3});
  assert.equal(r.daily.negativeDays,1);
});

test('daily chart is withheld for mismatched totals, dates, risk, duplicate days or wrong candidate',()=>{
  for(const changed of [{pnl:301},{riskDollars:100},{symbol:'NQ1!'},{dateThrough:'2026-10-31'},{daily:[daily.daily[0],daily.daily[0]]},{daily:[daily.daily[0],{...daily.daily[1],trades:5}]}]){
    const r=buildResearch({results:[base],decision,daily:{...daily,...changed}});
    assert.equal(r.daily,null);assert.equal(r.candidate.id,'base');assert.match(r.warnings.join(' '),/reconcile/);
  }
});

test('ambiguous candidate baselines are withheld, while every historical comparison survives',()=>{
  const r=buildResearch({results:[base,{...base,id:'second',pnl:400}],decision,daily});
  assert.equal(r.candidate,null);assert.equal(r.daily,null);assert.equal(r.rows.length,2);
  assert.match(r.warnings.join(' '),/one matching/);
});

test('invalid rows are omitted and missing decision never becomes zero-profit research',()=>{
  const r=buildResearch({results:[base,null,{...base,pnl:NaN},{...base,symbol:'ES1!'}]});
  assert.equal(r.rows.length,1);assert.equal(r.candidate,null);assert.equal(r.settings,null);
  assert.equal(r.rows[0].phase,'Full month');assert.ok(r.warnings.length>=2);
  assert.equal(buildResearch().status,'unavailable');
});

test('drawdown breach and structured cost stress retain their meaning',()=>{
  const r=buildResearch({results:[{...base,drawdown:2085.5,costStress:{commissionPerSide:2,slippageTicks:4}}],decision});
  assert.equal(r.rows[0].drawdownExceeded,true);assert.equal(r.rows[0].testKind,'Cost stress');
  assert.match(r.rows[0].costNote,/4 slippage ticks/);assert.equal(r.candidate,null);
});

test('temporarily unreadable results fail independently without crashing the desk',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nasdaq-research-test-')),file=path.join(dir,'monthly-results.json');
  try{fs.writeFileSync(file,'{incomplete');const r=researchDashboard(dir);assert.equal(r.status,'unavailable');assert.equal(r.candidate,null);assert.equal(r.updatedAt,null);assert.match(r.warnings.join(' '),/could not be read/);}
  finally{fs.unlinkSync(file);fs.rmdirSync(dir);}
});

test('new hypothesis version does not erase an unambiguous older selected baseline',()=>{
  const r=buildResearch({results:[base,{...base,id:'new',strategy:'or-retest',version:5,phase:'Development'}],decision:{...decision,currentVersion:5},daily});
  assert.equal(r.candidate.id,'base');assert.equal(r.rows.length,2);assert.equal(r.daily.weekdays,2);
  assert.match(r.selectionVersionNote,/v4.*v5/);assert.equal(r.rows[0].currentBaseline,true);
  assert.equal(buildResearch({results:[base],decision:{...decision,currentVersion:5,candidateVersion:5}}).candidate,null);
});
test('future saved hypotheses stay visible with safe labels without being promoted',()=>{
  const r=buildResearch({results:[base,{...base,id:'draft',strategy:'future-pattern',version:5,phase:'Development'}],decision,daily});
  assert.equal(r.rows[1].name,'Future Pattern');assert.equal(r.rows[1].currentBaseline,false);assert.equal(r.candidate.id,'base');assert.deepEqual(r.warnings,[]);
});

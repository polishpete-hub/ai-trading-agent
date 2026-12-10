import test from 'node:test';
import assert from 'node:assert/strict';
import {normCdf,normInv,moments,sharpe,tStat,probabilisticSharpe,expectedMaxSharpe,deflatedSharpe,minTrackRecord,bootstrapMeanInterval,maxDrawdown,backtestOverfitting,seededRandom} from '../src/stats.mjs';
const close=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} is not within ${tolerance} of ${b}`);
function gaussian(random){return Math.sqrt(-2*Math.log(1-random()))*Math.cos(2*Math.PI*random());}
function noise(seed,n,mean=0){const r=seededRandom(seed);return Array.from({length:n},()=>mean+gaussian(r));}
test('normal distribution functions match reference values and invert each other',()=>{
  close(normCdf(0),.5);close(normCdf(1.96),.9750021,1e-6);close(normCdf(-1.6448536),.05,1e-6);
  close(normInv(.975),1.959964,1e-6);close(normInv(.5),0);
  for(const p of [.001,.02,.3,.77,.999])close(normCdf(normInv(p)),p,1e-6);
  assert.equal(normInv(0),-Infinity);assert.ok(Number.isNaN(normInv(1.2)));
});
test('moments, Sharpe and t-statistic agree with hand calculation',()=>{
  const xs=[1,2,3,4,10],m=moments(xs);
  close(m.mean,4);close(m.sd,Math.sqrt(12.5));close(m.skew,1.1384199,1e-6);close(m.kurtosis,2.788,1e-9);
  close(sharpe(xs),4/Math.sqrt(12.5));close(tStat(xs),4/Math.sqrt(12.5/5));
  assert.equal(sharpe([0,0,0]),null);assert.equal(tStat([5]),null);assert.equal(moments([]).n,0);
});
test('probabilistic Sharpe is one half at the benchmark and penalizes negative skew and fat tails',()=>{
  close(probabilisticSharpe(.1,100,0,3,.1),.5);
  const normal=probabilisticSharpe(.1,250,0,3),ugly=probabilisticSharpe(.1,250,-2,12);
  assert.ok(normal>ugly&&ugly>.5);
  assert.ok(probabilisticSharpe(.1,1000,0,3)>normal);
  assert.equal(probabilisticSharpe(null,100,0,3),null);assert.equal(probabilisticSharpe(.1,2,0,3),null);
});
test('expected maximum Sharpe rises with the number of trials and matches the published approximation',()=>{
  assert.equal(expectedMaxSharpe(1,1),0);
  close(expectedMaxSharpe(1,10),1.5746,1e-3);close(expectedMaxSharpe(.25,10),1.5746/2,1e-3);
  assert.ok(expectedMaxSharpe(1,100)>expectedMaxSharpe(1,10));
});
test('deflated Sharpe: the same track record is less convincing after more trials',()=>{
  const xs=noise(7,250,.15),one=deflatedSharpe(xs,1),many=deflatedSharpe(xs,50);
  assert.equal(one.benchmark,0);assert.ok(many.benchmark>0);assert.ok(one.probability>many.probability);
  assert.ok(one.probability>.95);assert.equal(deflatedSharpe([1,1],10).probability,null);
});
test('the best of many pure-noise strategies does not pass the deflated Sharpe gate',()=>{
  const trials=Array.from({length:40},(_,i)=>noise(100+i,120)),sharpes=trials.map(sharpe);
  const best=trials[sharpes.indexOf(Math.max(...sharpes))],variance=moments(sharpes).sd**2;
  assert.ok(tStat(best)>1.5,'selection alone produces an attractive-looking winner');
  assert.ok(deflatedSharpe(best,40,variance).probability<.95);
});
test('minimum track record length shrinks as the Sharpe ratio improves',()=>{
  assert.equal(minTrackRecord(.05,0,3,.1),null);
  const weak=minTrackRecord(.05,0,3),strong=minTrackRecord(.2,0,3);
  close(weak,1+(1+.05**2/2)*(normInv(.95)/.05)**2,1e-9);assert.ok(strong<weak);
});
test('block bootstrap interval is deterministic, brackets the mean and separates skill from noise',()=>{
  const xs=noise(3,200,.5),a=bootstrapMeanInterval(xs,{seed:9,resamples:2000}),b=bootstrapMeanInterval(xs,{seed:9,resamples:2000});
  assert.deepEqual(a,b);assert.ok(a.lower<moments(xs).mean&&moments(xs).mean<a.upper);assert.ok(a.lower>0);
  const flat=bootstrapMeanInterval(noise(4,200),{seed:9,resamples:2000});assert.ok(flat.lower<0&&flat.upper>0);
  assert.equal(bootstrapMeanInterval([1]),null);
});
test('maximum drawdown is measured peak to trough on cumulative results',()=>{
  assert.equal(maxDrawdown([10,-5,-10,20,-3]),15);assert.equal(maxDrawdown([1,2,3]),0);assert.equal(maxDrawdown([-4,-1]),5);
});
test('overfitting probability is low for one persistent edge and high when the winner is luck',()=>{
  const skilled=[noise(1,160,.6),...Array.from({length:7},(_,i)=>noise(20+i,160))];
  const real=backtestOverfitting(skilled);assert.equal(real.splits,70);assert.ok(real.probability<.1);
  const lucky=backtestOverfitting(Array.from({length:8},(_,i)=>noise(50+i,160)));assert.ok(lucky.probability>.3);
  assert.equal(backtestOverfitting([noise(1,10)]),null);assert.equal(backtestOverfitting([noise(1,19),noise(2,19)]),null,'blocks need at least five periods');
  assert.equal(backtestOverfitting([noise(1,43),noise(2,43)]).periodsUsed,43,'no period is dropped');
  const idle=new Array(160).fill(0),withIdle=backtestOverfitting([...skilled,idle]);
  assert.ok(withIdle.probability<.1,'a strategy that never trades is left out of the ranking rather than scored as zero');
  assert.equal(backtestOverfitting([noise(1,40),noise(2,30)]),null);
});

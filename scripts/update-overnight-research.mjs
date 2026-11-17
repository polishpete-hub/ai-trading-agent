import fs from 'node:fs';
import path from 'node:path';
import {ROOT, atomic} from '../src/runtime.mjs';
const dir = path.join(ROOT,'runs/tradingview-backtests');
const read = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
if(read(path.join(dir,'monthly-results.json')).some(r=>r.version>=6))throw Error('Historical v5 snapshot updater: use the current course-session finalizer instead.');
const decisionFile = path.join(dir,'monthly-decision.json');
const decision = read(decisionFile);
decision.currentVersion = 5;
decision.conclusion = 'No convincing improvement toward $200/day has emerged. MNQ Flag Breakout remains the more cost-resilient comparison candidate: $89.39 per weekday, $1,431.50 base drawdown and +$1,366 under the four-tick cost stress. NQ Trend Pullback earned slightly more at base costs ($92.27/day, $996 drawdown), but only +$568 under that same stress and +$305 in the later half. Neither achieved $200/day. All results are exploratory backtests.';
decision.details = 'The ledger now contains 59 recorded cases, including overlapping robustness checks, not 59 independent strategies. All 10 breadth checks are complete. MNQ Opening Range, Gap Fill, Trend Pullback and Combined were negative; VWAP Reclaim earned $329. NQ Opening Range and Gap Fill had only one and four trades, respectively; NQ VWAP Reclaim made no trades. NQ Trend Pullback and Combined produced identical 70-row trade exports (35 completed trades), so they are one realized trade path. That candidate earned $2,030 with $996 drawdown; first half $1,725, later half $305; $2/side and two ticks $978, four ticks $568. High fill detail reproduced the base result. Its exported total reconciles exactly; all trades used one NQ contract, five of 22 days reached $200, and ten days had no trades. Flag reached $200 on nine of 22 days. Flag earned $1,420 then $546.50 in the two halves, and $1,563/$1,366 under two/four-tick stress; high fill detail matched the baseline. Yellow at $150 risk and $200 risk, plus VWAP Snapback on both roots, breached $2,000 drawdown in required tests. NQ Range Scalp lost $421 in the later half and $724 with four-tick stress. Three separately saved v5 hypotheses were frozen before testing and all failed their MNQ first-half screens: Opening Range Retest -$651 (7 trades, $785 drawdown), Failed Opening Range -$131.50 (6 trades, $777.50 drawdown), Trend VWAP Pullback -$1,256.50 (10 trades, $1,256.50 drawdown). None was promoted to later-half testing or tuned after failure. Native source compilation succeeded. This entire historical month was already inspected; splits and selected winners are exploratory, never untouched out-of-sample evidence. The $200 target is divided by all 22 weekdays. Research continues through November 4 at 8:00 AM ET with execution and concentration audits; risk limits remain unchanged.';
decision.comparison = {
  flag:{symbol:'MNQ1!',net:1966.5,perWeekday:1966.5/22,drawdown:1431.5,trades:49,laterHalfNet:546.5,stressNet:1366,stressDrawdown:1519,daysAtLeast200:9},
  trend:{symbol:'NQ1!',net:2030,perWeekday:2030/22,drawdown:996,trades:35,laterHalfNet:305,stressNet:568,stressDrawdown:1231,daysAtLeast200:5},
  costs:'Base $1/contract/side and one tick; stress $2/contract/side and four ticks. Same planned-risk ceiling, not same actual contract count.',
  independence:'NQ Combined and Trend Pullback trade exports are identical.'
};
decision.overnight.next = ['Audit actual trade losses, daily loss-halt overshoot, trade/day concentration and long/short attribution from reconciled native exports.','Inspect native execution anomalies and margin-call evidence for the two leading candidates.','Predeclare any further genuinely distinct hypothesis before viewing its development result. Avoid parameter sweeps or re-running completed IDs.','At 08:00 ET finish the comparison, report honestly if none beats Flag, and pause the heartbeat.'];
atomic(decisionFile,JSON.stringify(decision,null,2)+'\n');
const hypothesesFile = path.join(ROOT,'tradingview/overnight-v5-hypotheses.json');
const hypotheses = read(hypothesesFile);
hypotheses.status = 'Native compilation succeeded; all three MNQ development screens failed. No candidate promoted or retuned.';
hypotheses.results = ['or-retest-mnq-200-development','failed-or-mnq-200-development','trend-vwap-mnq-200-development'];
atomic(hypothesesFile,JSON.stringify(hypotheses,null,2)+'\n');
const planFile = path.join(ROOT,'tradingview/overnight-research-plan.json');
const plan = read(planFile);
plan.progress = {updatedAt:new Date().toISOString(),recordedCases:59,completedContinuationCases:29,pendingDeclaredCases:0,completed:'All breadth, NQ comparison robustness and v5 development screens.',next:decision.overnight.next};
atomic(planFile,JSON.stringify(plan,null,2)+'\n');
console.log('Updated comparison and overnight handoff plan.');

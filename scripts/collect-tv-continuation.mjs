import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {ROOT, atomic} from '../src/runtime.mjs';

const dir = path.join(ROOT, 'runs/tradingview-backtests');
const plan = JSON.parse(fs.readFileSync(path.join(ROOT, 'tradingview/continuation-research-plan.json'), 'utf8'));
const sourceFiles = {4:'tradingview/research-monthly-scalps-50k.pine',5:'tradingview/research-overnight-50k-v5.pine',6:'tradingview/research-course-50k-v6.pine',7:'tradingview/research-course-runner-50k-v7.pine',8:'tradingview/research-course-channels-50k-v8.pine',9:'tradingview/research-course-indicators-50k-v9.pine',10:'tradingview/research-course-sma-volatility-50k-v10.pine',11:'tradingview/research-course-stochastic-50k-v11.pine'};
sourceFiles[13] = 'tradingview/research-course-keltner-50k-v13.pine';
sourceFiles[12] = 'tradingview/research-course-staged-50k-v12.pine';
const names = {'Flag Breakout':'flag','Yellow Line':'yellow','Range Scalp':'range-scalp','Opening Range':'opening-range','VWAP Reclaim':'vwap','Gap Fill':'gap','Trend Pullback':'trend','VWAP + Trend':'combined','Opening Range Retest':'or-retest','Failed Opening Range':'failed-or','Trend VWAP Pullback':'trend-vwap','Prior Day Retest':'prior-day-retest','Double Turn Break':'double-turn','Flag Outside OR':'flag-outside-or','Flag Structural Runner':'flag-runner','Donchian Channel':'donchian','RSI ADX Recovery':'rsi-adx','Flag MACD Confirmation':'flag-macd','SMA Volatility Cross':'sma-volatility','Stochastic Divergence':'stochastic-divergence','Flag Staged Confirmation':'flag-staged','Flag Keltner Exit':'flag-keltner'};
const numeric = value => Number(value.replaceAll(',', '').replaceAll('−', '-'));
const collected = [];
for (const c of plan.batch) {
  const evidenceFile = `continuation-${c.id}.txt`;
  const file = path.join(dir, evidenceFile);
  if (!fs.existsSync(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  const version = c.version ?? 4;
  const sourceHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, sourceFiles[version]))).digest('hex');
  if (/Updating report|The report is outdated/.test(text)) throw new Error(`Unfinished evidence: ${c.id}`);
  const read = expression => {
    const match = text.match(expression);
    if (!match) throw new Error(`Missing metric ${expression} in ${c.id}`);
    return match;
  };
  const noTrades = text.includes("This strategy hasn't made any trades with current settings.");
  const pnl = noTrades ? 0 : numeric(read(/Total PnL\r?\n- text: ([+−\-\d,.]+)USD/)[1]);
  const drawdown = noTrades ? 0 : numeric(read(/Max drawdown\r?\n- text: ([\d,.]+)USD/)[1]);
  const tradeMatch = noTrades ? [null,null,'0','0'] : read(/Profitable trades\r?\n- text: ([\d.]+)%\r?\n- text: (\d+)\/(\d+)/);
  const rawProfitFactor = noTrades ? '—' : read(/Profit factor\r?\n- generic: "?([\d.]+|—)"?/)[1];
  const profitFactor = rawProfitFactor === '—' ? null : numeric(rawProfitFactor);
  const weekdays = c.phase === 'Development' ? 10 : c.phase === 'Validation' ? 12 : 22;
  const trades = Number(tradeMatch[3]);
  collected.push({id:`continuation-${c.id}`,version,strategy:names[c.strategy],phase:c.phase,symbol:c.symbol,capital:50000,riskDollars:c.risk,trailingDrawdown:2000,maxMNQ:30,maxNQ:3,weekdays,pnl,drawdown,winRate:noTrades?null:Number(tradeMatch[1]),wins:Number(tradeMatch[2]),trades,profitFactor,averagePerWeekday:pnl/weekdays,tradesPerWeekday:trades/weekdays,exploratory:true,...(c.supplemental?{supplemental:c.supplemental}:{}),barMagnifier:!!c.barMagnifier,...(c.limitFillTicks?{limitFillTicks:c.limitFillTicks}:{}),...(noTrades?{status:'no-trades-unassessable',metricNote:'Native no-trades message; zero P/L and drawdown represent no simulated exposure, not evidence of an edge.'}:{}),...(c.commissionPerSide?{costStress:{commissionPerSide:c.commissionPerSide,slippageTicks:c.slippageTicks,sizing:'Frozen base cost allowance'}}:{}),evidenceFile,engine:'TradingView native Deep Backtesting',referenceLocalSourceSha256:sourceHash,periodFrom:plan.scope.from,periodThrough:plan.scope.through,classification:plan.classification,observedAt:fs.statSync(file).mtime.toISOString()});
}
const existing = JSON.parse(fs.readFileSync(path.join(dir, 'monthly-results.json'), 'utf8'));
const ids = new Set(collected.map(r => r.id));
const combined = [...existing.filter(r => !ids.has(r.id)), ...collected];
atomic(path.join(dir, 'monthly-results.json'), JSON.stringify(combined, null, 2)+'\n');
atomic(path.join(dir, 'continuation-progress.json'), JSON.stringify({updatedAt:new Date().toISOString(),completed:collected.map(r=>r.id.replace('continuation-','')),pending:plan.batch.filter(c=>!ids.has(`continuation-${c.id}`)).map(c=>c.id),classification:plan.classification},null,2)+'\n');
console.log(JSON.stringify(collected.map(({id,pnl,drawdown,trades,profitFactor})=>({id,pnl,drawdown,trades,profitFactor})),null,2));

import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/strategy-template.pine'),'utf8');
code=code.replace('__TITLE__','Nasdaq Lab - Monthly Intraday 50K v3').replace('initial_capital=10000','initial_capital=50000');
code=code.replace('const int MODEL = __MODEL__',`string setup = input.string("Opening Range", "Strategy", options=["Opening Range","Flag Breakout","VWAP Reclaim","Gap Fill","Yellow Line","Trend Pullback","VWAP + Trend"])
int MODEL = setup == "Opening Range" ? 0 : setup == "Flag Breakout" ? 1 : setup == "VWAP Reclaim" ? 2 : setup == "Gap Fill" ? 3 : setup == "Yellow Line" ? 4 : setup == "Trend Pullback" ? 5 : 6
strategy.risk.max_drawdown(2000, strategy.cash)
int maxMicros = input.int(5, "Maximum MNQ contracts", minval=1, maxval=5)
int maxDailyEntries = input.int(8, "Maximum trades per day", minval=1, maxval=12)
int cooldown = input.int(5, "Minimum bars between signals", minval=1, maxval=30)
float dailyLoss = input.float(300, "Daily loss halt ($)", minval=100, maxval=500)
float dailyGoal = input.float(200, "Daily profit target ($), measurement only", minval=100, maxval=500)
var int lastEntryBar = na`);
code=code.replace(/float riskPercent = input.float[^\n]*/, 'float riskCash = input.float(100, "Maximum planned risk per trade ($)", minval=25, maxval=200, step=25)');
code=code.replace(/int startDate = input.time[^\n]*\nint endDate = input.time[^\n]*/,`string phase = input.string("Development", "Research phase", options=["Development","Validation","Full month"])
int startDate = phase == "Validation" ? timestamp("19 Oct 2026 00:00 -0400") : timestamp("03 Oct 2026 00:00 -0400")
int endDate = phase == "Development" ? timestamp("19 Oct 2026 00:00 -0400") : timestamp("04 Nov 2026 00:00 -0500")`);
code=code.replace('input.bool(true, "Show research audit table")','input.bool(false, "Show research audit table")');
code=code.replace('minuteET < 659','minuteET < 929').replace('minuteET >= 659','minuteET >= 929');
code=code.replace('var float dayStartEquity = 10000','var float dayStartEquity = 50000');
code=code.replace('float atr = ta.sma(ta.tr(true), 14)','float atr = ta.sma(ta.tr(true), 14)\nfloat fastEMA = ta.ema(close,9)');
code=code.replace('int filled = strategy.closedtrades + strategy.opentrades',`// Higher-frequency research adaptations: EMA9 pullback plus VWAP/EMA20 trend.
// These are declared lab hypotheses, not additional instructor rules.
if ready and (MODEL == 5 or MODEL == 6)
    bool longTouch = low[1] <= fastEMA[1] or low[2] <= fastEMA[2] or low[3] <= fastEMA[3]
    bool shortTouch = high[1] >= fastEMA[1] or high[2] >= fastEMA[2] or high[3] >= fastEMA[3]
    bool longTrigger = longTouch and close > high[1] and close > fastEMA and close > open and alignment == 1
    bool shortTrigger = shortTouch and close < low[1] and close < fastEMA and close < open and alignment == -1
    direction := longTrigger ? 1 : shortTrigger ? -1 : 0
    if MODEL == 6 and direction == 0
        bool below = false
        for i = 1 to 8
            below := below or (dayKey[i] == dayKey and minuteET[i] >= 570 and close[i] < cashVWAP)
        bool holds = close[1] > cashVWAP and close[2] > cashVWAP and close[3] > cashVWAP
        if below and holds and pullbackHigh-pullbackLow <= 1.5*atr and close > pullbackHigh and alignment == 1
            direction := 1

int filled = strategy.closedtrades + strategy.opentrades`);
code=code.replace('strategy.equity <= dayStartEquity * 0.99','strategy.equity <= dayStartEquity - dailyLoss');
code=code.replace('entriesToday < 4','entriesToday < maxDailyEntries and (na(lastEntryBar) or bar_index-lastEntryBar > cooldown)');
code=code.replace('float budget = strategy.equity*riskPercent/100','float budget = riskCash');
code=code.replace('bool riskFits = unitRisk <= budget',`int quantity = int(math.min(syminfo.root == "MNQ" ? maxMicros : 1, math.floor(budget/unitRisk), math.floor(strategy.equity/margin)))
    bool riskFits = unitRisk <= budget and quantity >= 1`);
code=code.replace('strategy.entry("Entry", direction == 1 ? strategy.long : strategy.short, qty=1)','strategy.entry("Entry", direction == 1 ? strategy.long : strategy.short, qty=quantity)\n        lastEntryBar := bar_index');
code=code.replace('"__LABEL__ | LAB V1"','setup+" | "+phase');
code=code.replace('"NATIVE BACKTEST"','"50K / 2K TRAILING"');
code=code.replace('str.tostring(riskPercent)+"% / 1"','"$"+str.tostring(riskCash)+" / "+str.tostring(syminfo.root == "MNQ" ? maxMicros : 1)');
code=code.replace('"09:30-11:00 ET | $1/side + 1 tick"','"09:30-15:30 ET | $1/side + 1 tick"');
code=code.replace('"Native fills differ from local lab"','"$"+str.tostring(dailyGoal)+"/day is a target, not a promise"');
code=code.replace('// Execution differs from the local lab:', '// Last-month research only; extended hours and contract sizing are new hypotheses.\n// Execution differs from the local lab:');
fs.writeFileSync(path.join(ROOT,'tradingview/research-monthly-50k.pine'),code);
console.log('Generated monthly-only intraday harness with seven declared candidates and capped contract sizing.');

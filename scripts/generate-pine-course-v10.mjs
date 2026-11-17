import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-course-50k-v6.pine'),'utf8');
const replace=(a,b)=>{if(!code.includes(a))throw Error(`Missing anchor ${a}`);code=code.replace(a,b);};
replace('Nasdaq Lab - Course Research 50K v6','Nasdaq Lab - Course SMA Volatility 50K v10');
replace('input.string("Prior Day Retest", "Strategy"','input.string("Flag Outside OR", "Strategy"');
replace('"Double Turn Break","Flag Outside OR"]','"Double Turn Break","Flag Outside OR","SMA Volatility Cross"]');
replace('setup == "Double Turn Break" ? 13 : 14','setup == "Double Turn Break" ? 13 : setup == "Flag Outside OR" ? 14 : 15');
replace('input.string("Development", "Research phase"','input.string("Full month", "Research phase"');
replace('int filled = strategy.closedtrades + strategy.opentrades',`// V10: separately frozen Nasdaq adaptation of course Belinda code.
// Source uses current-chart indicators; its narrative mentions ten hours.
// One-minute use, 30-point risk distances and closed-bar trailing are lab choices.
float smaFastV10 = ta.sma(close,10)
float smaSlowV10 = ta.sma(close,40)
float atrV10 = ta.atr(20)
bool crossUpV10 = smaFastV10[1] < smaSlowV10[1] and smaFastV10 >= smaSlowV10
bool crossDownV10 = smaFastV10[1] > smaSlowV10[1] and smaFastV10 <= smaSlowV10
bool completeV10 = true
for i = 0 to 39
    if na(time[i+1]) or time[i]-time[i+1] != 60000
        completeV10 := false
if MODEL == 15 and ready and completeV10 and atrV10 > atrV10[10]
    direction := crossUpV10 ? 1 : crossDownV10 ? -1 : 0
    longStop := math.floor((close-30.0)/tick)*tick
    shortStop := math.ceil((close+30.0)/tick)*tick

int filled = strategy.closedtrades + strategy.opentrades`);
replace('if riskFits and marginFits and (target-expectedEntry)*direction > 0','if riskFits and marginFits and (MODEL == 15 or (target-expectedEntry)*direction > 0)');
replace('activeTarget := direction == 1 ? math.floor(target/tick)*tick : math.ceil(target/tick)*tick','activeTarget := MODEL == 15 ? na : direction == 1 ? math.floor(target/tick)*tick : math.ceil(target/tick)*tick');
replace('plot(cash ? cashVWAP : na',`// Stops only tighten after completed bars; new stops apply prospectively.
// Keep common immediate daily/session/date flattening ahead of management.
if MODEL == 15 and barstate.isconfirmed and strategy.position_size != 0 and not dailyHalt and minuteET < 929 and inDates and not newDay
    if strategy.position_size > 0
        if close-strategy.position_avg_price > 30.0
            activeStop := math.max(activeStop,math.floor((close-30.0)/tick)*tick)
        if crossDownV10
            strategy.close("Entry",comment="SMA reversal")
    else
        if strategy.position_avg_price-close > 30.0
            activeStop := math.min(activeStop,math.ceil((close+30.0)/tick)*tick)
        if crossUpV10
            strategy.close("Entry",comment="SMA reversal")
    strategy.exit("Bracket","Entry",stop=activeStop)

plot(MODEL == 15 ? smaFastV10 : na,"SMA10 course experiment",color=color.blue)
plot(MODEL == 15 ? smaSlowV10 : na,"SMA40 course experiment",color=color.purple)
plot(cash ? cashVWAP : na`);
const out=path.join(ROOT,'tradingview/research-course-sma-volatility-50k-v10.pine');
if(fs.existsSync(out))throw Error('Refusing to overwrite frozen v10');
fs.writeFileSync(out,code);
console.log(JSON.stringify({file:out,lines:code.split('\n').length,sha256:crypto.createHash('sha256').update(code).digest('hex')}));

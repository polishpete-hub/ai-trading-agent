import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-monthly-50k.pine'),'utf8');
function replace(from,to){if(!code.includes(from))throw Error(`Missing source anchor: ${from}`);code=code.replace(from,to);}
replace('Nasdaq Lab - Monthly Intraday 50K v3','Nasdaq Lab - Monthly Scalps 50K v4');
replace('input.string("Opening Range", "Strategy"','input.string("Flag Breakout", "Strategy"');
replace('"Trend Pullback","VWAP + Trend"]','"Trend Pullback","VWAP + Trend","Range Scalp","VWAP Snapback"]');
replace('setup == "Trend Pullback" ? 5 : 6','setup == "Trend Pullback" ? 5 : setup == "VWAP + Trend" ? 6 : setup == "Range Scalp" ? 7 : 8');
replace('int maxMicros = input.int(5, "Maximum MNQ contracts", minval=1, maxval=5)','int maxMicros = input.int(30, "Maximum MNQ contracts", minval=1, maxval=30)\nint maxMinis = input.int(3, "Maximum NQ contracts", minval=1, maxval=3)');
replace('input.float(100, "Maximum planned risk per trade ($)"','input.float(200, "Maximum planned risk per trade ($)"');
replace('input.string("Development", "Research phase"','input.string("Full month", "Research phase"');
code=code.replaceAll('? maxMicros : 1','? maxMicros : maxMinis');
replace('float longStop = ta.lowest(low, 3) - tick','float structuralLow = ta.lowest(low, 3)\nfloat structuralHigh = ta.highest(high, 3)\nbool isScalp = MODEL >= 7\nfloat longStop = (isScalp ? low : structuralLow) - tick');
replace('float shortStop = ta.highest(high, 3) + tick','float shortStop = (isScalp ? high : structuralHigh) + tick');
replace('int filled = strategy.closedtrades + strategy.opentrades',`// New lab scalp hypotheses, predeclared before their results are viewed.
// Entry only on confirmed bars; one-bar structural stop; 1.25R bracket.
// Range scalp: break the previous three-bar range in the VWAP/EMA trend.
// Snapback: reverse a prior 0.8 ATR VWAP deviation with 1.25R room to VWAP.
if ready and isScalp and minuteET >= 575
    if MODEL == 7
        bool compressed = pullbackHigh-pullbackLow <= 1.5*atr
        bool longBreak = compressed and alignment == 1 and close > pullbackHigh and close > open
        bool shortBreak = compressed and alignment == -1 and close < pullbackLow and close < open
        direction := longBreak ? 1 : shortBreak ? -1 : 0
    else
        bool priorCash = dayKey[1] == dayKey and minuteET[1] >= 570
        bool longReversal = priorCash and close[1] < cashVWAP[1]-0.8*atr[1] and close > high[1] and close > open and cashVWAP-close >= 1.25*(close-longStop)
        bool shortReversal = priorCash and close[1] > cashVWAP[1]+0.8*atr[1] and close < low[1] and close < open and close-cashVWAP >= 1.25*(shortStop-close)
        direction := longReversal ? 1 : shortReversal ? -1 : 0
// A five-bar holding limit uses an actual filled entry, not the signal bar.
if isScalp and strategy.position_size != 0 and bar_index-strategy.opentrades.entry_bar_index(0) >= 4
    strategy.cancel_all()
    strategy.close_all(comment="Scalp five-bar exit", immediately=true)

int filled = strategy.closedtrades + strategy.opentrades`);
replace('bar_index-lastEntryBar > cooldown','bar_index-lastEntryBar > (isScalp ? 2 : cooldown)');
replace('math.abs(close-stop) * 2 : target','math.abs(close-stop) * (isScalp ? 1.25 : 2) : target');
replace('// Last-month research only; extended hours and contract sizing are new hypotheses.','// Current research: $200 planned risk, up to 30 MNQ or 3 NQ. Caps are not forced sizes.\n// Last-month research only; scalps and extended hours are lab hypotheses.');
fs.writeFileSync(path.join(ROOT,'tradingview/research-monthly-scalps-50k.pine'),code);
console.log('Generated v4: $200 risk, 30 MNQ / 3 NQ caps, two five-bar scalp hypotheses.');

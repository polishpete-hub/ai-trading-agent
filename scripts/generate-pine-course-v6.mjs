import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {ROOT,atomic} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-overnight-50k-v5.pine'),'utf8');
function replace(from,to){if(!code.includes(from))throw Error(`Missing anchor: ${from}`);code=code.replace(from,to);}
replace('Nasdaq Lab - Overnight Research 50K v5','Nasdaq Lab - Course Research 50K v6');
replace('input.string("Opening Range Retest", "Strategy"','input.string("Prior Day Retest", "Strategy"');
replace('"Failed Opening Range","Trend VWAP Pullback"]','"Failed Opening Range","Trend VWAP Pullback","Prior Day Retest","Double Turn Break","Flag Outside OR"]');
replace('setup == "Failed Opening Range" ? 10 : 11','setup == "Failed Opening Range" ? 10 : setup == "Trend VWAP Pullback" ? 11 : setup == "Prior Day Retest" ? 12 : setup == "Double Turn Break" ? 13 : 14');
replace('else if MODEL == 1\n','else if MODEL == 1 or MODEL == 14\n');
replace('int filled = strategy.closedtrades + strategy.opentrades',`// V6 course-derived hypotheses. All added numbers are lab assumptions.
// A prior cash range is usable only after all 390 consecutive cash bars exist.
var float dayHighV6 = na
var float dayLowV6 = na
var int dayBarsV6 = 0
var bool dayCompleteV6 = true
var float priorHighV6 = na
var float priorLowV6 = na
var int priorRangeTimeV6 = na
var int priorUpBreakV6 = na
var int priorDownBreakV6 = na
var float priorRetestLowV6 = na
var float priorRetestHighV6 = na
float pivotLowV6 = ta.pivotlow(low,2,2)
float pivotHighV6 = ta.pivothigh(high,2,2)
var float lastLowV6 = na
var float lastHighV6 = na
var int lastLowBarV6 = na
var int lastHighBarV6 = na
var float longNeckV6 = na
var float shortNeckV6 = na
var float longBaseV6 = na
var float shortBaseV6 = na
var int longConfirmV6 = na
var int shortConfirmV6 = na
if newDay
    dayHighV6 := na
    dayLowV6 := na
    dayBarsV6 := 0
    dayCompleteV6 := true
    priorUpBreakV6 := na
    priorDownBreakV6 := na
    priorRetestLowV6 := na
    priorRetestHighV6 := na
    lastLowV6 := na
    lastHighV6 := na
    lastLowBarV6 := na
    lastHighBarV6 := na
    longNeckV6 := na
    shortNeckV6 := na
    longConfirmV6 := na
    shortConfirmV6 := na
if cash
    dayCompleteV6 := dayCompleteV6 and minuteET == 570+dayBarsV6
    dayBarsV6 += 1
    dayHighV6 := na(dayHighV6) ? high : math.max(dayHighV6,high)
    dayLowV6 := na(dayLowV6) ? low : math.min(dayLowV6,low)
if minuteET == 959 and dayCompleteV6 and dayBarsV6 == 390
    priorHighV6 := dayHighV6
    priorLowV6 := dayLowV6
    priorRangeTimeV6 := time
bool priorRangeKnownV6 = not na(priorRangeTimeV6) and time-priorRangeTimeV6 < 4*86400000 and minuteET < 959
if MODEL == 12 and cash and priorRangeKnownV6
    if close > priorHighV6 and close[1] <= priorHighV6
        priorUpBreakV6 := bar_index
        priorRetestLowV6 := low
    if close < priorLowV6 and close[1] >= priorLowV6
        priorDownBreakV6 := bar_index
        priorRetestHighV6 := high
    if not na(priorUpBreakV6)
        priorRetestLowV6 := math.min(priorRetestLowV6,low)
        if bar_index-priorUpBreakV6 > 5 or close < priorHighV6-0.25*atr
            priorUpBreakV6 := na
    if not na(priorDownBreakV6)
        priorRetestHighV6 := math.max(priorRetestHighV6,high)
        if bar_index-priorDownBreakV6 > 5 or close > priorLowV6+0.25*atr
            priorDownBreakV6 := na
    if ready and minuteET >= 575 and minuteET < 870
        bool buyV6 = not na(priorUpBreakV6) and bar_index > priorUpBreakV6 and low <= priorHighV6+0.15*atr and close > priorHighV6 and close > high[1] and close > open and alignment == 1 and not submittedLongToday
        bool sellV6 = not na(priorDownBreakV6) and bar_index > priorDownBreakV6 and high >= priorLowV6-0.15*atr and close < priorLowV6 and close < low[1] and close < open and alignment == -1 and not submittedShortToday
        direction := buyV6 ? 1 : sellV6 ? -1 : 0
        longStop := priorRetestLowV6-tick
        shortStop := priorRetestHighV6+tick
if MODEL == 13 and cash and dayKey[4] == dayKey and minuteET[4] >= 570
    if not na(pivotLowV6)
        int separation = bar_index-2-lastLowBarV6
        if not na(lastLowBarV6) and separation >= 6 and separation <= 40 and math.abs(pivotLowV6-lastLowV6) <= 0.35*atr
            float neckline = high[3]
            for i = 3 to separation+1
                neckline := math.max(neckline,high[i])
            if neckline-math.max(pivotLowV6,lastLowV6) >= atr
                longNeckV6 := neckline
                longBaseV6 := math.min(pivotLowV6,lastLowV6)
                longConfirmV6 := bar_index
        lastLowV6 := pivotLowV6
        lastLowBarV6 := bar_index-2
    if not na(pivotHighV6)
        int separation = bar_index-2-lastHighBarV6
        if not na(lastHighBarV6) and separation >= 6 and separation <= 40 and math.abs(pivotHighV6-lastHighV6) <= 0.35*atr
            float neckline = low[3]
            for i = 3 to separation+1
                neckline := math.min(neckline,low[i])
            if math.min(pivotHighV6,lastHighV6)-neckline >= atr
                shortNeckV6 := neckline
                shortBaseV6 := math.max(pivotHighV6,lastHighV6)
                shortConfirmV6 := bar_index
        lastHighV6 := pivotHighV6
        lastHighBarV6 := bar_index-2
    if not na(longNeckV6) and (bar_index-longConfirmV6 > 20 or low < longBaseV6-tick)
        longNeckV6 := na
    if not na(shortNeckV6) and (bar_index-shortConfirmV6 > 20 or high > shortBaseV6+tick)
        shortNeckV6 := na
    if ready and minuteET >= 585 and minuteET < 870
        bool buyV6 = not na(longNeckV6) and bar_index > longConfirmV6 and close > longNeckV6 and close[1] <= longNeckV6 and close > open and close > cashVWAP
        bool sellV6 = not na(shortNeckV6) and bar_index > shortConfirmV6 and close < shortNeckV6 and close[1] >= shortNeckV6 and close < open and close < cashVWAP
        direction := buyV6 ? 1 : sellV6 ? -1 : 0
        if direction == 1
            longStop := longBaseV6-tick
            longNeckV6 := na
        if direction == -1
            shortStop := shortBaseV6+tick
            shortNeckV6 := na
if MODEL == 14 and (not completeOR or (direction == 1 and close <= rangeHigh) or (direction == -1 and close >= rangeLow))
    direction := 0

int filled = strategy.closedtrades + strategy.opentrades`);
replace('if MODEL == 9 or MODEL == 10\n            submittedLongToday','if MODEL == 9 or MODEL == 10 or MODEL == 12\n            submittedLongToday');
atomic(path.join(ROOT,'tradingview/research-course-50k-v6.pine'),code);
console.log(`Generated v6 ${code.split('\n').length} lines; SHA256 ${crypto.createHash('sha256').update(code).digest('hex')}`);

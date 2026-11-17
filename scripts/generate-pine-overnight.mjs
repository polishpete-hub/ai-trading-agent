import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-monthly-scalps-50k.pine'),'utf8');
function replace(from,to){if(!code.includes(from))throw Error(`Missing source anchor: ${from}`);code=code.replace(from,to);}
replace('Nasdaq Lab - Monthly Scalps 50K v4','Nasdaq Lab - Overnight Research 50K v5');
replace('input.string("Flag Breakout", "Strategy"','input.string("Opening Range Retest", "Strategy"');
replace('"Range Scalp","VWAP Snapback"]','"Range Scalp","VWAP Snapback","Opening Range Retest","Failed Opening Range","Trend VWAP Pullback"]');
replace('setup == "Range Scalp" ? 7 : 8','setup == "Range Scalp" ? 7 : setup == "VWAP Snapback" ? 8 : setup == "Opening Range Retest" ? 9 : setup == "Failed Opening Range" ? 10 : 11');
replace('input.string("Full month", "Research phase"','input.string("Development", "Research phase"');
replace('bool isScalp = MODEL >= 7','bool isScalp = MODEL >= 7 and MODEL <= 8');
replace('int filled = strategy.closedtrades + strategy.opentrades',`// V5 hypotheses frozen in overnight-v5-hypotheses.json before testing.
var int upperBreakBar = na
var int lowerBreakBar = na
var float failedHigh = na
var float failedLow = na
var bool submittedLongToday = false
var bool submittedShortToday = false
if newDay
    upperBreakBar := na
    lowerBreakBar := na
    failedHigh := na
    failedLow := na
    submittedLongToday := false
    submittedShortToday := false
bool completeOR = rangeBars == 15 and completeRangeSequence and minuteET >= 585
if completeOR and (MODEL == 9 or MODEL == 10)
    if close > rangeHigh and close[1] <= rangeHigh
        upperBreakBar := bar_index
        failedHigh := high
    if close < rangeLow and close[1] >= rangeLow
        lowerBreakBar := bar_index
        failedLow := low
    if not na(upperBreakBar)
        failedHigh := math.max(failedHigh,high)
    if not na(lowerBreakBar)
        failedLow := math.min(failedLow,low)
    if MODEL == 9
        if not na(upperBreakBar) and (bar_index-upperBreakBar > 20 or close < rangeHigh-0.5*atr)
            upperBreakBar := na
        if not na(lowerBreakBar) and (bar_index-lowerBreakBar > 20 or close > rangeLow+0.5*atr)
            lowerBreakBar := na
if ready and completeOR and minuteET < 690 and MODEL == 9
    bool longRetest = not na(upperBreakBar) and bar_index > upperBreakBar and bar_index-upperBreakBar <= 20 and low <= rangeHigh+0.15*atr and close > rangeHigh and close > high[1] and close > open and alignment == 1
    bool shortRetest = not na(lowerBreakBar) and bar_index > lowerBreakBar and bar_index-lowerBreakBar <= 20 and high >= rangeLow-0.15*atr and close < rangeLow and close < low[1] and close < open and alignment == -1
    direction := longRetest ? 1 : shortRetest ? -1 : 0
if ready and completeOR and minuteET < 690 and MODEL == 10
    float midpoint = (rangeHigh+rangeLow)/2
    bool flatTrend = math.abs(trendEMA-priorEMA) <= 0.15*atr
    float failureLongStop = not na(failedLow) ? math.min(structuralLow,failedLow)-tick : longStop
    float failureShortStop = not na(failedHigh) ? math.max(structuralHigh,failedHigh)+tick : shortStop
    bool longFailure = not na(lowerBreakBar) and bar_index > lowerBreakBar and bar_index-lowerBreakBar <= 3 and close >= rangeLow+tick and close < midpoint and close > open and flatTrend and midpoint-close >= 1.5*(close-failureLongStop)
    bool shortFailure = not na(upperBreakBar) and bar_index > upperBreakBar and bar_index-upperBreakBar <= 3 and close <= rangeHigh-tick and close > midpoint and close < open and flatTrend and close-midpoint >= 1.5*(failureShortStop-close)
    direction := longFailure ? 1 : shortFailure ? -1 : 0
    if direction != 0
        longStop := failureLongStop
        shortStop := failureShortStop
        target := midpoint
if ready and minuteET >= 585 and minuteET < 870 and MODEL == 11
    float impulse = close[4]-open[11]
    bool longTouch = false
    bool shortTouch = false
    for i = 1 to 3
        bool priorCash = dayKey[i] == dayKey and minuteET[i] >= 570
        longTouch := longTouch or (priorCash and low[i] <= cashVWAP[i]+0.15*atr[i] and low[i] >= cashVWAP[i]-0.5*atr[i])
        shortTouch := shortTouch or (priorCash and high[i] >= cashVWAP[i]-0.15*atr[i] and high[i] <= cashVWAP[i]+0.5*atr[i])
    bool longPullback = impulse >= 2*atr and alignment == 1 and longTouch and close > high[1] and close > open and close-cashVWAP <= 1.5*atr
    bool shortPullback = impulse <= -2*atr and alignment == -1 and shortTouch and close < low[1] and close < open and cashVWAP-close <= 1.5*atr
    direction := longPullback ? 1 : shortPullback ? -1 : 0
if (MODEL == 9 or MODEL == 10) and ((direction == 1 and submittedLongToday) or (direction == -1 and submittedShortToday))
    direction := 0

int filled = strategy.closedtrades + strategy.opentrades`);
replace('        submitted += 1','        submitted += 1\n        if MODEL == 9 or MODEL == 10\n            submittedLongToday := submittedLongToday or direction == 1\n            submittedShortToday := submittedShortToday or direction == -1');
code=code.replaceAll('MODEL == 0 and rangeBars == 15','(MODEL == 0 or MODEL == 9 or MODEL == 10) and rangeBars == 15');
fs.writeFileSync(path.join(ROOT,'tradingview/research-overnight-50k-v5.pine'),code);
console.log('Generated v5 with three predeclared hypotheses; original v4 unchanged.');

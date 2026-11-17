import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {ROOT,atomic} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-course-50k-v6.pine'),'utf8');
const replace=(a,b)=>{if(!code.includes(a))throw Error(`Missing anchor ${a}`);code=code.replace(a,b);};
replace('Nasdaq Lab - Course Research 50K v6','Nasdaq Lab - Course Indicators 50K v9');
replace('input.string("Prior Day Retest", "Strategy"','input.string("RSI ADX Recovery", "Strategy"');
replace('"Double Turn Break","Flag Outside OR"]','"Double Turn Break","Flag Outside OR","RSI ADX Recovery","Flag MACD Confirmation"]');
replace('setup == "Double Turn Break" ? 13 : 14','setup == "Double Turn Break" ? 13 : setup == "Flag Outside OR" ? 14 : setup == "RSI ADX Recovery" ? 15 : 16');
replace('MODEL == 1 or MODEL == 14','MODEL == 1 or MODEL == 14 or MODEL == 16');
replace('if MODEL == 14 and (not completeOR','if (MODEL == 14 or MODEL == 16) and (not completeOR');
replace('int filled = strategy.closedtrades + strategy.opentrades',`// V9 indicator experiments. These are lab adaptations, not endorsed course rules.
// SML explicitly cautions against fast intraday ADX/MACD/RSI-only trading.
float recoveryRSI = ta.rsi(close,14)
[positiveDI,negativeDI,recoveryADX] = ta.dmi(14,14)
[macdLine,macdSignal,macdHistogram] = ta.macd(close,12,26,9)
bool rsiLongCross = ta.crossover(recoveryRSI,30)
bool rsiShortCross = ta.crossunder(recoveryRSI,70)
if MODEL == 15 and ready and minuteET >= 585 and not na(recoveryADX)
    bool longRecovery = recoveryADX < 25 and rsiLongCross and close > high[1] and close > open
    bool shortRecovery = recoveryADX < 25 and rsiShortCross and close < low[1] and close < open
    direction := longRecovery ? 1 : shortRecovery ? -1 : 0
// Keep all v6 flag rules. This is one dependent confirmation experiment.
if MODEL == 16 and ((direction == 1 and not (macdLine > 0 and macdLine > macdSignal)) or (direction == -1 and not (macdLine < 0 and macdLine < macdSignal)))
    direction := 0

int filled = strategy.closedtrades + strategy.opentrades`);
const out=path.join(ROOT,'tradingview/research-course-indicators-50k-v9.pine');
if(fs.existsSync(out))throw Error('Refusing to overwrite frozen v9 source');
atomic(out,code);
console.log(JSON.stringify({lines:code.split('\n').length,sha256:crypto.createHash('sha256').update(code).digest('hex')}));

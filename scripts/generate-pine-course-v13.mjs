import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-course-50k-v6.pine'),'utf8');
const replace=(a,b)=>{if(!code.includes(a))throw Error(`Missing anchor ${a}`);code=code.replace(a,b);};
replace('Nasdaq Lab - Course Research 50K v6','Nasdaq Lab - Course Keltner Exit 50K v13');
replace('input.string("Prior Day Retest", "Strategy"','input.string("Flag Outside OR", "Strategy"');
replace('"Double Turn Break","Flag Outside OR"]','"Double Turn Break","Flag Outside OR","Flag Keltner Exit"]');
replace('setup == "Double Turn Break" ? 13 : 14','setup == "Double Turn Break" ? 13 : setup == "Flag Outside OR" ? 14 : 15');
replace('input.string("Development", "Research phase"','input.string("Full month", "Research phase"');
replace('else if MODEL == 1 or MODEL == 14','else if MODEL == 1 or MODEL == 14 or MODEL == 15');
replace('if MODEL == 14 and (not completeOR','if (MODEL == 14 or MODEL == 15) and (not completeOR');
replace('int filled = strategy.closedtrades + strategy.opentrades',`// V13: course-linked adaptive Keltner exit; closed-bar Nasdaq lab adaptation.
// Use the previous completed band, not a boundary fitted to this bar's range.
// SMA true range is an explicit finite-lookback choice; no exact iATR equivalence claimed.
float keltnerMiddleV13 = ta.sma(close,15)
float keltnerWidthV13 = 3.0*ta.sma(ta.tr(true),15)
float keltnerUpperV13 = (keltnerMiddleV13+keltnerWidthV13)[1]
float keltnerLowerV13 = (keltnerMiddleV13-keltnerWidthV13)[1]
var int lowerSideV13 = 0
var int upperSideV13 = 0
int nextLowerSideV13 = close > keltnerLowerV13 ? 1 : close < keltnerLowerV13 ? -1 : lowerSideV13
int nextUpperSideV13 = close > keltnerUpperV13 ? 1 : close < keltnerUpperV13 ? -1 : upperSideV13
bool keltnerLongExitV13 = lowerSideV13 == 1 and nextLowerSideV13 == -1
bool keltnerShortExitV13 = upperSideV13 == -1 and nextUpperSideV13 == 1
lowerSideV13 := nextLowerSideV13
upperSideV13 := nextUpperSideV13
// The original structural hard stop and 2R target remain resting until the close fills.
// Next-tick market execution, not hidden every-tick Bid/Ask execution from the course.
if MODEL == 15 and barstate.isconfirmed and inDates and entryWindow and not dailyHalt and strategy.position_size != 0
    if (strategy.position_size > 0 and keltnerLongExitV13) or (strategy.position_size < 0 and keltnerShortExitV13)
        strategy.close("Entry",comment="Keltner closed-bar cross")

int filled = strategy.closedtrades + strategy.opentrades`);
replace('plot(cash ? cashVWAP : na',`plot(MODEL == 15 and cash ? keltnerUpperV13 : na,"Prior Keltner upper15x3",color=color.purple)
plot(MODEL == 15 and cash ? keltnerLowerV13 : na,"Prior Keltner lower15x3",color=color.purple)
plot(cash ? cashVWAP : na`);
const out=path.join(ROOT,'tradingview/research-course-keltner-50k-v13.pine');
if(fs.existsSync(out))throw Error('Refusing to overwrite frozen v13');
fs.writeFileSync(out,code);
console.log(JSON.stringify({file:out,lines:code.split('\n').length,sha256:crypto.createHash('sha256').update(code).digest('hex')}));

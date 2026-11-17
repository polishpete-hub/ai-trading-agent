import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {ROOT,atomic} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-course-runner-50k-v7.pine'),'utf8');
const replace=(a,b)=>{if(!code.includes(a))throw Error(`Missing anchor ${a}`);code=code.replace(a,b);};
replace('Nasdaq Lab - Course Runner 50K v7','Nasdaq Lab - Course Channels 50K v8');
replace('input.string("Flag Structural Runner", "Strategy"','input.string("Donchian Channel", "Strategy"');
replace('"Flag Outside OR","Flag Structural Runner"]','"Flag Outside OR","Flag Structural Runner","Donchian Channel"]');
replace('setup == "Flag Outside OR" ? 14 : 15','setup == "Flag Outside OR" ? 14 : setup == "Flag Structural Runner" ? 15 : 16');
replace('int filled = strategy.closedtrades + strategy.opentrades',`// Course-linked channel mechanism; one-minute futures adaptation, no pyramiding.
// Bands exclude the signal candle. ATR is Wilder's 20-period series.
float channelHigh20 = ta.highest(high[1],20)
float channelLow20 = ta.lowest(low[1],20)
float channelHigh10 = ta.highest(high[1],10)
float channelLow10 = ta.lowest(low[1],10)
float channelATR20 = ta.atr(20)
bool channelLongCross = ta.crossover(close,channelHigh20)
bool channelShortCross = ta.crossunder(close,channelLow20)
bool channelContinuous = bar_index >= 21
for i = 0 to 19
    if na(time[i+1]) or time[i]-time[i+1] != 60000
        channelContinuous := false
if MODEL == 16 and ready and channelContinuous and channelATR20 > 0
    direction := channelLongCross ? 1 : channelShortCross ? -1 : 0
    longStop := math.floor((close-2*channelATR20)/tick)*tick
    shortStop := math.ceil((close+2*channelATR20)/tick)*tick

int filled = strategy.closedtrades + strategy.opentrades`);
replace('bool signal = barstate.isconfirmed',`// Close confirmation exits execute on the next available tick. The original
// protective stop stays active while a channel market exit is pending.
if MODEL == 16 and strategy.position_size != 0 and barstate.isconfirmed and inDates and entryWindow and not dailyHalt and channelContinuous
    if (strategy.position_size > 0 and close < channelLow10) or (strategy.position_size < 0 and close > channelHigh10)
        strategy.close("Entry",comment="Opposite 10-bar channel")

bool signal = barstate.isconfirmed`);
replace('        else\n            strategy.exit("Bracket", "Entry", stop=activeStop, limit=activeTarget)',`        else if MODEL == 16
            activeTarget := na
            strategy.exit("Bracket", "Entry", stop=activeStop)
        else
            strategy.exit("Bracket", "Entry", stop=activeStop, limit=activeTarget)`);
const out=path.join(ROOT,'tradingview/research-course-channels-50k-v8.pine');
if(fs.existsSync(out))throw Error('Refusing to overwrite frozen v8 source');
atomic(out,code);
console.log(JSON.stringify({lines:code.split('\n').length,sha256:crypto.createHash('sha256').update(code).digest('hex')}));

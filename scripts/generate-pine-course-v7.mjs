import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {ROOT,atomic} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-course-50k-v6.pine'),'utf8');
const replace=(a,b)=>{if(!code.includes(a))throw Error(`Missing anchor ${a}`);code=code.replace(a,b);};
replace('Nasdaq Lab - Course Research 50K v6','Nasdaq Lab - Course Runner 50K v7');
replace('input.string("Prior Day Retest", "Strategy"','input.string("Flag Structural Runner", "Strategy"');
replace('"Double Turn Break","Flag Outside OR"]','"Double Turn Break","Flag Outside OR","Flag Structural Runner"]');
replace('setup == "Double Turn Break" ? 13 : 14','setup == "Double Turn Break" ? 13 : setup == "Flag Outside OR" ? 14 : 15');
replace('else if MODEL == 1 or MODEL == 14','else if MODEL == 1 or MODEL == 14 or MODEL == 15');
replace('if MODEL == 14 and (not completeOR','if (MODEL == 14 or MODEL == 15) and (not completeOR');
replace('var float activeTarget = na',`var float activeTarget = na
var float runnerInitialStop = na
var bool runnerArmed = false
// A stop learned at this bar's close applies prospectively, never earlier in it.
if strategy.position_size == 0
    runnerArmed := false
if MODEL == 15 and strategy.position_size != 0 and barstate.isconfirmed and inDates and entryWindow and not dailyHalt
    int runnerDirection = strategy.position_size > 0 ? 1 : -1
    float filledEntry = strategy.position_avg_price
    float initialR = math.abs(filledEntry-runnerInitialStop)
    if initialR > 0 and (close-filledEntry)*runnerDirection >= initialR
        runnerArmed := true
    if runnerArmed
        float structureStop = runnerDirection == 1 ? structuralLow-tick : structuralHigh+tick
        activeStop := runnerDirection == 1 ? math.max(activeStop,filledEntry,structureStop) : math.min(activeStop,filledEntry,structureStop)
        strategy.exit("Bracket","Entry",stop=activeStop)
`);
replace('strategy.exit("Bracket", "Entry", stop=activeStop, limit=activeTarget)',`if MODEL == 15
            runnerInitialStop := activeStop
            runnerArmed := false
            activeTarget := na
            strategy.exit("Bracket", "Entry", stop=activeStop)
        else
            strategy.exit("Bracket", "Entry", stop=activeStop, limit=activeTarget)`);
atomic(path.join(ROOT,'tradingview/research-course-runner-50k-v7.pine'),code);
console.log(JSON.stringify({lines:code.split('\n').length,sha256:crypto.createHash('sha256').update(code).digest('hex')}));

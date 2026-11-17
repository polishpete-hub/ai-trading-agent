import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
let code=fs.readFileSync(path.join(ROOT,'tradingview/research-course-50k-v6.pine'),'utf8');
const replace=(a,b)=>{if(!code.includes(a))throw Error(`Missing anchor ${a}`);code=code.replace(a,b);};
replace('Nasdaq Lab - Course Research 50K v6','Nasdaq Lab - Course Staged Flag 50K v12');
replace('pyramiding=0','pyramiding=2');
replace('input.string("Prior Day Retest", "Strategy"','input.string("Flag Outside OR", "Strategy"');
replace('"Double Turn Break","Flag Outside OR"]','"Double Turn Break","Flag Outside OR","Flag Staged Confirmation"]');
replace('setup == "Double Turn Break" ? 13 : 14','setup == "Double Turn Break" ? 13 : setup == "Flag Outside OR" ? 14 : 15');
replace('input.string("Development", "Research phase"','input.string("Full month", "Research phase"');
replace('else if MODEL == 1 or MODEL == 14','else if MODEL == 1 or MODEL == 14 or MODEL == 15');
replace('if MODEL == 14 and (not completeOR','if (MODEL == 14 or MODEL == 15) and (not completeOR');
replace('bool signal = barstate.isconfirmed',`// V12: source half-size/add-to-winner principle; exact confirmation is a lab proxy.
var int intendedQuantityV12 = 0
var float confirmationPriceV12 = na
var bool addedV12 = false
if strategy.position_size == 0
    intendedQuantityV12 := 0
    confirmationPriceV12 := na
    addedV12 := false
bool signal = barstate.isconfirmed`);
replace('strategy.entry("Entry", direction == 1 ? strategy.long : strategy.short, qty=quantity)',`int initialQuantity = MODEL == 15 ? math.max(1,int(math.floor(quantity/2.0))) : quantity
        if MODEL == 15
            intendedQuantityV12 := quantity
            confirmationPriceV12 := direction == 1 ? high : low
        strategy.entry("Entry", direction == 1 ? strategy.long : strategy.short, qty=initialQuantity)`);
replace('plot(cash ? cashVWAP : na',`// One additional leg at most. No unrealized-profit funding or stop widening.
// Every leg has a bracket placed on its submission bar and counts toward eight entries.
if MODEL == 15 and barstate.isconfirmed and inDates and entryWindow and ready and completeOR and strategy.position_size != 0 and strategy.opentrades == 1 and not addedV12 and not dailyHalt and not exitedThisBar and entriesToday < maxDailyEntries and not newDay and bar_index-lastEntryBar > cooldown
    int d = strategy.position_size > 0 ? 1 : -1
    bool confirms = alignment == d and (close-confirmationPriceV12)*d > 0 and (close-strategy.position_avg_price)*d > 0 and (d == 1 ? close > rangeHigh : close < rangeLow)
    float expectedAdd = close+d*tick
    float currentQuantity = math.abs(strategy.position_size)
    float existingRisk = currentQuantity*((math.abs(strategy.position_avg_price-activeStop)+2*tick)*syminfo.pointvalue+2)
    float addUnitRisk = (math.abs(expectedAdd-activeStop)+2*tick)*syminfo.pointvalue+2
    float addMargin = expectedAdd*syminfo.pointvalue/20
    int cap = syminfo.root == "MNQ" ? maxMicros : maxMinis
    int addQuantity = int(math.max(0,math.min(intendedQuantityV12-currentQuantity,cap-currentQuantity,math.floor((riskCash-existingRisk)/addUnitRisk),math.floor(strategy.equity/addMargin)-currentQuantity)))
    float combinedRisk = existingRisk+addQuantity*addUnitRisk
    if confirms and addQuantity >= 1 and combinedRisk <= riskCash and (activeTarget-expectedAdd)*d > 0 and (expectedAdd-activeStop)*d > 0
        strategy.entry("Add",d == 1 ? strategy.long : strategy.short,qty=addQuantity,comment="Add planned $"+str.tostring(combinedRisk,"#.00"))
        strategy.exit("Add bracket","Add",stop=activeStop,limit=activeTarget)
        addedV12 := true
        lastEntryBar := bar_index
        submitted += 1

plot(cash ? cashVWAP : na`);
const out=path.join(ROOT,'tradingview/research-course-staged-50k-v12.pine');
if(fs.existsSync(out))throw Error('Refusing to overwrite frozen v12');
fs.writeFileSync(out,code);
console.log(JSON.stringify({file:out,lines:code.split('\n').length,sha256:crypto.createHash('sha256').update(code).digest('hex')}));

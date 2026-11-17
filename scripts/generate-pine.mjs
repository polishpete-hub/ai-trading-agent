import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/runtime.mjs';
const variants=[['opf-opening-range','Opening Range'],['opf-flag','Flag Breakout'],['opf-vwap-reclaim','VWAP Reclaim'],['opf-gap-fill','Gap Fill'],['opf-yellow-line','Yellow Line']];
const template=fs.readFileSync(path.join(ROOT,'tradingview/strategy-template.pine'),'utf8');
for(const [index,[id,label]] of variants.entries()){
  const code=template.replaceAll('__TITLE__',`Nasdaq Lab - ${label} v1`).replaceAll('__MODEL__',String(index)).replaceAll('__LABEL__',label);
  fs.writeFileSync(path.join(ROOT,'tradingview',id+'.pine'),code);
}
console.log('Generated five independent Pine v6 strategies. Compile and verify in TradingView.');

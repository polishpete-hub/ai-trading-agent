import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/runtime.mjs';
let code=fs.readFileSync(path.join(ROOT,'tradingview/strategy-template.pine'),'utf8');
code=code.replace('__TITLE__','Nasdaq Lab - 50K 2K Research v2').replace('initial_capital=10000','initial_capital=50000');
code=code.replace('const int MODEL = __MODEL__',`string setup = input.string("Opening Range", "Strategy", options=["Opening Range","Flag Breakout","VWAP Reclaim","Gap Fill","Yellow Line"])
int MODEL = setup == "Opening Range" ? 0 : setup == "Flag Breakout" ? 1 : setup == "VWAP Reclaim" ? 2 : setup == "Gap Fill" ? 3 : 4
// Trailing equity drawdown. Native risk rules operate on ticks/order fills.
strategy.risk.max_drawdown(2000, strategy.cash)`);
code=code.replace('input.float(0.25,','input.float(0.20,');
code=code.replace(/int startDate = input.time[^\n]*\nint endDate = input.time[^\n]*/,`string phase = input.string("Discovery", "Research phase", options=["Discovery","Validation","Full year"])
int startDate = phase == "Validation" ? timestamp("01 Jul 2026 00:00 -0400") : timestamp("03 Nov 2025 00:00 -0500")
int endDate = phase == "Discovery" ? timestamp("01 Jul 2026 00:00 -0400") : timestamp("04 Nov 2026 00:00 -0500")`);
code=code.replace('var float dayStartEquity = 10000','var float dayStartEquity = 50000');
code=code.replace('"__LABEL__ | LAB V1"','setup+" | "+phase');
code=code.replace('"NATIVE BACKTEST"','"50K / 2K TRAILING"');
code=code.replace('"Native fills differ from local lab"','"$100 initial risk; native fills"');
fs.writeFileSync(path.join(ROOT,'tradingview/research-50k-2k.pine'),code);
console.log('Generated research harness: $50,000 capital, $2,000 trailing drawdown, initial $100 risk, one contract.');

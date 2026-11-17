import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export function loadTradingScope(){return JSON.parse(fs.readFileSync(path.join(root,'config/trading-scope.json'),'utf8'));}
export function assertTradingScope(symbol,assetClass,scope=loadTradingScope()) {
  const match=String(symbol).match(/^(?:(?:CME|CME_MINI|CME_MINI_DL):)?(MNQ|NQ)(?:[HMUZ]\d{1,4}|[12]!)?$/);
  if(assetClass!=='future'||!match||!scope.allowedFuturesRoots.includes(match[1]))throw Error(`Trading restricted to NQ/MNQ futures; blocked ${symbol}`);
  return match[1];
}

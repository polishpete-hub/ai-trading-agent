import test from 'node:test';
import assert from 'node:assert/strict';
import {assertTradingScope} from '../src/trading-scope.mjs';
test('paper execution accepts only NQ and MNQ futures, including contract symbols',()=>{
  for(const symbol of ['NQ','MNQ','NQZ2026','MNQZ6','CME_MINI:MNQ1!'])assert.ok(assertTradingScope(symbol,'future'));
  for(const [symbol,type]of [['ETH-USD','crypto'],['VTI','stock'],['ESZ2026','future'],['NNQZ2026','future'],['NAS100','future'],['NQ1!','stock'],['FAKE:MNQ1!','future']])assert.throws(()=>assertTradingScope(symbol,type),/restricted/);
});

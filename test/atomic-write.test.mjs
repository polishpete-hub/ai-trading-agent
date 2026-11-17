import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {atomic} from '../src/runtime.mjs';
function fixture(t){
  const base=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(base,'nasdaq-atomic-'));
  const file=path.join(dir,'snapshot.json');fs.writeFileSync(file,JSON.stringify({cursor:1,equity:10000}));
  t.after(()=>{t.mock.restoreAll();const resolved=fs.realpathSync(dir);assert.equal(path.dirname(resolved),base);assert.ok(path.basename(resolved).startsWith('nasdaq-atomic-'));fs.rmSync(resolved,{recursive:true});});
  return {file,old:fs.readFileSync(file,'utf8'),next:JSON.stringify({cursor:2,equity:9998})};
}
const failure=code=>Object.assign(new Error('Injected filesystem failure'),{code});
test('atomic snapshot survives transient sharing failures and commits cursor and account together',t=>{
  const f=fixture(t),rename=fs.renameSync;let attempts=0;
  t.mock.method(fs,'renameSync',(source,target)=>{
    assert.equal(fs.readFileSync(f.file,'utf8'),f.old);
    const code=['EPERM','EACCES','EBUSY'][attempts++];if(code)throw failure(code);
    return rename(source,target);
  });
  atomic(f.file,f.next);assert.equal(fs.readFileSync(f.file,'utf8'),f.next);assert.equal(attempts,4);
});
test('persistent sharing failure is bounded and leaves the prior committed snapshot intact',t=>{
  const f=fixture(t);let attempts=0;t.mock.method(fs,'renameSync',()=>{attempts++;throw failure('EPERM');});
  assert.throws(()=>atomic(f.file,f.next),e=>e.code==='EPERM');assert.ok(attempts<=6);
  assert.equal(fs.readFileSync(f.file,'utf8'),f.old);assert.equal(fs.readFileSync(f.file+'.'+process.pid+'.tmp','utf8'),f.next);
});
test('non-sharing rename error propagates immediately without removing the destination',t=>{
  const f=fixture(t);let attempts=0;t.mock.method(fs,'renameSync',()=>{attempts++;throw failure('ENOSPC');});
  assert.throws(()=>atomic(f.file,f.next),e=>e.code==='ENOSPC');assert.equal(attempts,1);assert.equal(fs.readFileSync(f.file,'utf8'),f.old);
});
test('failed temporary write never promotes partial data over a committed snapshot',t=>{
  const f=fixture(t);let renames=0;t.mock.method(fs,'writeFileSync',()=>{throw failure('ENOSPC');});t.mock.method(fs,'renameSync',()=>{renames++;});
  assert.throws(()=>atomic(f.file,f.next),e=>e.code==='ENOSPC');assert.equal(renames,0);assert.equal(fs.readFileSync(f.file,'utf8'),f.old);
});

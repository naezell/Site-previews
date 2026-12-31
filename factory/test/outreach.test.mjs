import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/worker.mjs';
import { sqlite } from './sqlite.mjs';

const origin='https://factory.example.org';
function setup(){
  const {db,binding}=sqlite(), id=crypto.randomUUID(), preview=crypto.randomUUID();
  db.prepare(`INSERT INTO prospects(id,identity,name,industry,verification,stage,phone,email)
    VALUES(?,'demo','Lawn & Tree','Landscaping','facebook_only','Preview generated','979-555-0123','test@example.org')`).run(id);
  db.prepare("INSERT INTO previews(id,prospect_id,label,url) VALUES(?,?,'Demo','https://example.org/')").run(preview,id);
  const call=(email,data,path='/admin/start')=>app.fetch(new Request(origin+path,
    data?{method:'POST',headers:{Origin:origin},body:new URLSearchParams(data)}:{}),
    {DB:binding,ACCESS_AUD:'team'},email?{access:{aud:'team',getIdentity:async()=>({email})}}:{});
  const take={id,preview,action:'take',revision:'0',review:'yes'};
  return {db,call,take};
}
const nate='nate@example.org', mark='mark@example.org';
test('private first login, review, competing reservations, call and reminder',async()=>{
  const {db,call,take}=setup();
  assert.equal((await call()).status,403);
  assert.equal((await call(null,null,'/')).headers.get('location'),'/admin/start');
  const before=await (await call(nate)).text();
  assert.match(before,/View preview/);
  assert.doesNotMatch(before,/href="tel:|mailto:/);
  assert.equal((await call(nate,{...take,review:''})).status,400);
  assert.equal((await call(nate,take)).status,303);
  assert.equal((await call(mark,take)).status,409);
  assert.doesNotMatch(await (await call(mark)).text(),/Lawn &amp; Tree/);
  const ready=await (await call(nate)).text();
  assert.match(ready,/tel:\+19795550123/);
  assert.doesNotMatch(ready,/mailto:/);
  assert.equal(db.prepare('SELECT count(*) n FROM sales_pilot_prospects').get().n,0);
  const log={...take,revision:'1',action:'missed'};
  assert.equal((await call(mark,log)).status,409);
  assert.equal((await call(nate,log)).status,303);
  assert.equal((await call(nate,log)).status,409);
  assert.match(db.prepare("SELECT follow_up FROM sales_pilot_prospects WHERE status='contacted'").get().follow_up,/^\d{4}-\d\d-\d\d$/);
  assert.doesNotMatch(await (await call(nate)).text(),/tel:/);
});
test('Mark gets a correctly signed editable draft and opt-outs suppress stale actions',async()=>{
  const {db,call,take}=setup();
  db.exec("UPDATE sales_pilot_offer SET mailing_address='123 Example St',setup_cents=100000");
  await call(mark,take);
  const html=await (await call(mark)).text();
  const draft=decodeURIComponent(html.match(/mailto:[^"]+/)[0]);
  for (const value of ['test@example.org','I’m Mark',origin+'/showcase/'+take.preview,'$1,000','123 Example St','no thanks']) assert.ok(draft.includes(value));
  db.prepare("INSERT INTO sales_pilot_prospects(prospect_id,status) VALUES(?,'opted_out')").run(take.id);
  assert.doesNotMatch(await (await call(mark)).text(),/tel:|mailto:/);
  assert.equal((await call(mark,{...take,revision:'1',action:'sent'})).status,409);
});
test('release allows reassignment, logging email moves on',async()=>{
  const {db,call,take}=setup();
  db.exec("UPDATE sales_pilot_offer SET mailing_address='123 Example St'");
  await call(mark,take);
  assert.equal((await call(mark,{...take,revision:1,action:'release'})).status,303);
  assert.equal((await call(nate,{...take,revision:2})).status,303);
  assert.equal((await call(nate,{...take,revision:3,action:'sent'})).status,303);
  assert.equal(db.prepare('SELECT stage FROM prospects').get().stage,'Contacted');
});

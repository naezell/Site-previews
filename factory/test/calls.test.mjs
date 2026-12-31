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
  return {db,call,take,binding};
}
const nate='nate@example.org', mark='mark@example.org';
import {suggest,after} from '../src/call-tools.mjs';
import {callScript} from '../src/calls.mjs';
const desk='/admin/calls';
async function reserved(){
  const ctx=setup();
  assert.equal((await ctx.call(nate,ctx.take,'/admin/start?via=phone')).headers.get('location'),desk+'?id='+ctx.take.id);
  return {...ctx,data:{id:ctx.take.id,preview:ctx.take.preview,revision:1,pilot:-1,stamp:'',contact:'Maya',direct:'979-555-0111',
    email:'maya@example.org',outcome:'interested',notes:'Requested link',follow:after(2)}};
}
test('lunch call is private, contact details stay off public pages and repeated submits cannot duplicate',async()=>{
  const {call,db,data}=await reserved();
  assert.equal((await call(null,null,desk)).status,403);
  assert.doesNotMatch(await (await call(mark,null,desk)).text(),/Lawn &amp; Tree/);
  assert.match(await (await call(nate,null,desk)).text(),/tel:\+19795550123/);
  assert.equal((await call(mark,data,desk)).status,409);
  const r=await call(nate,data,desk);
  assert.equal(r.status,303);
  assert.equal((await call(nate,data,desk)).status,409);
  assert.equal(db.prepare('SELECT count(*) n FROM call_logs').get().n,1);
  assert.equal(db.prepare('SELECT email FROM prospects').get().email,'test@example.org');
  assert.equal(db.prepare('SELECT follow_up FROM sales_pilot_prospects').get().follow_up,data.follow);
  assert.doesNotMatch(await (await call(null,null,'/showcase/'+data.preview)).text(),/maya@example.org|555-0111/);
  const path=r.headers.get('location');
  assert.doesNotMatch(await (await call(nate,null,path)).text(),/mailto:/);
  db.exec("UPDATE sales_pilot_offer SET mailing_address='7 Example St'");
  assert.match(await (await call(nate,null,path)).text(),/mailto:maya@example.org/);
  assert.match(await (await call(nate,null,desk+'?id='+data.id)).text(),/tel:\+19795550111/);
  const next={...data,revision:2,pilot:0,outcome:'opted_out'};
  assert.equal((await call(nate,next,desk)).status,303);
  assert.equal(db.prepare('SELECT follow_up FROM sales_pilot_prospects').get().follow_up,'');
  assert.doesNotMatch(await (await call(nate,null,path)).text(),/mailto:|tel:/);
  assert.equal(db.prepare('SELECT approved FROM previews').get().approved,0);
});
test('manual review, no reminder for closed leads and stale forms rejected',async()=>{
  for(const outcome of ['wrong','declined','opted_out']){
    const {call,db,data}=await reserved();
    for(const changes of [{email:'bad'},{outcome:'callback',follow:''},{direct:'222'},{follow:'2027-02-29'}]){
      assert.equal((await call(nate,{...data,...changes},desk)).status,400);
    }
    assert.equal((await call(nate,{...data,outcome},desk)).status,303);
    assert.equal(db.prepare('SELECT follow_up FROM sales_pilot_prospects').get().follow_up,'');
  }
});
test('shortcut sessions require bearer, bind the prospect and save a reviewable draft only',async()=>{
  const {db,binding,call,data}=await reserved();
  const voice=desk+'/voice';
  const create=async()=> (await (await call(nate,{action:'start'},voice)).text()).match(/Bearer [\w-]{24}/)[0];
  let key=await create();
  const post=async(action,body={})=>app.fetch(new Request(origin+'/call-shortcut/'+action,
    {method:'POST',headers:{Authorization:key},body:new URLSearchParams(body)}),{DB:binding});
  const replacement=await create();
  assert.equal((await post('next')).status,401);
  key=replacement;
  assert.doesNotMatch(await (await post('number')).text(),/979/);
  assert.match(await (await post('next')).text(),/Lawn & Tree/);
  assert.equal(await (await post('number')).text(),'+19795550123');
  assert.match(await (await post('note',{notes:'Spoke with Maya. maya at example dot org. 979 555 0111'})).text(),/saved.*Maya.*m a y a at e x a m p l e dot o r g.*9 7 9 5 5 5 0 1 1 1/);
  assert.doesNotMatch(await (await post('next')).text(),/Lawn/);
  assert.doesNotMatch(await (await call(nate)).text(),/Lawn/);
  assert.equal(db.prepare('SELECT count(*) n FROM call_logs').get().n,0);
  assert.equal((await call(nate,data,desk)).status,409);
  const html=await (await call(nate,null,desk)).text();
  assert.match(html,/maya@example.org/);
  const stamp=db.prepare('SELECT stamp FROM call_drafts').get().stamp;
  assert.equal((await call(nate,{...data,stamp},desk)).status,303);
  assert.equal(db.prepare('SELECT count(*) n FROM call_drafts').get().n,0);
  await call(nate,{action:'stop'},voice);
  assert.equal((await post('next')).status,401);
});
test('suggestions handle dictation, skip ambiguous numbers and compile for browser',()=>{
  new Function(callScript);
  assert.deepEqual(suggest('Spoke with May Jones. may at example dot org, 979 555 0111'),{contact:'May Jones',email:'may@example.org',direct:'+19795550111'});
  assert.equal(suggest('9795550111 or 9795550122').direct,'');
});

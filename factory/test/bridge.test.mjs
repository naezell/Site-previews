import test from 'node:test';
import assert from 'node:assert/strict';
import {budget,dialXml,ingest,purge} from '../integrations/twilio.mjs';
const call={verified:true,caller:'+19795550101',seller:'+19795550101',local:'+19795550102',
  lead:{approved:true,reserved:true,blocked:false,phone:'9795550103'},seconds:300,callback:'https://example.org/complete'};
test('simulated seller-inbound bridge is off by default and rejects ineligible leads or exhausted budget',()=>{
  assert.match(dialXml(call),/do-not-record/);
  assert.match(dialXml({...call,consent:true}),/recordingTrack="inbound"/);
  assert.throws(()=>dialXml({...call,verified:false}));
  assert.throws(()=>dialXml({...call,lead:{...call.lead,blocked:true}}));
  assert.throws(()=>dialXml({...call,caller:'+19795550106'}));
  assert.throws(()=>budget(23900));
  assert.equal(budget(0).seconds,1800);
});
test('fake recording becomes one private suggestion; deletion requires confirmation',async()=>{
  let draft,confirmed=false,removed=false;
  const deps={recordings:{readBase64:async()=> 'ZmFrZQ==',remove:async()=>{removed=true}},
    drafts:{has:async()=>!!draft,insertOnce:async d=>{draft=d},confirmed:async()=>confirmed},
    ai:{run:async()=>({text:'Spoke with Maya. maya at example dot org'})}};
  const event={verified:true,CallSid:'abc',RecordingStatus:'completed',RecordingSid:'RE'+'a'.repeat(32)};
  const job={consent:true,inboundOnly:true,callSid:'abc',actor:'sales',prospect:'p',revision:1};
  await assert.rejects(ingest(event,{...job,consent:false},deps));
  assert.equal(await ingest(event,job,deps),'pending');
  assert.equal(draft.suggestions.email,'maya@example.org');
  assert.equal(await ingest(event,job,deps),'duplicate');
  await assert.rejects(purge(event.RecordingSid,deps));
  assert.equal(removed,false);
  confirmed=true;
  await purge(event.RecordingSid,deps);
  assert.equal(removed,true);
});

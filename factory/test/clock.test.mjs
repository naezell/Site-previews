import test from 'node:test';
import assert from 'node:assert/strict';
import app,{FulfillmentClock} from '../src/worker.mjs';
import {sqlite} from './sqlite.mjs';

test('private alarm arms once on dashboard access and schedules its next run before processing',async()=>{
 const {binding}=sqlite();
 const times=[];
 const storage={getAlarm:async()=>times.at(-1)??null,setAlarm:async t=>times.push(t)};
 const env={LOCAL_DEV:'1',DB:binding};
 const clock=new FulfillmentClock({storage},env);
 env.FULFILLMENT_CLOCK={get:()=>clock,idFromName:x=>x};
 const visit=()=>app.fetch(new Request('http://localhost/admin/fulfillment'),env);
 assert.equal((await visit()).status,200);
 assert.equal((await visit()).status,200);
 assert.equal(times.length,1);
 assert.ok(Math.abs(times[0]-Date.now()-600000)<5000);
 await clock.alarm();
 assert.equal(times.length,2);
 const broken=new FulfillmentClock({storage},{});
 await assert.rejects(broken.alarm());
 assert.equal(times.length,3);
});

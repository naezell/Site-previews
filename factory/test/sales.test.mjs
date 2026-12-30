import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/worker.mjs';
import {sqlite} from './sqlite.mjs';

const origin='http://localhost';
function fixture(){
 const {db,binding}=sqlite(),p=crypto.randomUUID(),v=crypto.randomUUID();
 db.prepare("INSERT INTO prospects(id,identity,name,industry,verification,salesperson) VALUES(?,'test','Tree & Lawn','Tree service','facebook_only','Mark')").run(p);
 db.prepare("INSERT INTO previews(id,prospect_id,label,url,approved) VALUES(?,?,'Main','https://example.org/',1)").run(v,p);
 const env={LOCAL_DEV:'1',DB:binding,CARDS:{fetch:async()=>new Response('jpeg')}};
 const call=(path,data,extra={})=>app.fetch(new Request(origin+path,{headers:{Origin:origin,...extra},
 ...(data?{method:'POST',body:new URLSearchParams(data)}:{})}),env);
 const detail='/admin/sales/'+p;
 const quote=async(tier='1',revision='0-0')=>{
  assert.equal((await call(detail,{action:'quote',preview:v,package:tier,revision})).status,303);
  return '/proposal/'+db.prepare("SELECT id FROM proposals WHERE state='open'").get().id;
 };
 return {db,env,call,p,v,detail,quote};
}
test('queue combines due dates, approved showcases and engagement without contacting opted-out prospects',async()=>{
 const {db,env,call,p,v,detail}=fixture();
 delete env.LOCAL_DEV;
 assert.equal((await call('/admin/sales')).status,403);
 env.LOCAL_DEV='1';
 assert.match(await (await call(detail)).text(),/Tree &amp; Lawn/);
 assert.equal((await call(detail,{action:'schedule',follow_up:'2026-02-30'})).status,400);
 assert.equal((await call(detail,{action:'schedule',follow_up:'2020-01-02'})).status,303);
 assert.match(await (await call('/admin/sales?show=due')).text(),/Due 2020-01-02/);
 const showcase=await call('/showcase/'+v);
 assert.match(showcase.headers.get('Content-Security-Policy'),/connect-src 'self'/);
 assert.match(await showcase.text(),/og:image/);
 assert.equal((await call('/card/'+v+'.jpg')).status,200);
 const event='/interest/'+v+'/designs';
 await call(event,{}, {'user-agent':'ExampleBot'});
 assert.equal(db.prepare('select count(*) n from interest').get().n,0);
 assert.equal((await call(event,{})).status,204);
 assert.match(await (await call('/admin/sales?show=hot')).text(),/High interest/);
 db.exec("UPDATE sales_pilot_prospects SET status='opted_out'; UPDATE previews SET approved=0");
 assert.equal((await call('/card/'+v+'.jpg')).status,404);
 assert.doesNotMatch(await (await call(detail)).text(),/Conversation starters/);
 assert.equal((await call(detail,{action:'schedule',follow_up:''})).status,409);
 assert.equal((await call(detail,{}, {Origin:'https://example.org'})).status,403);
});
test('package prices are locked, proposal revocable, checkout disabled by default',async()=>{
 const {call,db,detail,quote,v}=fixture();
 assert.equal((await call(detail,{action:'quote',preview:v,package:'2',revision:'0-0'})).status,409);
 const offer={setup:'899',monthly:'45',scope:'Extra <services>',commission:'8',revision:'0'};
 assert.equal((await call('/admin/sales',offer)).status,303);
 const url=await quote('2','0-1');
 db.exec('UPDATE sales_settings SET second_setup=1');
 const html=await (await call(url)).text();
 assert.match(html,/\$899/);assert.match(html,/Extra &lt;services&gt;/);
 assert.equal((await call(url,{accept:'yes'})).status,400);
 await call(detail,{action:'void',id:url.split('/').pop()});
 assert.equal((await call(url)).status,404);
});
test('Stripe test double verifies exact payment, records commission once and gates onboarding',async t=>{
 const {call,db,quote,env,v}=fixture();
 db.exec('UPDATE sales_settings SET commission=1000');
 const url=await quote();
 Object.assign(env,{CHECKOUT_MODE:'test',STRIPE_SECRET:'sk_test_fake'});
 const session={id:'cs_test_1',url:'https://checkout.stripe.com/c/pay/test',currency:'usd',mode:'payment',livemode:false,
  payment_status:'paid',payment_intent:'pi_test',amount_total:1,status:'complete',client_reference_id:url.split('/').pop()};
 t.mock.method(globalThis,'fetch',async (path,opts)=>{
  if(opts.method==='POST')assert.equal(opts.body.get('line_items[0][price_data][unit_amount]'),'100000');
  return Response.json(session);
 });
 const pay=await call(url,{accept:'yes',price:'0'});
 assert.equal(pay.headers.get('Location'),session.url);
 const success=url+'?session_id=cs_test_1';
 assert.equal((await call(success)).status,409);
 session.amount_total=100000;
 await app.scheduled({},env);await app.scheduled({},env);
 assert.equal(db.prepare('SELECT status FROM sales_pilot_prospects').get().status,'paid');
 assert.match(await (await call('/admin/sales')).text(),/\$100 commission/);
 assert.doesNotMatch(await (await call(url,{})).text(),/Continue to onboarding/);
 const html=await (await call(success,{})).text();
 const code=html.match(/<code>(.*?)<\/code>/)[1];
 assert.equal((await call(success,{})).status,409);
 assert.match(await (await call('/design/'+v,{code})).text(),/Your website details/);
});

test('gift is free, private, tracked after launch and never converted to paid by mistake',async()=>{
 const {db,call,quote,detail,p,v}=fixture();
 const path=await quote(),id=path.split('/').pop();
 const offer=await (await call(path)).text();
 assert.match(offer,/\$1,000 suggested payment/);
 assert.match(offer,/Accept as a gift/);
 const response=await call(path,{choice:'gift'});
 assert.equal(response.status,303);
 const receipt=response.headers.get('Location');
 assert.match(await (await call(receipt)).text(),/Gift accepted/);
 assert.equal((await call(path,{choice:'pledged'})).status,200);
 assert.doesNotMatch(await (await call(path,{})).text(),/Continue to onboarding/);
 assert.equal((await call(receipt,{action:'feedback',feedback:'Great <site>',referral:'Can introduce my neighbor'})).status,303);
 const result=await call(receipt,{});
 const code=(await result.text()).match(/<code>(.*?)<\/code>/)[1];
 assert.equal((await call('/design/'+v,{code})).status,200);
 assert.equal((await call(detail,{action:'received',id,verified:'yes'})).status,409);
 assert.equal((await call(detail,{action:'relationship',id,revision:'0',bookkeeping:'interested',upgrade:'quoted'})).status,303);
 assert.match(await (await call(detail)).text(),/Great &lt;site&gt;/);
 db.exec("update sales_pilot_prospects set status='launched'");
 assert.match(await (await call('/admin/pilot')).text(),/<strong>0<\/strong>Paid.*<strong>1<\/strong>Gift accepted/);
 assert.match(await (await call('/admin/sales')).text(),/0 paid proposals · 1 gifts/);
 assert.equal(db.prepare('SELECT bookkeeping FROM proposals WHERE prospect_id=?').get(p).bookkeeping,'interested');
});
test('voluntary payment intention is not revenue until privately confirmed',async()=>{
 const {call,detail,quote,db}=fixture();
 const path=await quote(),id=path.split('/').pop();
 const res=await call(path,{choice:'pledged'});
 assert.match(await (await call(res.headers.get('Location'))).text(),/Awaiting voluntary payment/);
 assert.match(await (await call('/admin/sales')).text(),/\$0 collected/);
 const data={action:'received',id};
 assert.equal((await call(detail,data)).status,400);
 data.verified='yes';
 assert.equal((await call(detail,data)).status,303);
 assert.equal((await call(detail,data)).status,409);
 assert.match(await (await call('/admin/sales')).text(),/\$1,000 collected/);
 assert.match(db.prepare('SELECT payment FROM proposals').get().payment,/local-developer/);
});
test('Package 2 rejects gift and offline pledge requests',async()=>{
 const {call,quote}=fixture();
 await call('/admin/sales',{revision:'0',setup:'1700',commission:'0',scope:'Custom work',monthly:'0'});
 const path=await quote('2','0-1');
 for(const choice of ['gift','pledged'])assert.equal((await call(path,{choice})).status,409);
});
test('only authenticated Daily sales opens trigger maintenance, with a 15-minute cooldown',async()=>{
 const {db,env,call,v}=fixture();
 const insert=()=>db.prepare("insert into interest(preview_id,day,visits) values(?,'2000-01-01',1)").run(v);
 const count=()=>db.prepare('select count(*) n from interest').get().n;
 insert();delete env.LOCAL_DEV;
 assert.equal((await call('/admin/sales')).status,403);
 assert.equal(count(),1);
 env.LOCAL_DEV='1';
 assert.equal((await call('/admin/sales')).status,200);
 assert.equal(count(),0);
 insert();await call('/admin/sales');
 assert.equal(count(),1);
});

test('Access email reaches daily sales directly and only approved previews call the private card service',async()=>{
 const {default:cards}=await import('../cards-private.mjs');
 const {db,env,v}=fixture();
 delete env.LOCAL_DEV;
 env.ACCESS_AUD='sales-team';
 const ctx={access:{aud:'sales-team',getIdentity:async()=>({email:'owner@example.com'})}};
 const req=path=>new Request('https://factory.example.com'+path);
 const dashboard=await app.fetch(req('/admin/sales'),env,ctx);
 assert.equal(dashboard.status,200);
 assert.match(await dashboard.text(),/Daily sales/);
 let calls=0;
 const assets={IMAGES:{fetch:async()=>{calls++;return new Response('jpg')}}};
 env.CARDS={fetch:r=>cards.fetch(r,assets)};
 assert.equal((await app.fetch(req('/'+v+'.jpg'),env)).status,404);
 assert.equal((await cards.fetch(req('/index.csv'),assets)).status,404);
 assert.equal((await app.fetch(req('/card/'+v+'.jpg'),env)).status,200);
 db.exec('UPDATE previews SET approved=0');
 assert.equal((await app.fetch(req('/card/'+v+'.jpg'),env)).status,404);
 assert.equal(calls,1);
});

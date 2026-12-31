import {sendDeliveryEmail,verifyDeliveryWebhook} from './delivery-mail.mjs';
import {active,paid,ready,released,now,grant,material,config,find,address,enc,hex} from './fulfillment-core.mjs';

// The portal address is stable across retries without storing its bearer token in D1.
async function token(env,id){
 const key=await crypto.subtle.importKey('raw',material(env),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(await crypto.subtle.sign('HMAC',key,enc.encode('delivery-link:'+id)));
}
export function milestone(r){
 if(!active(r)||!address(r.recipient)||r.session?.startsWith('cs_test_'))return;
 const setup=paid(r)?'paid_setup':r.state==='gift'?'gift_setup':'pledged_setup';
 if(!r.submission)return [setup,'intake'];
 if(!released(r)||r.change_request)return;
 const id=r.release_id;
 if(!ready(r))return [setup,id];
 if(paid(r)&&r.live_url&&r.published_release===id)return ['launch_confirmation',id+':'+r.live_url];
 return ['download',id+':'+r.state];
}
export async function plan(db,r){
 const step=milestone(r);
 if(!step)return;
 const [kind,key]=step;
 const add=type=>db.run(`INSERT OR IGNORE INTO delivery_mail(id,order_id,epoch,kind,milestone)
 VALUES(?,?,?,?,?)`,crypto.randomUUID(),r.order_id,r.epoch,type,key);
 await add(kind);
 if(kind==='launch_confirmation'||(kind==='download'&&(paid(r)?r.deploy_id:r.downloaded)))return;
 const first=await db.one(`SELECT sent_at FROM delivery_mail WHERE order_id=? AND epoch=? AND kind=? AND milestone=?
 AND state IN ('sent','delivered')`,r.order_id,r.epoch,kind,key);
 if(first?.sent_at&&Math.max(first.sent_at,r.touched)<now()-3*86400)await add('reminder');
}
export async function dispatch(db,env){
 const cfg=config(env);
 if(!cfg.key||!cfg.origin||!cfg.mail)return;
 const pending=await db.all(`SELECT * FROM delivery_mail WHERE state IN ('queued','sending') AND due<=unixepoch()
 ORDER BY created LIMIT 3`);
 for(const job of pending){
  const r=await find(db,job.order_id),step=milestone(r);
  const mark=(state,error)=>db.run('UPDATE delivery_mail SET state=?,error=? WHERE id=? AND state IN (\'queued\',\'sending\')',state,error,job.id);
  if(!step||job.epoch!==r.epoch||step[1]!==job.milestone||
    (step[0]!==job.kind&&job.kind!=='reminder')||
    (job.kind==='reminder'&&(r.live_url||r.deploy_id||(!paid(r)&&r.downloaded)))){
   await mark('cancelled',null);continue;
  }
  if(job.attempts&&job.first_attempt<now()-82800){await mark('failed','Check provider before retry');continue}
  if(await db.one("SELECT 1 FROM delivery_mail WHERE order_id=? AND epoch=? AND state IN ('bounced','complained')",r.order_id,r.epoch)){
   await mark('failed','Recipient blocked');continue;
  }
  if(job.kind==='reminder'&&!await db.one("SELECT id FROM delivery_mail WHERE order_id=? AND epoch=? AND milestone=? AND kind=? AND state IN ('sent','delivered')",r.order_id,r.epoch,step[1],step[0])){await mark('cancelled',null);continue}
  const claimed=await db.run(`UPDATE delivery_mail SET state='sending',first_attempt=coalesce(first_attempt,unixepoch()),due=unixepoch()+300,attempts=attempts+1
    WHERE id=? AND state IN ('queued','sending') AND due<=unixepoch() AND attempts=?`,job.id,job.attempts);
  if(!claimed.meta.changes)continue;
  try{
   const portalUrl=env.DELIVERY_ORIGIN+await grant(db,r,await token(env,job.id));
   const {providerMessageId}=await sendDeliveryEmail(env,{kind:job.kind,to:r.recipient,businessName:r.name,
     isGift:r.state==='gift',portalUrl,launchUrl:r.live_url||undefined,idempotencyKey:'7d-'+job.id});
   await db.run("UPDATE delivery_mail SET message_id=?,sent_at=unixepoch(),state='sent',error=NULL WHERE id=? AND state='sending'",providerMessageId,job.id);
  }catch(err){
   if(err.retryable!==false&&job.attempts<3)await db.run(`UPDATE delivery_mail SET state='queued',due=unixepoch()+?,error='Retry scheduled' WHERE id=? AND state='sending'`,300*4**job.attempts,job.id);
   else await mark('failed','Check delivery settings and recipient');
  }
 }
}
export async function webhook(db,env,request,send){
 let event;
 try{event=await verifyDeliveryWebhook(request,env)}catch(err){return send(null,[400,401,403,413,503].includes(err.status)?err.status:400)}
 const status=new Map([['email.bounced','bounced'],['email.complained','complained'],['email.failed','failed'],['email.delivered','delivered']]).get(event.type);
 if(status&&event.providerMessageId){
  await db.run(`UPDATE delivery_mail SET state=? WHERE message_id=? AND state NOT IN ('bounced','complained')
    AND (state<>'failed' OR ? IN ('bounced','complained'))`,status,event.providerMessageId,status);
 }
 return send(null,204);
}

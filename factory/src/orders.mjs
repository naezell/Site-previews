import {active,grant,find} from './fulfillment-core.mjs';
import {giftOffer,choose,accepted,feedback,labels} from './optional.mjs';
import {escape as e,offerPrice as money,Problem,field} from './model.mjs';
import {boundedForm,newCode,digest} from './auth.mjs';
import {shell} from './views.mjs';

export const checkoutReady=env=>
 (env.CHECKOUT_MODE==='test'&&env.STRIPE_SECRET?.startsWith('sk_test_'))||
 (env.CHECKOUT_MODE==='live'&&env.STRIPE_SECRET?.startsWith('sk_live_'));

async function stripe(env,path,body,key){
 if(!checkoutReady(env))throw new Problem(503,'Checkout is not enabled.');
 const res=await fetch('https://api.stripe.com/v1/checkout/sessions'+path,{
  method:body?'POST':'GET',body,redirect:'error',
  headers:{Authorization:'Bearer '+env.STRIPE_SECRET,...(key?{'Idempotency-Key':key}:{})}
 });
 if(!res.ok)throw new Problem(502,'Unable to verify checkout. Please contact your salesperson before retrying.');
 return res.json();
}
export async function reconcile(db,env,q){
 if(q.state!=='pending'||!q.session)return;
 const s=await stripe(env,'/'+encodeURIComponent(q.session));
 if(s.id!==q.session||s.client_reference_id!==q.id||s.currency!=='usd'||s.amount_total!==q.setup||
   s.mode!=='payment'||s.livemode!==(env.CHECKOUT_MODE==='live'))throw new Problem(409,'Payment details require review.');
 if(s.payment_status==='paid'&&s.status==='complete'&&typeof s.payment_intent==='string'){
  await db.run("UPDATE proposals SET state='paid',paid_at=unixepoch(),payment=? WHERE id=? AND session=? AND state='pending'",s.payment_intent,q.id,q.session);
 }else if(s.status==='expired'){
  await db.run("UPDATE proposals SET state='void' WHERE id=? AND session=? AND state='pending'",q.id,q.session);
 }
 return s;
}

export async function sweep(db,env){
 await db.run("DELETE FROM interest WHERE day<date('now','-31 days')");
 if(!checkoutReady(env))return;
 const pending=await db.all("SELECT * FROM proposals WHERE state='pending' AND session IS NOT NULL ORDER BY last_check LIMIT 20");
 for(const q of pending){
  await db.run('UPDATE proposals SET last_check=unixepoch() WHERE id=?',q.id);
  try{await reconcile(db,env,q)}catch{console.error('Checkout reconciliation needs review',q.id)}
 }
}

export async function orderPage(db,env,request,url,id,{send,redirect,missing,limit}){
 const q=await db.one(`SELECT o.*,p.name,v.approved,s.status FROM proposals o
 JOIN prospects p ON p.id=o.prospect_id JOIN previews v ON v.id=o.preview_id
 LEFT JOIN sales_pilot_prospects s ON s.prospect_id=p.id WHERE o.id=?`,id);
 if(!q||!q.approved||q.state==='void'||['opted_out','declined'].includes(q.status))return missing();
 const base='/proposal/'+q.id;
 const receipt=url.searchParams.get('session_id');
 const post=request.method==='POST';
 const wrap=body=>send(shell('Website proposal','<p class="tag">7D Business Solutions · Package '+q.package+'</p><h1>'+e(q.name)+'</h1>'+body,{narrow:true}),200,{'Referrer-Policy':'same-origin'});
 if(q.state==='pending'&&q.session&&q.session===receipt){
  await reconcile(db,env,q);
  q.state=(await db.one('SELECT state FROM proposals WHERE id=?',id)).state;
 }
 if(accepted(q)){
  const key=url.searchParams.get('receipt');
  const authorized=q.receipt_hash?key&&key.length===24&&await digest(key)===q.receipt_hash:receipt&&q.session===receipt;
  if(!authorized)return wrap('<p>'+labels[q.state]+'. Use your confirmation link or ask 7D for your website details code.</p>');
  const data=post?await boundedForm(request,8192):null;
  const delivery=await find(db,id);
  // Rotating a delivery link disables receipt-based access as well.
  const canReturn=active(delivery)&&delivery.epoch===0;
  if(data?.get('action')==='delivery'&&canReturn){
   await limit(db,'return:'+id,10,3600);
   return redirect(await grant(db,delivery));
  }
  if(data?.get('action')==='feedback'){
   const note=field(data,'feedback',1000),ref=field(data,'referral',500);
   if(!note&&!ref)throw new Problem(400,'Add a testimonial or referral first.');
   await db.run("UPDATE proposals SET feedback=?,referral=? WHERE id=? AND feedback='' AND referral=''",note,ref,id);
   return redirect(url.pathname+url.search);
  }
  const invite=(canReturn?'<form method="post"><button class="secondary" name="action" value="delivery">Open website delivery</button></form>':'')+
    (q.feedback||q.referral?'<p>Thank you for your feedback.</p>':feedback());

  if(await db.one('SELECT 1 FROM submissions WHERE invite_hash=?',q.onboarding_hash))return wrap('<p>Thank you. Your details are with the team for review.</p>'+invite);
  if(!post)return wrap('<h2>'+labels[q.state]+'</h2>'+(q.state==='pledged'?'<p>Contact the person who sent this link to arrange the voluntary payment. You can still continue now.</p>':'')+'<p>Save this private confirmation link for feedback. Have your service list, preferred domain, hours, logo and authorized photos ready. Add domain preferences in the instructions.</p><form method="post"><button>Start website details</button></form>'+invite);
  if(q.onboarding_hash)throw new Problem(409,'Onboarding already started. Ask your salesperson for a replacement code if needed.');
  const code=newCode(),hash=await digest(code);
  const [issued]=await db.batch([
   db.statement("UPDATE proposals SET onboarding_hash=? WHERE id=? AND onboarding_hash IS NULL AND state IN ('paid','pledged','gift')",hash,id),
   db.statement('UPDATE invites SET revoked=1 WHERE preview_id=? AND used=0 AND EXISTS(SELECT 1 FROM proposals WHERE onboarding_hash=?)',q.preview_id,hash),
   db.statement('INSERT INTO invites(hash,preview_id,expires) SELECT onboarding_hash,preview_id,unixepoch()+604800 FROM proposals WHERE id=? AND onboarding_hash=?',id,hash)
  ]);
  if(!issued.meta.changes)throw new Problem(409,'Already started.');
  return wrap('<p>Keep your one-use code for seven days if you need to return.</p><code>'+code+'</code><form action="/design/'+q.preview_id+'" method="post"><input type="hidden" name="code" value="'+code+'"><button>Continue to onboarding</button></form>');
 }
 if(q.state==='void'||q.expires<=Date.now()/1000)return wrap('<p>This offer has expired. Contact your salesperson for assistance.</p>');
 if(post){
  await limit(db,'pay:'+id,15,3600);
  const data=await boundedForm(request,2048);
  if(data.has('choice'))return redirect(await choose(db,q,data.get('choice'),checkoutReady(env)));
  if(!checkoutReady(env)|| data.get('accept')!=='yes')throw new Problem(400,'Check availability and accept the proposal first.');
  let session;
  if(q.session){
   session=await reconcile(db,env,q);
   if(session.status!=='open')return redirect(base);
  }else{
   const result=await db.run("UPDATE proposals SET state='pending',started=coalesce(started,unixepoch()) WHERE id=? AND state IN ('open','pending') AND session IS NULL AND (started IS NULL OR started>unixepoch()-82800)",id);
   if(!result.meta.changes)throw new Problem(409,'Checkout requires review.');
   session=await stripe(env,'',new URLSearchParams({
    mode:'payment',client_reference_id:id,'payment_method_types[0]':'card',
    'line_items[0][quantity]':'1','line_items[0][price_data][currency]':'usd',
    'line_items[0][price_data][unit_amount]':String(q.setup),
    'line_items[0][price_data][product_data][name]':'7D Website · Package '+q.package+' setup',
    success_url:url.origin+base+'?session_id={CHECKOUT_SESSION_ID}',cancel_url:url.origin+base
   }),'7d-'+id);
   if(!session.id||!session.url)throw new Problem(502,'Checkout unavailable.');
   await db.run("UPDATE proposals SET session=? WHERE id=? AND state='pending' AND session IS NULL",session.id,id);
  }
  if(new URL(session.url).origin!=='https://checkout.stripe.com')throw new Problem(502,'Invalid checkout.');
  return send(null,303,{Location:session.url,'Content-Security-Policy':"default-src 'none'; form-action 'self' https://checkout.stripe.com"});
 }
 return wrap('<p class="note">'+e(q.scope)+'</p><h2>'+money(q.setup)+(q.package===1?' suggested payment':' one-time setup')+'</h2>'+
  (q.monthly?'<p>Optional service · '+money(q.monthly)+'/month. Arranged separately and excluded from checkout.</p>':'')+
  '<p>'+q.days+' business days after materials arrive · '+q.revisions+' revision rounds</p><p>Valid until '+new Date(q.expires*1000).toUTCString()+'</p>'+
  '<p><a href="/showcase/'+q.preview_id+'">Review your website concept</a></p>'+
  giftOffer(q,checkoutReady(env))+(checkoutReady(env)?'<form method="post"><label class="check"><input type="checkbox" name="accept" value="yes" required>I accept the scope and setup price.</label><button>'+(env.CHECKOUT_MODE==='test'?'Test checkout':'Pay '+money(q.setup))+'</button></form>':q.package===1?'':'<p>Online checkout is off. Contact your salesperson to continue.</p>'));
}

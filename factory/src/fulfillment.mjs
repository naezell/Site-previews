import {field,escape as e,offerPrice,Problem} from './model.mjs';
import {boundedForm,digest,newCode} from './auth.mjs';
import {shell} from './views.mjs';
import {prepareSite} from './package.mjs';
import {desk,base,active,paid,ready,released,config,find,fail,address,grant,resolve,archive,lock,unlock,requireChange,now} from './fulfillment-core.mjs';
import {hostingPanel,connect,launch,verify} from './launch.mjs';
import {plan,dispatch} from './dispatch.mjs';

const hidden=(key,val)=>'<input type="hidden" name="'+key+'" value="'+e(val)+'">';
const form=(action,label,body='',path='')=>'<form method="post" action="'+e(path)+'">'+body+
 '<button name="action" value="'+action+'">'+e(label)+'</button></form>';
const checked=label=>'<label class="check"><input type="checkbox" name="confirmed" value="yes" required>'+e(label)+'</label>';
const panel=(heading,body)=>'<section class="card"><h2>'+e(heading)+'</h2>'+body+'</section>';
const privateHeaders={'Referrer-Policy':'no-referrer','Cache-Control':'private, no-store'};
const date=t=>new Date(t*1000).toLocaleDateString('en-US',{timeZone:'America/Chicago'});
const label=r=>r.state==='paid'?(paid(r)?'Paid':'Payment review'):r.state==='gift'?'Gift':'Payment pledged';
function progress(r){
 if(!active(r))return r.paused?'Paused':'Unavailable';
 if(r.change_request)return 'Changes requested';
 if(r.problem)return 'Check hosting';
 if(!r.submission)return 'Waiting for details';
 if(!released(r))return 'Production review';
 if(!ready(r))return 'Waiting for approval';
 if(r.live_url)return 'Live';
 if(paid(r))return r.deploy_id?(r.domain_mode?'Checking launch':'Choose domain'):'Hosting setup';
 return r.downloaded?'Downloaded':'Files ready';
}

export async function fulfillmentAdmin(db,env,request,url,{send,redirect,actor}){
 if(request.method==='POST'){
  const f=await boundedForm(request),id=field(f,'order',36,true),action=f.get('action');
  const r=await find(db,id);
  if(!r||String(r.epoch)!==f.get('epoch')||!['gift','pledged','paid'].includes(r.state))fail();
  if(action==='link'){
   const path=await grant(db,r);
   return send(shell('Private delivery link','<h1>'+e(r.name)+'</h1>'+panel('Expires in 14 days',
    '<p>Share only with the verified owner. Anyone with this link can manage the handoff.</p><input readonly aria-label="Private link" value="'+e(url.origin+path)+'"><a href="'+path+'">Review portal</a>')+
    '<a href="'+desk+'">Back to fulfillment</a>',{admin:true,narrow:true}),200,privateHeaders);
  }
  if(action==='recipient'||action==='pause'){
   const recipient=action==='pause'?r.recipient:field(f,'recipient',254);
   if(action==='recipient'&&(f.get('confirmed')!=='yes'||(recipient&&!address(recipient))))fail('Verify the delivery address or leave it blank for manual handoff.',400);
   requireChange(await db.run(`UPDATE fulfillment SET paused=?,recipient=?,epoch=epoch+1,credential=NULL,credential_until=NULL,
     oauth_hash=NULL,touched=unixepoch() WHERE order_id=? AND epoch=? AND coalesce(lease_until,0)<unixepoch()`,
     action==='pause'?1:0,recipient,id,r.epoch));
  }else if(action==='upgrade'){
   if(r.state!=='gift'||!r.upgrade_request||f.get('confirmed')!=='yes')fail();
   requireChange(await db.run("UPDATE proposals SET state='paid',paid_at=unixepoch(),payment=? WHERE id=? AND state='gift'",'upgrade:'+id+':'+actor,id));
   await db.run("UPDATE fulfillment SET upgrade_request=NULL,touched=unixepoch() WHERE order_id=?",id);
  }else if(action==='done'){
   await db.run('UPDATE fulfillment SET maintenance=NULL,upgrade_request=NULL WHERE order_id=?',id);
  }else fail();
  await db.run('INSERT INTO activities(id,prospect_id,actor,note) VALUES (?,?,?,?)',crypto.randomUUID(),r.prospect_id,actor,'Fulfillment · '+action);
  await plan(db,await find(db,id));
  return redirect(desk+'#o-'+id);
 }
 const cfg=config(env);
 const rows=await db.all(base.replace('SELECT f.*',`SELECT m.state mail_state,m.kind mail_kind,m.error mail_error,f.*`)+`
   LEFT JOIN delivery_mail m ON m.rowid=(SELECT rowid FROM delivery_mail WHERE order_id=f.order_id AND epoch=f.epoch ORDER BY rowid DESC LIMIT 1)
   WHERE q.state IN ('paid','gift','pledged') ORDER BY f.touched DESC`);
 const issue=r=>r.problem||r.change_request||r.upgrade_request||r.maintenance||!r.recipient||r.paused||
   ['failed','complained','bounced'].includes(r.mail_state)||(!r.live_url&&!r.downloaded&&now()-r.touched>259200);
 const filters=[['all','All',rows],['attention','Needs attention',rows.filter(issue)],['gift','Gifts',rows.filter(r=>r.state==='gift')],['live','Live',rows.filter(r=>r.live_url)]];
 const choice=filters.find(t=>t[0]===url.searchParams.get('show'))||filters[0];
 const cards=choice[2].map(r=>{
  const fields=hidden('order',r.order_id)+hidden('epoch',r.epoch);
  const actions=(a,l,b='')=>form(a,l,fields+b,desk);
  return '<article id="o-'+r.order_id+'" class="card"><span class="tag">'+label(r)+' · '+e(progress(r))+'</span>'+
   '<h2>'+e(r.name)+'</h2><p>'+[r.domain||r.site_name&&r.site_name+'.netlify.app'||'No domain',r.downloaded?'ZIP requested '+date(r.downloaded):'No download yet',
   r.checked?'Checked '+date(r.checked):''].filter(Boolean).map(e).join(' · ')+'</p>'+
   (r.checks?'<details><summary>Verification results</summary><ul>'+JSON.parse(r.checks).map(c=>'<li>'+e(c.name+' · '+c.detail)+'</li>').join('')+'</ul></details>':'')+
   (r.live_url?'<p><a href="'+e(r.live_url)+'" rel="noreferrer">'+e(r.live_url)+'</a></p>':'')+
   '<p>Delivery · '+e(r.recipient||'Manual link')+' · '+e([r.mail_kind?.replaceAll('_',' '),r.mail_state,r.mail_error].filter(Boolean).join(' · ')||'No email sent')+'</p>'+
   (issue(r)?'<p class="note">'+e([r.change_request,r.problem,r.upgrade_request?'Launch help requested':'',r.maintenance?'Maintenance requested':'',!r.recipient?'Confirm a recipient or share privately.':'',r.paused?'Resume to issue links.':'',
    !r.live_url&&!r.downloaded&&now()-r.touched>259200?'Open more than three days.':''].filter(Boolean).join(' ')||'Check the delivery status.')+'</p>':'')+
   '<p><a href="/admin/sales/'+r.prospect_id+'">Sales record</a>'+(r.submission?' · <a href="/admin/submission/'+r.submission+'">Review submission</a>':'')+
   (released(r)?' · <a href="/admin/draft/'+r.release_id+'/zip">Check ZIP</a>':'')+'</p>'+
   (r.upgrade_request&&r.state==='gift'?actions('upgrade','Confirm paid upgrade',checked('I verified receipt of '+offerPrice(r.setup)+' for this launch.')):'')+
   (r.maintenance||r.upgrade_request?actions('done','Mark request handled'):'')+
   '<div class="actions">'+(active(r)?actions('link','Create private link'):'')+'</div>'+
   '<details><summary>Delivery settings &amp; resend</summary><p>Saving revokes old links and removes saved hosting authorization. A new email queues when configured. Leave blank for a manual link.</p>'+
   actions('recipient','Save & resume','<label>Private recipient<input name="recipient" type="email" value="'+e(r.recipient)+'"></label>'+checked('I verified the owner and have permission to deliver.'))+
   (!r.paused?'<hr>'+actions('pause','Pause & revoke links'):'')+'</details></article>';
 }).join('');
 const settings=[!(cfg.mail&&cfg.key&&cfg.origin)&&'Email automation off. Use private links.',!(cfg.host&&cfg.key&&cfg.origin)&&'Netlify connection off.'].filter(Boolean).join(' ');
 return send(shell('Website fulfillment','<h1>Website fulfillment</h1><p>Final files go to each owner after approval. Confirmed payments include guided launch.</p>'+
  (settings?'<p class="note">'+e(settings)+'</p>':'')+'<nav class="actions">'+filters.map(([k,l,a])=>'<a class="button '+(choice[0]===k?'':'secondary')+'" href="?show='+k+'">'+l+' '+a.length+'</a>').join('')+'</nav><br>'+
  (cards||panel('No matching orders','<p>Accepted gifts, payment pledges and paid orders appear here.</p><a href="/admin/sales">Daily sales</a>')),{admin:true,narrow:true}));
}

async function intake(db,r,send){
 const code=newCode(),hash=await digest(code);
 const [saved]=await db.batch([
  db.statement(`UPDATE proposals SET onboarding_hash=? WHERE id=? AND onboarding_hash IS ?
   AND NOT EXISTS (SELECT 1 FROM submissions WHERE invite_hash=proposals.onboarding_hash)`,hash,r.order_id,r.onboarding_hash),
  db.statement('UPDATE invites SET revoked=1 WHERE preview_id=? AND used=0 AND EXISTS(SELECT 1 FROM proposals WHERE onboarding_hash=?)',r.preview_id,hash),
  db.statement('INSERT INTO invites(hash,preview_id,expires) SELECT onboarding_hash,preview_id,unixepoch()+604800 FROM proposals WHERE id=? AND onboarding_hash=?',r.order_id,hash)
 ]);
 requireChange(saved);
 return send(shell('Your details',panel('Your website details','<p>This replaces any previous unused intake code. Continue to customize your site.</p>'+
  '<form method="post" action="/design/'+r.preview_id+'">'+hidden('code',code)+'<button>Continue</button></form>'),{narrow:true}),200,privateHeaders);
}

async function portalPage(env,r,path){
 let body='<p class="tag">'+label(r)+' · '+e(progress(r))+'</p><h1>'+e(r.name)+'</h1>';
 if(!r.submission)body+=panel('Tell us about your business','<p>Provide your hours, services, contact details and images. Keep this private link to return for approval.</p>'+form('intake','Start website details'));
 else if(!released(r)||r.change_request)body+=panel('Your site is with 7D','<p>'+e(r.change_request||'We received your information. Return here to review the finished version.')+'</p>');
 else if(!ready(r)){
  const version=hidden('release',r.release_id);
  body+=panel('Review your website','<p>Check your phone number, email, photos and wording. The files will match this version.</p><p><a class="button secondary" target="_blank" rel="noreferrer" href="'+path+'/view/'+r.release_id+'/">Open final preview ↗</a></p>'+
    form('approve','Approve website',version+checked('I approve this version and have rights to its content.'))+
    '<hr>'+form('changes','Request changes',version+'<label>What should we change?<textarea required name="changes" maxlength="1500"></textarea></label>'));
 }else{
  body+=panel('Your website files','<p>Includes the complete website folder and a personalized publishing guide. Save a copy of the ZIP for future updates.</p>'+
   form('download','Download website ZIP',hidden('release',r.release_id))+
   '<p><a href="'+path+'/view/'+r.release_id+'/">View website</a> · <a href="'+path+'/guide">Read instructions</a></p>');
  if(paid(r))body+=await hostingPanel(env,r);
  else if(r.state==='gift')body+=panel('Prefer help going live?',r.upgrade_request?'7D received your request. No payment has been taken.':
   '<p>Your files are yours to keep for $0. Ask 7D about launching the site for '+offerPrice(r.setup)+'. Hosting and domain costs are separate.</p>'+form('upgrade','Ask 7D to launch my website'));
  else body+='<p>Guided publishing unlocks after 7D confirms payment.</p>';
  if(paid(r))body+=panel('Optional maintenance',r.maintenance?'7D received your request.':form('maintenance','Ask about maintenance','<p>No subscription starts here.</p>'));
 }
 return shell('Your website',body+'<p><small>This link is private and expires after 14 days. Contact 7D for a replacement.</small></p>',{narrow:true});
}

export async function portal(db,env,request,url,match,{send,redirect,limit}){
 const [,token,sub='']=match;
 const r=await resolve(db,token),path='/handoff/'+token;
 if(request.method==='GET'){
  if(!sub)return send(await portalPage(env,r,path),200,{...privateHeaders,
   'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://app.netlify.com; frame-ancestors 'none'; base-uri 'none'"});
  if(sub==='guide'&&ready(r))return send((await archive(db,r)).guide,200,{...privateHeaders,'Content-Type':'text/plain; charset=utf-8'});
  if(!released(r)||!sub.startsWith('view/'+r.release_id+'/'))fail('Unavailable version.',404);
  const files=await db.all('SELECT * FROM uploads WHERE submission_id=?',r.submission);
  const site=await prepareSite(JSON.parse(r.content),files,{releaseId:r.release_id});
  const asset=sub.slice(('view/'+r.release_id+'/').length);
  if(!asset)return send(site.html,200,{...privateHeaders,'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
  const file=site.assets.find(x=>x.path===asset);
  if(!file)fail('Unavailable asset.',404);
  return send(file.bytes,200,{...privateHeaders,'Content-Type':file.mime});
 }
 if(sub)fail('Invalid request.',404);
 await limit(db,'handoff:'+r.order_id,60,600);
 const f=await boundedForm(request,10000),action=f.get('action');
 const key=await lock(db,r);
 try{
  const current=await resolve(db,token);
  if(current.release_id!==r.release_id||current.state!==r.state||current.latest!==r.latest||current.credential!==r.credential||current.domain_mode!==r.domain_mode||current.site_id!==r.site_id)fail();
  if(action==='intake'&&!r.submission){
   await limit(db,'intake:'+r.order_id,5,3600);
   return await intake(db,r,send);
  }
  if(['approve','changes','download'].includes(action)){
   if(!released(r)||r.release_id!==f.get('release')||r.change_request)fail();
   if(action==='download'){
    if(!ready(r))fail();
    const {zip}=await archive(db,r);
    await db.run('UPDATE fulfillment SET downloaded=coalesce(downloaded,unixepoch()),touched=unixepoch() WHERE order_id=? AND release_id=?',r.order_id,r.release_id);
    const name=r.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,70);
    return send(zip,200,{...privateHeaders,'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+name+'-website.zip"'});
   }
   if(ready(r))fail();
   if(action==='changes')await db.run('UPDATE fulfillment SET change_request=?,touched=unixepoch() WHERE order_id=?',field(f,'changes',1500,true),r.order_id);
   else{
    if(f.get('confirmed')!=='yes')fail('Confirm your approval.',400);
    await archive(db,r);
    requireChange(await db.run('UPDATE fulfillment SET approved=unixepoch(),touched=unixepoch() WHERE order_id=? AND release_id=? AND approved IS NULL',r.order_id,r.release_id));
    await plan(db,await find(db,r.order_id));
   }
  }else if(action==='upgrade'&&ready(r)&&r.state==='gift')await db.run('UPDATE fulfillment SET upgrade_request=unixepoch() WHERE order_id=?',r.order_id);
  else if(action==='maintenance'&&ready(r)&&paid(r))await db.run('UPDATE fulfillment SET maintenance=unixepoch() WHERE order_id=?',r.order_id);
  else if(action==='connect')return await connect(db,env,r,url,send);
  else{
   try{await launch(db,env,r,f)}catch(err){
    if(err instanceof Problem)throw err;
    await db.run("UPDATE fulfillment SET problem='Hosting action failed. Check your account, site name and domain.' WHERE order_id=?",r.order_id);
    fail('Hosting action failed. Check your Netlify account and domain before retrying.',502);
   }
  }
  return redirect(path);
 }finally{await unlock(db,r.order_id,key)}
}

export async function monitor(db,env){
 await db.run('DELETE FROM delivery_links WHERE expires<=unixepoch()');
 await db.run('UPDATE fulfillment SET credential=NULL WHERE credential_until<=unixepoch() AND credential IS NOT NULL');
 const rows=await db.all(base+" WHERE f.paused=0 AND q.state IN ('gift','pledged','paid') ORDER BY f.polled,f.rowid LIMIT 5");
 if(rows.length)await db.run('UPDATE fulfillment SET polled=unixepoch() WHERE order_id IN ('+rows.map(()=>'?').join(',')+')',...rows.map(r=>r.order_id));
 let slots=2;
 for(let r of rows){
  if(!active(r))continue;
  if(paid(r)&&ready(r)&&r.deploy_id&&!r.live_url&&!r.credential&&!r.problem){
   await db.run("UPDATE fulfillment SET problem='Owner needs to reconnect Netlify to verify launch.' WHERE order_id=?",r.order_id);
  }
  if(paid(r)&&ready(r)&&r.deploy_id&&r.next_check<=now()&&r.credential&&slots>0){
   slots--;
   let key;
   try{
    key=await lock(db,r);
    await verify(db,env,r);
    r=await find(db,r.order_id);
   }catch{
    if(key)await db.run("UPDATE fulfillment SET problem='Automatic launch check failed. Review the connection.',next_check=unixepoch()+1800 WHERE order_id=?",r.order_id);
   }finally{if(key)await unlock(db,r.order_id,key)}
  }
  await plan(db,r);
 }
 await dispatch(db,env);
}

import * as n from './hosting.mjs';
import {digest,newCode} from './auth.mjs';
import {escape as e,field,Problem} from './model.mjs';
import {active,paid,ready,config,archive,fail,find,requireChange,now,enc,material,base,grant,lock,unlock} from './fulfillment-core.mjs';

const callback='/hosting/return';
const unwrap=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const wrap=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
async function credential(env,r,token){
 const key=await crypto.subtle.importKey('raw',material(env),'AES-GCM',false,['encrypt','decrypt']);
 const additionalData=enc.encode('netlify:'+r.order_id+':'+r.epoch);
 if(token){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  return wrap(iv)+'.'+wrap(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,enc.encode(token)));
 }
 if(!r.credential||r.credential_until<=now())fail('Reconnect your Netlify account to continue.');
 const [iv,data]=r.credential.split('.');
 return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unwrap(iv),additionalData},key,unwrap(data)));
}
const eligible=r=>active(r)&&ready(r)&&paid(r);
const cookie='__Host-7d-connect';
export async function connect(db,env,r,url,send){
 if(!eligible(r)||env.DELIVERY_ORIGIN!==url.origin||!config(env).host||!config(env).key)fail('Hosting setup is not available.');
 const state=newCode(),binding=newCode();
 await db.run('UPDATE fulfillment SET oauth_hash=?,oauth_until=unixepoch()+600 WHERE order_id=?',await digest(state+':'+binding),r.order_id);
 return send(null,303,{Location:n.netlifyAuthUrl({clientId:env.NETLIFY_CLIENT_ID,redirectUri:url.origin+callback,state}),
  'Set-Cookie':cookie+'='+binding+'; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax',
  'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; form-action 'self' https://app.netlify.com"});
}
export async function oauthReturn(db,env,request,url,send){
 const state=url.searchParams.get('state'),code=url.searchParams.get('code');
 const binding=(request.headers.get('Cookie')||'').split(/; */).find(x=>x.startsWith(cookie+'='))?.slice(cookie.length+1);
 if(url.origin!==env.DELIVERY_ORIGIN||!binding||!state||!code||request.method!=='GET')fail('Authorization was cancelled or expired. Return to your invitation.',400);
 const hash=await digest(state+':'+binding);
 const r=await db.one(base+' WHERE f.oauth_hash=? AND f.oauth_until>unixepoch()',hash);
 if(!eligible(r))fail('This authorization is no longer valid.',403);
 requireChange(await db.run('UPDATE fulfillment SET oauth_hash=NULL,oauth_until=NULL WHERE order_id=? AND oauth_hash=?',r.order_id,hash));
 try{
  const result=await n.exchangeNetlifyCode({clientId:env.NETLIFY_CLIENT_ID,clientSecret:env.NETLIFY_CLIENT_SECRET,redirectUri:url.origin+callback,code});
  if(!result.accessToken)fail();
  const stored=await credential(env,r,result.accessToken);
  requireChange(await db.run(`UPDATE fulfillment SET credential=?,credential_until=?,problem=NULL
    WHERE order_id=? AND epoch=? AND paused=0`,stored,now()+Math.min(result.expiresIn||604800,604800),r.order_id,r.epoch));
  return send(null,303,{Location:await grant(db,r),'Set-Cookie':cookie+'=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax','Referrer-Policy':'no-referrer'});
 }catch{fail('Connection unsuccessful. Reopen your invitation to try again.',502)}
}

const button=(action,label,body='')=>'<form method="post">'+body+'<button name="action" value="'+action+'">'+label+'</button></form>';
export async function hostingPanel(env,r){
 if(!eligible(r))return '';
 const report=r.checks?'<details><summary>Launch checks</summary><ul>'+JSON.parse(r.checks).map(c=>'<li>'+e(c.name)+' · '+e(c.detail)+'</li>').join('')+'</ul></details>':'';
 const start='<section class="card"><h2>Launch in your account</h2>';
 if(r.live_url&&!r.problem)return start+'<p>Verified · <a rel="noreferrer" href="'+e(r.live_url)+'">'+e(r.live_url)+'</a></p><p>Manage billing and renewals in your Netlify account. You can revoke the 7D connection in Netlify.</p>'+report+(r.credential?button('disconnect','Remove saved connection'):'')+'</section>';
 if(!config(env).host||!config(env).origin||!config(env).key)return start+'<p>7D needs to finish the hosting connection. Your files are available now.</p></section>';
 let out=start+(r.problem?'<p class="note">'+e(r.problem)+'</p>':'');
 if(!r.credential||r.credential_until<=now())return out+'<p>Sign in to your own Netlify account. You choose the team and approve publication. You control domain purchases, plan costs and renewals.</p>'+button('connect','Connect Netlify')+'</section>';
 if(!r.site_id){
  try{
   const teams=await n.listNetlifyTeams({accessToken:await credential(env,r)});
   out+=button('publish','Create site and publish','<label>Your Netlify team<select name="team" required><option value="">Choose a team</option>'+teams.map(t=>'<option value="'+e(t.slug)+'">'+e(t.name)+'</option>').join('')+'</select></label>'+
     '<label>Site name · .netlify.app<input required pattern="[a-z0-9][a-z0-9\\-]{2,51}" name="name" value="'+e(r.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,40)+'-'+r.order_id.slice(0,6))+'"></label>'+consent);
  }catch{out+='<p>Unable to load teams. Disconnect and reconnect Netlify.</p>'}
 }else if(!r.deploy_id||r.published_release!==r.release_id)out+=button('publish','Publish approved version to '+e(r.site_name),consent);
 else{
  out+='<p>Hosting · '+e(r.site_name)+'.netlify.app</p>';
  if(!r.domain_mode)out+=button('domain','Continue','<label>Website address<select name="mode"><option value="existing">I own a domain</option><option value="new">Buy a domain in my account</option><option value="subdomain">Use the included Netlify address</option></select></label><label>Domain name, if applicable<input name="domain" placeholder="example.com"></label><p>Only enter a domain you control or plan to register. Existing websites and business email may depend on current DNS records.</p><label class="check"><input name="owned" value="yes" type="checkbox">For an existing domain, I own it and authorize connecting it to this project.</label>');
  else if(r.domain){
   const guide=n.netlifyDomainInstructions({domain:r.domain,siteName:r.site_name,mode:r.domain_mode,managedDns:r.domain_mode==='new'});
   out+='<h3>'+e(r.domain)+'</h3><p><a href="https://app.netlify.com/projects/'+e(r.site_name)+'/domain-management" target="_blank" rel="noreferrer">Open Netlify domain settings</a></p>'+
    '<ol>'+guide.steps.map(step=>'<li>'+e(step)+'</li>').join('')+'</ol>'+
    (r.domain_mode==='existing'?'<ul>'+guide.records.map(x=>'<li>'+e(x.type+' '+x.host+' → '+x.value+(x.fallback?' (fallback only)':''))+'</li>').join('')+'</ul>':'');
  }
  out+=report;
  out+=button('check','Check launch now');
  if(r.domain_mode&&!r.live_url)out+=button('resetDomain','Change address instructions');
 }
 return out+'<hr>'+button('disconnect','Remove saved connection')+'</section>';
}
const consent='<label class="check"><input type="checkbox" name="publish" value="yes" required>I authorize publishing this approved version publicly in my account.</label>';

export async function launch(db,env,r,f){
 if(!eligible(r))fail();
 const action=f.get('action');
 if(action==='disconnect'){
  await db.run('UPDATE fulfillment SET credential=NULL,credential_until=NULL,oauth_hash=NULL WHERE order_id=?',r.order_id);
  return;
 }
 const accessToken=await credential(env,r);
 const opts={accessToken,siteId:r.site_id};
 if(action==='publish'){
  if(f.get('publish')!=='yes'||r.deploy_id&&r.published_release===r.release_id)fail();
  const {siteZip}=await archive(db,r);
  if(!r.site_id){
   const accountSlug=field(f,'team',120,true),name=field(f,'name',52,true);
   if(!/^[a-z0-9][a-z0-9-]{1,50}[a-z0-9]$/.test(name)||!(await n.listNetlifyTeams({accessToken})).some(t=>t.slug===accountSlug))fail('Choose an available team and valid site name.');
   const site=await n.createNetlifySite({accessToken,accountSlug,name});
   requireChange(await db.run('UPDATE fulfillment SET site_id=?,site_name=?,team=? WHERE order_id=? AND site_id IS NULL',site.id,site.name,accountSlug,r.order_id));
   opts.siteId=site.id;
  }
  const deployed=await n.deployNetlifyZip({...opts,zip:siteZip});
  await db.run(`UPDATE fulfillment SET deploy_id=?,published_release=?,problem=NULL,live_url=NULL,next_check=0,
   touched=unixepoch() WHERE order_id=? AND release_id=?`,deployed.id,r.release_id,r.order_id,r.release_id);
 }else if(action==='domain'){
  const mode=f.get('mode');
  if(!r.deploy_id||r.domain_mode||!['existing','new','subdomain'].includes(mode))fail();
  let domain;
  try{domain=mode==='subdomain'?null:n.normalizeDomain(field(f,'domain',253,true))}catch{fail('Enter the domain only, for example example.com.',400)}
  if(mode==='existing'){
   if(f.get('owned')!=='yes')fail('Confirm your authority to connect this domain.',400);
   await n.attachNetlifyDomain({...opts,domain});
  }
  await db.run('UPDATE fulfillment SET domain=?,domain_mode=?,problem=NULL,next_check=0,touched=unixepoch() WHERE order_id=?',domain,mode,r.order_id);
 }else if(action==='resetDomain'){
  if(r.live_url)fail();
  await db.run("UPDATE fulfillment SET domain=NULL,domain_mode=NULL,problem='Check any previous domain assignment in Netlify.',checks=NULL WHERE order_id=?",r.order_id);
 }else if(action==='check')await verify(db,env,r);
 else fail();
}
export async function verify(db,env,r){
 if(!eligible(r)||!r.deploy_id||r.published_release!==r.release_id)return;
 const opts={siteId:r.site_id,deployId:r.deploy_id,accessToken:await credential(env,r)};
 const deployment=await n.getNetlifyDeploy(opts);
 if(deployment.state==='error'||deployment.state==='failed'){
  await db.run("UPDATE fulfillment SET deploy_id=NULL,problem='Deploy failed. Review your Netlify project and retry.' WHERE order_id=?",r.order_id);return;
 }
 if(deployment.state!=='ready'||!r.domain_mode){
  await db.run('UPDATE fulfillment SET problem=?,next_check=unixepoch()+900 WHERE order_id=?',deployment.state==='ready'?'Choose a website address to finish.':'Publishing in progress.',r.order_id);return;
 }
 const site=await n.getNetlifySite(opts);
 if(site.name!==r.site_name||(site.publishedDeployId&&site.publishedDeployId!==r.deploy_id)){
  await db.run("UPDATE fulfillment SET problem='Check the published version in Netlify.',next_check=unixepoch()+1800 WHERE order_id=?",r.order_id);return;
 }
 if((site.customDomain||null)!==(r.domain||null)){
  await db.run("UPDATE fulfillment SET problem='Finish or check domain setup in Netlify.',next_check=unixepoch()+1800 WHERE order_id=?",r.order_id);return;
 }
 const proof=await n.verifyNetlifySite({...opts,siteName:r.site_name,domain:r.domain||undefined,expectedText:r.release_id});
 const url='https://'+(r.domain||r.site_name+'.netlify.app');
 const updates=[db.statement(`UPDATE fulfillment SET checked=unixepoch(),checks=?,live_url=?,problem=?,next_check=unixepoch()+?
  WHERE order_id=? AND epoch=? AND release_id=? AND deploy_id=? AND paused=0`,JSON.stringify(proof.checks),proof.ok?url:null,
  proof.ok?null:'Check DNS, HTTPS and site content.',proof.ok?86400:1800,r.order_id,r.epoch,r.release_id,r.deploy_id)];
 if(proof.ok)updates.push(
  db.statement("UPDATE prospects SET stage='Published',revision=revision+1 WHERE id=? AND stage NOT IN ('Published','Closed / Not interested') AND EXISTS(SELECT 1 FROM fulfillment WHERE order_id=? AND live_url=?)",r.prospect_id,r.order_id,url),
  db.statement("UPDATE sales_pilot_prospects SET status='launched',follow_up='',revision=revision+1 WHERE prospect_id=? AND status NOT IN ('opted_out','declined','launched') AND EXISTS(SELECT 1 FROM fulfillment WHERE order_id=? AND live_url=?)",r.prospect_id,r.order_id,url));
 await db.batch(updates);
}

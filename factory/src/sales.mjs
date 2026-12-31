import {address} from './fulfillment-core.mjs';
import {escape as e, qualifying, offerPrice as money, field, Problem} from './model.mjs';
import {boundedForm, digest} from './auth.mjs';
import {accepted,labels,relationship,record} from './optional.mjs';
import {shell,select} from './views.mjs';
import {reconcile, checkoutReady} from './orders.mjs';

const day = (t=Date.now())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago'}).format(t);
const home='/admin/sales';
const link=(url,title)=>'<a href="'+e(url)+'">'+e(title)+'</a>';
const input=(name,label,value='',type='text')=>'<label>'+label+'<input type="'+type+'" name="'+name+'" value="'+e(value)+'"></label>';
const form=(action,body,title)=>'<form method="post" action="'+action+'">'+body+'<button>'+title+'</button></form>';
const page=(title,body)=>shell(title,'<p>'+(title==='Daily sales'?'':link(home,'Daily sales')+' · ')+link('/admin/pilot','Sales pilot')+'</p><h1>'+e(title)+'</h1>'+body,{admin:true});
const closed=p=>['Published','Closed / Not interested','In production','Ready for approval'].includes(p.stage) ||
 ['declined','opted_out','paid','launched'].includes(p.status)||accepted(p)||p.verification==='independent';
export function score(p) {
 return closed(p)?0:(p.verification==='owner_confirmed_none'?30:qualifying.includes(p.verification)?20:0)
  +(p.phone?10:0)+(p.email?10:0)+(p.sources?10:0)+(p.approved?20:0)
  +(p.visits?5:0)+(p.opens?5:0)+(p.designs?10:0);
}
const query=`SELECT p.*,s.status,s.follow_up,o.state,o.setup,o.commission,o.rep,o.bookkeeping,o.upgrade,o.id AS proposal,
 (SELECT count(*) FROM evidence WHERE prospect_id=p.id) sources,
 (SELECT count(*) FROM previews WHERE prospect_id=p.id AND approved=1) approved,
 coalesce(a.visits,0) visits,coalesce(a.opens,0) opens,coalesce(a.designs,0) designs
 FROM prospects p LEFT JOIN sales_pilot_prospects s ON s.prospect_id=p.id
 LEFT JOIN proposals o ON o.prospect_id=p.id AND o.state<>'void'
 LEFT JOIN (SELECT v.prospect_id,sum(i.visits) visits,sum(i.opens) opens,sum(i.designs) designs
 FROM interest i JOIN previews v ON v.id=i.preview_id WHERE day>=? GROUP BY v.prospect_id) a ON a.prospect_id=p.id`;
function report(rows){
 const groups=new Map();
 for(const p of rows){
  if(!p.status&&!p.state)continue;
  const rep=(p.rep??p.salesperson)||'Unassigned';
  if(!groups.has(rep))groups.set(rep,{total:0,paid:0,gifts:0,pledged:0,sales:0,fees:0});
  const g=groups.get(rep);g.total++;
  if(p.state==='gift')g.gifts++;
  if(p.state==='pledged')g.pledged++;
  if(p.state==='paid'||(!p.state&&['paid','launched'].includes(p.status)))g.paid++;
  if(p.state==='paid'){g.sales+=p.setup;g.fees+=Math.round(p.setup*p.commission/10000)}
 }
 return '<h2>Conversion by salesperson</h2><p>Paid ÷ pilot and proposal records. Dollar totals include Stripe payments and manually confirmed receipts. Commission is estimated per sale before refunds.</p><div class="grid">'+
 Array.from(groups,([rep,g])=>'<div class="card"><h3>'+e(rep)+'</h3><strong>'+g.paid+' / '+g.total+' converted · '+Math.round(100*g.paid/g.total)+'%</strong><br>'+g.gifts+' gifts · '+g.pledged+' awaiting payment<br>'+money(g.sales)+' collected · '+money(g.fees)+' commission</div>').join('')+'</div>';
}
function queue(rows,settings,offer,url,env){
 const active=rows.filter(p=>!closed(p));
 const due=p=>!!p.follow_up&&p.follow_up<=day();
 const hot=p=>p.designs>0||p.visits>=3||p.opens>=2;
 const mode=url.searchParams.get('show');
 const visible=active.filter(p=>mode==='due'?due(p):mode==='hot'?hot(p):true)
 .sort((a,b)=>due(b)-due(a)||(due(a)?a.follow_up.localeCompare(b.follow_up):0)||hot(b)-hot(a)||score(b)-score(a)||a.name.localeCompare(b.name));
 const start=Math.max(0,parseInt(url.searchParams.get('start'))||0);
 const nav=n=>home+'?show='+(mode==='hot'||mode==='due'?mode:'all')+'&start='+n;
 return page('Daily sales','<p>'+day()+' · Central time · '+(checkoutReady(env)?'Checkout configured':'Checkout off')+'</p>'+
 '<div class="actions">'+link(home,'All active ('+active.length+')')+link(home+'?show=due','Due or overdue ('+active.filter(due).length+')')+
 link(home+'?show=hot','Interest alerts ('+active.filter(hot).length+')')+link('#reports','Reports & pricing')+'</div>'+
 '<details style="margin-top:1rem"><summary>How priorities work</summary>Up to 30 for verification, 10 each for phone, email and evidence, 20 for approval, 5 each for showcase visits and demo clicks, 10 for Design Now clicks. Alerts flag 3 visits, 2 demo clicks or a design click in seven calendar days. Visits can include staff and repeat viewers.</details>'+
 '<ul class="plain card priorities">'+(visible.slice(start,start+30).map(p=>'<li><div class="bar"><div><strong>'+link(home+'/'+p.id,p.name)+'</strong> · '+score(p)+'/100<br><small>'+e([p.location,p.salesperson||'Unassigned',p.status||p.stage].join(' · '))+'</small></div><div>'+
 (due(p)?'<b>Due '+e(p.follow_up)+'</b>':p.follow_up?'Next '+e(p.follow_up):p.approved?'Approved for presentation':'Review preview first')+
 (hot(p)?' · <strong>High interest</strong>':'')+'<br><small>'+p.visits+' visits · '+p.opens+' opens · '+p.designs+' design clicks</small></div></div></li>').join('')||'<li>Nothing in this queue.</li>')+'</ul>'+
 (start?link(nav(Math.max(0,start-30)),'Previous'):'')+' '+(visible.length>start+30?link(nav(start+30),'Next 30'):'')+
 '<section id="reports">'+report(rows)+'<h2>Packages</h2><p>Package 1 · '+money(offer.setup_cents)+' suggested · '+money(offer.monthly_cents)+'/month optional · '+link('/admin/pilot','Edit pilot offer')+'</p>'+
 '<div class="card">'+form(home,input('revision','',settings.revision,'hidden')+input('setup','Package 2 setup ($, leave blank to disable)',settings.second_setup?settings.second_setup/100:'')+
 input('monthly','Optional monthly ($)',settings.second_monthly/100)+'<label>Package 2 scope<textarea name="scope">'+e(settings.second_scope)+'</textarea></label>'+
 input('commission','Commission on new setup sales (%)',settings.commission/100),'Save pricing')+'</div></section>'+
 '<h2>Payment and gift history</h2><p>'+rows.filter(p=>p.state==='paid').length+' paid proposals · '+rows.filter(p=>p.state==='gift').length+' gifts · '+rows.filter(p=>p.state==='pledged').length+' awaiting payment</p>'+rows.filter(p=>p.proposal).map(p=>'<p>'+link(home+'/'+p.id,p.name)+' · '+labels[p.state]+' · '+money(p.state==='gift'?0:p.setup)+' · Bookkeeping '+e(p.bookkeeping)+' · Package 2 '+e(p.upgrade)+'</p>').join(''));
}

export const tracker=`if(!navigator.webdriver && navigator.globalPrivacyControl!==true && navigator.doNotTrack!=='1'){
 const record=kind=>navigator.sendBeacon('/interest/'+location.pathname.split('/').pop()+'/'+kind,'1');
 let timer;
 function watch(){clearTimeout(timer);if(!document.hidden)timer=setTimeout(()=>{record('visits');document.removeEventListener('visibilitychange',watch)},2500)}
 document.addEventListener('visibilitychange',watch);watch();
 document.querySelectorAll('.actions a').forEach(a=>a.addEventListener('click',()=>record(a.pathname.startsWith('/design/')?'designs':'opens'),{once:true}));
}`;
export async function interest(db,request,id,kind,limit){
 if(!/bot|spider|crawler|preview|facebookexternalhit/i.test(request.headers.get('user-agent')||'')){
  await limit(db,'interest:'+await digest(request.headers.get('CF-Connecting-IP')||'local'),100,3600);
  await db.run(`INSERT INTO interest(preview_id,day,${kind},updated) SELECT id,?,1,unixepoch() FROM previews WHERE approved=1 AND id=?
   ON CONFLICT(preview_id,day) DO UPDATE SET ${kind}=${kind}+1,updated=unixepoch()`,day(),id);
 }
}

export async function sales(db,request,url,env,helpers){
 const {send,redirect,missing,pilotNumber,pilotRevision,dateField}=helpers;
 const id=url.pathname.split('/')[3];
 const settings=await db.one('SELECT * FROM sales_settings WHERE id=1');
 const offer=await db.one('SELECT * FROM sales_pilot_offer WHERE id=1');
 const since=day(Date.now()-6*86400000);
 const f=request.method==='POST'?await boundedForm(request):null;
 if(!id){
  if(!f)return send(queue(await db.all(query,since),settings,offer,url,env));
  const setup=f.get('setup')?pilotNumber(f,'setup',50,99999999,true):null;
  const result=await db.run('UPDATE sales_settings SET second_setup=?,second_monthly=?,second_scope=?,commission=?,revision=revision+1 WHERE id=1 AND revision=?',
   setup,pilotNumber(f,'monthly',0,1000000,true),field(f,'scope',1000,!!setup),pilotNumber(f,'commission',0,10000,true),pilotRevision(f));
  if(!result.meta.changes)throw new Problem(409,'Pricing changed. Reload before editing.');
  return redirect(home+'#reports');
 }
 const p=await db.one(query+' WHERE p.id=?',since,id);
 if(!p)return missing();
 const previews=await db.all('SELECT id,label FROM previews WHERE prospect_id=? AND approved=1 ORDER BY label',id);
 const back=home+'/'+id;
 const proposal=p.proposal?await db.one('SELECT * FROM proposals WHERE id=?',p.proposal):null;
 if(f){
  const action=f.get('action');
  if(['received','relationship'].includes(action)){await record(db,proposal,f,helpers.actor);return redirect(back)}
  if(action==='refresh'&&proposal?.session){await reconcile(db,env,proposal);return redirect(back)}
  if(action==='void'&&proposal?.state==='open'&&f.get('id')===proposal.id){
   await db.run("UPDATE proposals SET state='void' WHERE id=? AND state='open'",proposal.id);
   return redirect(back);
  }
  if(closed(p))throw new Problem(409,'Sales outreach is closed.');
  if(action==='schedule'){
   const date=dateField(f,'follow_up');
   await db.run(`INSERT INTO sales_pilot_prospects(prospect_id,follow_up) VALUES(?,?)
    ON CONFLICT(prospect_id) DO UPDATE SET follow_up=excluded.follow_up,revision=revision+1
    WHERE status NOT IN ('declined','opted_out','paid','launched')`,id,date);
   return redirect(back);
  }
  const v=previews.find(v=>v.id===f.get('preview'));
  const tier=f.get('package');
  if(action!=='quote'||!v||!qualifying.includes(p.verification)||proposal||!['1','2'].includes(tier)||
    (tier==='2'&&!settings.second_setup)||f.get('revision')!==offer.revision+'-'+settings.revision)
    throw new Problem(409,'Review pricing, approval and any existing proposal before creating another.');
  const basic=tier==='1';
  const recipient=field(f,'recipient',254),order=crypto.randomUUID();
  if(recipient&&(!address(recipient)||f.get('verifiedRecipient')!=='yes'))throw new Problem(400,'Verify the delivery email, or leave it blank for a private link.');
  await db.batch([db.statement(`INSERT INTO proposals(id,prospect_id,preview_id,package,setup,monthly,scope,days,revisions,rep,commission,expires)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,unixepoch()+1209600)`,order,id,v.id,Number(tier),basic?offer.setup_cents:settings.second_setup,
   basic?offer.monthly_cents:settings.second_monthly,basic?offer.scope:settings.second_scope,offer.business_days,offer.revisions,p.salesperson,settings.commission),
   db.statement('UPDATE fulfillment SET recipient=? WHERE order_id=?',recipient,order)]);
  return redirect(back);
 }
 const hidden=a=>input('action','',a,'hidden');
 let body='<p>'+link('/admin/prospect/'+id,'Business & approvals')+(p.status?' · '+link('/admin/pilot/'+id,'Pilot & email'):'')+'</p>';
 if(proposal){
  const href=url.origin+'/proposal/'+proposal.id;
  body+='<div class="card"><h2>Package '+proposal.package+' · '+labels[proposal.state]+'</h2><p>'+money(proposal.state==='gift'?0:proposal.setup)+' · '+link(href,'Review printable proposal')+'</p><code>'+e(href)+'</code>'+
    (proposal.state==='open'?form(back,hidden('void')+input('id','',proposal.id,'hidden'),'Withdraw proposal'):proposal.state==='pending'?form(back,hidden('refresh'),'Check Stripe payment'):'')+'</div>';
 }
 if(proposal&&accepted(proposal))body+='<p>'+link('/admin/fulfillment#o-'+proposal.id,'Manage website delivery')+'</p>';
 if(proposal)body+=relationship(proposal,back,!['opted_out','declined'].includes(p.status));
 if(closed(p))return send(page(p.name,body+'<p>Outreach closed.</p>'));
 if(p.salesperson.toLowerCase()===helpers.actor.toLowerCase() && await db.one('SELECT 1 FROM call_logs WHERE prospect_id=?',id))body+='<p>'+link('/admin/calls?id='+id,'Call back & log notes')+'</p>';
 body+='<div class="grid"><div class="card"><h2>Next contact</h2>'+form(back,hidden('schedule')+input('follow_up','Central date · clear to remove',p.follow_up,'date'),'Save reminder')+
 '<p>'+e([p.phone,p.email].filter(Boolean).join(' · '))+'</p></div><div class="card"><h2>Last seven days</h2>'+score(p)+'/100 priority · '+p.visits+' visits · '+p.opens+' preview clicks · '+p.designs+' design clicks</div></div>';
 if(!previews.length)return send(page(p.name,body+'<p>Review and approve a preview to unlock sharing and proposals.</p>'));
 body+='<h2>Conversation starters</h2><p>Review before use. Text only with permission.</p>';
 for(const v of previews){
  const address=url.origin+'/showcase/'+v.id;
  const focus=/pool/i.test(p.industry)?'pool service requests':/tree/i.test(p.industry)?'tree work estimates':/landscap|lawn/i.test(p.industry)?'yard care requests':'requests for '+p.industry.toLowerCase();
  body+='<div class="card"><h3>'+e(v.label)+'</h3>'+link(address,'Showcase')+(env.CARDS?' · '+link('/card/'+v.id+'.jpg','Sharing image'):'')+
   '<p><b>Call</b> · Hi, this is '+e(offer.sender)+' from 7D Business Solutions. I put together a website idea for '+e(p.name)+' in '+e(p.location)+'. Could I send you a link to see how customers could reach you about '+e(focus)+'?</p>'+
   '<label>Text after permission<textarea readonly>'+e('Here’s the website concept for '+p.name+'. If it’s worth '+money(offer.setup_cents)+' to you, I’d appreciate it. Otherwise it’s a gift. Which service should customers see first? '+address+' — '+offer.sender+', 7D')+'</textarea></label>'+
   '<p><b>Follow-up</b> · Would a call or a text be easier for handling '+e(focus)+' while you’re on a job?</p></div>';
 }
 if(!proposal)body+='<h2>New proposal</h2><div class="card">'+form(back,hidden('quote')+input('revision','',offer.revision+'-'+settings.revision,'hidden')+
  select('preview','Approved version',Object.fromEntries(previews.map(v=>[v.id,v.label])))+
  select('package','Offer',{1:'Package 1 · optional '+money(offer.setup_cents),...(settings.second_setup?{2:'Package 2 · '+money(settings.second_setup)}:{})})+
  input('recipient','Private delivery email (optional)','','email')+
  '<label class="check"><input type="checkbox" name="verifiedRecipient" value="yes">I verified this address and the owner wants delivery emails.</label>'+
  '<p>Valid for 14 days. Review the scope and optional hosting before sharing.</p>','Create proposal')+'</div>';
 return send(page(p.name,body));
}

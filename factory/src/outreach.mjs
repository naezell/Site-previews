import { boundedForm } from './auth.mjs';
import { escape as e, external, pilotEmail, offerPrice, Problem } from './model.mjs';
import { shell } from './views.mjs';

const start = '/admin/start';
// Only linked previews are eligible here. Generated drafts need the full quality review.
const eligible = `p.verification IN ('no_website_found','facebook_only','owner_confirmed_none')
 AND p.stage IN ('Preview generated','Preview reviewed','Ready for outreach')
 AND NOT EXISTS (SELECT 1 FROM sales_pilot_prospects s WHERE s.prospect_id=p.id)
 AND NOT EXISTS (SELECT 1 FROM proposals o WHERE o.prospect_id=p.id AND o.state<>'void')`;
const query = `SELECT p.id,p.name,p.location,p.email,p.phone,p.revision,p.salesperson,v.id preview,v.url,v.approved FROM prospects p
 JOIN previews v ON v.id=(SELECT id FROM previews WHERE prospect_id=p.id AND url IS NOT NULL
 ORDER BY approved DESC,rowid LIMIT 1)
 WHERE ${eligible} AND NOT EXISTS (SELECT 1 FROM call_drafts WHERE prospect_id=p.id) AND p.salesperson IN ('',?)`;
import {phone,email} from './call-tools.mjs';
function card(p, offer, url, actor, sender, mode) {
  const mine = p.salesperson === actor;
  const ready = mine && p.approved;
  const dial = phone(p.phone);
  const recipient = email(p.email);
  const form = '<form method="post" action="'+start+'?via='+mode+'">'+
    '<input type="hidden" name="id" value="'+e(p.id)+'"><input type="hidden" name="revision" value="'+p.revision+'">'+
    '<input type="hidden" name="preview" value="'+e(p.preview)+'">';
  let actions = '';
  if (!ready) {
    actions = form + (p.approved ? '' :
      '<label class="check"><input type="checkbox" required name="review" value="yes">I reviewed the business facts, imagery rights and mobile layout.</label>')+
      '<button name="action" value="take">'+(p.approved?'Reserve for me':'Approve &amp; reserve')+'</button></form>';
  } else {
    const showcase = new URL('/showcase/'+p.preview,url).href;
    const draft = pilotEmail(p,{...offer,sender},showcase);
    if (sender==='the team') draft.body = draft.body.replace('I’m the team with','I’m with').replace('the team\n7D Business Solutions','7D Business Solutions');
    const body = draft.body+'\n\n'+offer.mailing_address+'\n\nThis is a commercial offer. Reply “no thanks” if you’d prefer no follow-up.';
    const mail = 'mailto:'+recipient+'?subject='+encodeURIComponent(draft.subject.replace(/[\r\n]/g,' '))+'&body='+encodeURIComponent(body.replace(/\r?\n/g,'\r\n'));
    const canEmail = recipient && offer.mailing_address.trim();
    actions = '<div class="actions">'+
      (dial?'<a class="button secondary" href="/admin/calls?id='+p.id+'">Call notes</a><a class="button" href="tel:'+dial+'">Call '+e(p.phone)+'</a>':'')+
      (canEmail?'<a class="button" href="'+e(mail)+'">Draft email</a>':'')+
      '</div><p><small>'+e(recipient)+' · <a href="'+e(showcase)+'">Customer link</a></small></p>'+
      '<details><summary>Call opener</summary>Hi, this is '+e(sender)+' with 7D Business Solutions. I made a website preview for '+e(p.name)+'. Could I send you the link? If you think it’s worth '+e(offerPrice(offer.setup_cents))+', I’d appreciate the payment. Otherwise, it’s a gift. Your domain is separate.</details>'+
      form+'<p>Log the result to move on</p><div class="actions">'+
      (dial?'<button name="action" value="called">Called</button><button name="action" value="missed">No answer</button>':'')+
      (canEmail?'<button name="action" value="sent">Email sent</button>':'')+
      '<button class="secondary" name="action" value="release">Release</button></div></form>';
  }
  return '<article class="card"><span class="tag">'+(ready?'Reserved for you':p.approved?'Approved':'Review first')+
    '</span><h2>'+e(p.name)+'</h2><p>'+e([p.location,dial?'Phone':'',recipient?'Email':''].filter(Boolean).join(' · '))+
    '</p><p><a class="button secondary" target="_blank" rel="noopener noreferrer" href="'+e(external(p.url))+'">View preview ↗</a> · <a href="/admin/prospect/'+e(p.id)+'">Record</a></p>'+actions+'</article>';
}

export async function outreach(db, request, url, actor, send, redirect) {
  actor = actor.toLowerCase();
  const mode = ['phone','email'].includes(url.searchParams.get('via')) ? url.searchParams.get('via') : 'all';
  const back = start+'?via='+mode;
  const offer = await db.one('SELECT * FROM sales_pilot_offer WHERE id=1');
  const sender = /^mark/i.test(actor)?'Mark':/^nate/i.test(actor)?'Nate':'the team';
  if (request.method === 'POST') {
    const f = await boundedForm(request);
    const p = await db.one(query+' AND p.id=?',actor,f.get('id'));
    const conflict = () => { throw new Problem(409,'This lead changed or was reserved. Return to Start outreach and refresh.'); };
    if (!p || !external(p.url) || String(p.revision)!==f.get('revision') || p.preview!==f.get('preview')) conflict();
    const action = f.get('action');
    const guard = `id=? AND revision=? AND salesperson=? AND ${eligible} AND NOT EXISTS (SELECT 1 FROM call_drafts WHERE prospect_id=p.id)
      AND EXISTS (SELECT 1 FROM previews WHERE id=? AND prospect_id=p.id AND approved=? AND url=?)`;
    const args = [p.id,p.revision,p.salesperson,p.preview,p.approved,p.url];
    const event = crypto.randomUUID();
    const log = note => db.statement(`INSERT INTO activities(id,prospect_id,actor,note)
      SELECT ?,p.id,?,? FROM prospects p WHERE ${guard}`,event,actor,note,...args);
    const recorded = 'EXISTS (SELECT 1 FROM activities WHERE id=?)';
    if (action==='take') {
      if (!p.approved && f.get('review')!=='yes') throw new Problem(400,'Review the preview first.');
      const [result] = await db.batch([
        log('Reserved for outreach'),
        db.statement(`UPDATE prospects SET salesperson=?,stage='Ready for outreach',revision=revision+1 WHERE id=? AND ${recorded}`,actor,p.id,event),
        db.statement(`UPDATE previews SET approved=1 WHERE id=? AND ${recorded}`,p.preview,event)
      ]);
      if (!result.meta.changes) conflict();
      return redirect(mode==='phone'?'/admin/calls?id='+p.id:back);
    }
    if (!p.approved || p.salesperson!==actor) conflict();
    if (action==='release') {
      if (!(await db.run(`UPDATE prospects AS p SET salesperson='',revision=revision+1 WHERE ${guard}`,...args)).meta.changes) conflict();
      return redirect(back);
    }
    const note = new Map([['called','Called'],['missed','Called – no answer'],['sent','Email sent']]).get(action);
    if (!note || !(action==='sent'?email(p.email)&&offer.mailing_address.trim():phone(p.phone))) conflict();
    const follow = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago'}).format(Date.now()+3*86400000);
    const [result] = await db.batch([
      log(note),
      db.statement(`UPDATE prospects SET stage='Contacted',revision=revision+1 WHERE id=? AND ${recorded}`,p.id,event),
      db.statement(`INSERT INTO sales_pilot_prospects(prospect_id,status,follow_up,notes) SELECT ?,'contacted',?,? WHERE ${recorded}`,p.id,follow,note,event)
    ]);
    if (!result.meta.changes) conflict();
    return redirect(back+'&logged='+p.id);
  }
  const rows = (await db.all(query+' ORDER BY salesperson DESC,v.approved DESC,p.name',actor))
    .filter(p=>external(p.url)&&(phone(p.phone)||email(p.email)));
  const calls = rows.filter(p=>phone(p.phone)), emails = rows.filter(p=>email(p.email));
  const list = mode==='phone'?calls:mode==='email'?emails:rows;
  const offset = Math.max(0,parseInt(url.searchParams.get('offset'))||0);
  const logged = url.searchParams.get('logged');
  const last = logged && await db.one("SELECT id,name FROM prospects WHERE id=? AND salesperson=? AND stage='Contacted'",logged,actor);
  return send(shell('Start outreach','<h1>Start outreach</h1><p class="muted">'+e(actor)+'</p>'+
    '<p><a class="button secondary" href="/admin/calls">Call desk &amp; follow-ups</a></p><nav class="actions">'+[['all','All',rows],['phone','Call',calls],['email','Email',emails]].map(([key,label,items])=>
      '<a class="button '+(mode===key?'':'secondary')+'" href="'+start+'?via='+key+'">'+label+' '+items.length+'</a>').join('')+'</nav>'+
    (last?'<p class="note">Logged '+e(last.name)+' · <a href="/admin/pilot/'+e(last.id)+'">Edit 3-day reminder or record opt-out</a></p>':'')+
    (offer.mailing_address.trim()?'<p></p>':'<p><small>To enable email drafts, <a href="/admin/pilot">add the business mailing address</a>.</small></p>')+
    (list.slice(offset,offset+8).map(p=>card(p,offer,url,actor,sender,mode)).join('')||'<p>No matching first contacts. <a href="/admin/sales">Check follow-ups</a></p>')+
    (offset?'<a href="'+back+'&offset='+Math.max(0,offset-8)+'">Previous</a> ':'')+
    (list.length>offset+8?'<a href="'+back+'&offset='+(offset+8)+'">Next 8</a>':''),
    {admin:true,narrow:true}));
}

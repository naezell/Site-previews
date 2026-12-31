import { boundedForm, digest, newCode } from './auth.mjs';
import { escape as e, field, offerPrice, pilotEmail, Problem } from './model.mjs';
import { shell } from './views.mjs';
import { phone, email, today, after, suggest, results, closed } from './call-tools.mjs';

const home='/admin/calls';
const active = `FROM prospects p
  LEFT JOIN sales_pilot_prospects s ON s.prospect_id=p.id
  LEFT JOIN call_drafts d ON d.prospect_id=p.id
  JOIN previews v ON v.id=(SELECT id FROM previews WHERE prospect_id=p.id AND approved=1 AND url IS NOT NULL ORDER BY rowid LIMIT 1)
  LEFT JOIN call_logs l ON l.rowid=(SELECT rowid FROM call_logs WHERE prospect_id=p.id ORDER BY rowid DESC LIMIT 1)
  WHERE p.salesperson=? AND p.verification IN ('no_website_found','facebook_only','owner_confirmed_none')
  AND (d.actor IS NULL OR d.actor=p.salesperson)
  AND ((p.stage='Ready for outreach' AND s.status IS NULL) OR
       (p.stage IN ('Interested','Contacted') AND s.status IN ('contacted','replied') AND l.id IS NOT NULL))
  AND NOT EXISTS (SELECT 1 FROM proposals WHERE prospect_id=p.id AND state<>'void')`;
const list = `SELECT p.id,p.name,p.location,p.industry,p.phone,p.email,p.revision,v.id preview,
  s.status,s.follow_up,coalesce(s.revision,-1) pilot,d.body,d.stamp,l.contact,l.direct,l.email private_email,l.notes,l.outcome ${active}`;
const dial = p=>phone(p.direct||'')||phone(p.phone);
const intro = p=>[p.name,p.industry,p.location,p.contact?'Ask for '+p.contact:'',
  p.outcome?'Last result: '+results[p.outcome]:'First call'].filter(Boolean).join('. ');
const stop = () => {throw new Problem(409,'The lead changed. Reopen Call desk to check its current status.');};
const page = body => shell('Call desk','<style>[hidden]{display:none!important}#log input,#log select,#log textarea{font-size:16px}#log button{margin-bottom:.5rem}#log textarea{min-height:5rem}#log h2{margin-top:1rem}</style>'+body,{admin:true,narrow:true,script:'<script src="/admin/calls.js" defer></script>'});
const input = (key,label,value,type='text',max=120)=>'<label>'+label+'<input autocomplete="off" type="'+type+'" name="'+key+'" maxlength="'+max+'" value="'+e(value)+'"></label>';
const hidden = (key,value)=>'<input type="hidden" name="'+key+'" value="'+e(value)+'">';
const read = '<button type="button" class="secondary" data-read hidden>Listen</button>';

function form(p,offer,sender){
  const hints=suggest(p.body||'');
  return '<section class="card"><span class="tag">'+(p.body?'Review dictated notes':p.outcome?'Follow-up':'First call')+
    '</span><h2>'+e(p.name)+'</h2><p id="brief">'+e(intro(p))+'</p><div class="actions">'+
    (p.body?'':dial(p)?'<a class="button" href="tel:'+dial(p)+'">Call '+e(p.direct||p.phone)+'</a>':'')+read+
    '<a href="/showcase/'+p.preview+'" target="_blank" rel="noopener">Preview ↗</a></div>'+
    '<p><small>Regular phone call · No recording · Your caller ID may show.</small></p>'+
    (p.notes?'<p class="note">'+e(p.notes)+'</p>':'')+
    '<details><summary>Opening line</summary>Hi, this is '+e(sender)+' with 7D Business Solutions. I made a website preview for '+e(p.name)+'. May I send you the link? If it’s worth '+e(offerPrice(offer.setup_cents))+' to you, I’d appreciate the payment. Otherwise, it’s a gift. Your domain is separate.</details>'+
    '<form id="log" method="post" action="'+home+'">'+['id','revision','pilot','preview','stamp'].map(k=>hidden(k,p[k]??'')).join('')+
    '<h2>Call notes</h2><label>Outcome<select required name="outcome"><option value="">Choose result…</option>'+
    Object.entries(results).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+
    '<label>Notes or keyboard dictation<textarea name="notes" maxlength="1100" rows="3" placeholder="Spoke with Sam. Asked for the preview.">'+e(p.body||'')+'</textarea></label>'+
    '<div class="actions"><button type="button" class="secondary" id="extract" hidden>Fill from notes</button></div><p role="status" id="hint"></p>'+
    '<p><small>Check spelling and digits before saving. These details stay in the private sales dashboard.</small></p>'+
    input('contact','Contact name',hints.contact||p.contact||'')+
    input('email','Contact email',hints.email||p.private_email||'','email',200)+
    input('direct','Preferred callback number',hints.direct||p.direct||'','tel',30)+
    '<p><small>Business listing · '+e([p.phone,p.email].filter(Boolean).join(' · '))+'</small></p>'+
    '<button type="button" class="secondary" id="confirm" hidden>Read details aloud</button>'+
    '<div id="reminder">'+input('follow','Follow-up · Central time',after(3),'date')+
    '<div class="actions">'+[[1,'Tomorrow'],[3,'3 days'],[7,'1 week'],[0,'None']].map(([days,label])=>
      '<button type="button" hidden class="secondary" data-date="'+(days?after(days):'')+'">'+label+'</button>').join('')+'</div></div>'+
    '<p id="warning" role="status"></p><button>Save result &amp; continue</button> · <a href="/admin/prospect/'+p.id+'">Business record</a></form></section>';
}

async function save(db,request,actor,dateField,redirect){
  const f=await boundedForm(request);
  const p=await db.one(list+' AND p.id=?',actor,field(f,'id',36,true));
  if(!p || ['revision','pilot','stamp','preview'].some(k=>String(p[k]??'')!==f.get(k)))stop();
  const outcome=field(f,'outcome',20,true);
  if(!Object.hasOwn(results,outcome))throw new Problem(400,'Choose a call outcome.');
  const contact=field(f,'contact',120), address=field(f,'email',200), direct=field(f,'direct',30), notes=field(f,'notes',1100);
  if((address&&!email(address))||(direct&&!phone(direct))||/[\r\n]/.test(contact+direct+address))throw new Problem(400,'Check the email or ten-digit callback number.');
  const follow=closed(outcome)?'':dateField(f,'follow',outcome==='callback');
  const status=outcome==='opted_out'?'opted_out':closed(outcome)?'declined':
    (['interested','callback'].includes(outcome)||p.status==='replied'?'replied':'contacted');
  const stage=closed(outcome)?'Closed / Not interested':status==='replied'?'Interested':'Contacted';
  const summary=[results[outcome],contact,address,direct,notes].filter(Boolean).join(' · ');
  const id=crypto.randomUUID();
  const ok='EXISTS (SELECT 1 FROM call_logs WHERE id=?)';
  const [result]=await db.batch([
    db.statement(`INSERT INTO activities(id,prospect_id,actor,note)
      SELECT ?,p.id,?,? ${active} AND p.id=? AND p.revision=? AND coalesce(s.revision,-1)=?
      AND coalesce(d.stamp,'')=? AND v.id=?`,id,actor,summary,actor,p.id,p.revision,p.pilot,p.stamp||'',p.preview),
    db.statement(`INSERT INTO call_logs(id,prospect_id,actor,day,outcome,contact,direct,email,notes,next_date)
      SELECT id,prospect_id,actor,?,?,?,?,?,?,? FROM activities WHERE id=?`,today(),outcome,contact,direct,address,notes,follow,id),
    db.statement(`UPDATE prospects SET stage=?,revision=revision+1 WHERE id=? AND ${ok}`,stage,p.id,id),
    db.statement(`INSERT INTO sales_pilot_prospects(prospect_id,status,follow_up,notes) SELECT ?,?,?,? WHERE ${ok}
      ON CONFLICT(prospect_id) DO UPDATE SET status=excluded.status,follow_up=excluded.follow_up,
      revision=revision+1`,p.id,status,follow,summary,id),
    db.statement(`DELETE FROM call_drafts WHERE prospect_id=? AND ${ok}`,p.id,id),
    db.statement(`UPDATE call_sessions SET current_id=NULL,current_revision=NULL WHERE current_id=? AND ${ok}`,p.id,id)
  ]);
  if(!result.meta.changes)stop();
  return redirect(home+'?saved='+id);
}

function receipt(p,offer,url,sender){
  const to=email(p.private_email||p.email);
  let action='';
  if(to && offer.mailing_address.trim()){
    const draft=pilotEmail(p,{...offer,sender},url.origin+'/showcase/'+p.preview);
    if(p.contact)draft.body=draft.body.replace('Hi '+p.name+' team,',()=> 'Hi '+p.contact+',');
    const body=draft.body+'\n\n'+offer.mailing_address+'\n\nThis is a commercial offer. Reply “no thanks” if you’d prefer no follow-up.';
    action='<a class="button secondary" href="mailto:'+e(to)+'?subject='+encodeURIComponent(draft.subject.replace(/[\r\n]/g,' '))+'&amp;body='+encodeURIComponent(body.replace(/\r?\n/g,'\r\n'))+'">Draft email</a>';
  }else if(to)action='<a href="/admin/pilot">Add mailing address to enable email</a>';
  return '<div class="actions">'+action+'<a href="/showcase/'+p.preview+'">Customer link</a> · <a href="/admin/pilot/'+p.id+'">Edit reminder</a></div>';
}

export async function calls(db,request,url,actor,{dateField,send,redirect}){
  actor=actor.toLowerCase();
  if(request.method==='POST')return save(db,request,actor,dateField,redirect);
  const [rows,logs,offer]=await Promise.all([
    db.all(list+' ORDER BY d.stamp IS NULL,s.follow_up IS NULL,s.follow_up,p.name',actor),
    db.all(`SELECT l.*,p.name FROM call_logs l JOIN prospects p ON p.id=l.prospect_id
      WHERE l.actor=? AND l.day=? ORDER BY l.rowid DESC`,actor,today()),
    db.one('SELECT * FROM sales_pilot_offer WHERE id=1')
  ]);
  const sender=/^mark/i.test(actor)?'Mark':/^nate/i.test(actor)?'Nate':'7D';
  const ready=rows.filter(p=>p.body||!p.outcome||(p.follow_up&&p.follow_up<=today()));
  const selected=url.searchParams.get('id');
  const p=selected?rows.find(r=>r.id===selected):ready[0];
  const last=logs.find(l=>l.id===url.searchParams.get('saved'));
  const recent=last&&rows.find(r=>r.id===last.prospect_id);
  const item=r=>'<li><a href="'+home+'?id='+r.id+'">'+e(r.name)+'</a> · '+e(r.body?'Review notes':r.follow_up||'Ready')+'</li>';
  return send(page('<h1>Call desk</h1><p>'+ready.length+' ready · '+logs.length+' logged today · '+logs.filter(l=>l.outcome==='interested').length+' interested</p>'+
    '<div class="actions"><a href="/admin/start?via=phone">Add businesses</a><a href="'+home+'/voice">Voice setup</a><a href="#history">Today’s results</a></div><br>'+
    (last?'<section class="note"><strong>Saved · '+e(last.name)+'</strong><p>'+e(results[last.outcome])+(last.next_date?' · Follow up '+e(last.next_date):' · No reminder')+'</p><p>'+e([last.contact,last.direct,last.email,last.notes].filter(Boolean).join(' · '))+'</p>'+(recent?receipt(recent,offer,url,sender):'')+'</section>':'')+
    (p?form(p,offer,sender):selected?'<p>Unavailable or closed. <a href="'+home+'">Return to queue</a></p>':
    '<section class="card"><h2>Choose a business to call</h2><p>Open a preview, check the details, then approve and reserve it. Come back here after the call to save your notes.</p><a class="button" href="/admin/start?via=phone">Choose a business</a></section>')+
    '<details><summary>Queue &amp; upcoming calls ('+rows.length+')</summary><ul>'+rows.map(item).join('')+'</ul></details>'+
    '<section class="card" id="history"><h2>Today’s results</h2>'+ (logs.map(l=>'<p><a href="/admin/prospect/'+l.prospect_id+'">'+e(l.name)+'</a> · '+e(results[l.outcome])+' · <a href="'+home+'?saved='+l.id+'">Details</a></p>').join('')||'No results saved yet.')+'</section>'));
}

function readBack({contact,email,direct}){
  const marks={'@':'at','.':'dot','-':'dash','_':'underscore','+':'plus'};
  return [contact,email.toLowerCase().split('').map(c=>marks[c]||c).join(' '),
    direct.replace(/[^0-9]/g,'').split('').join(' ')].filter(Boolean).join('. ');
}

export const callScript = `
(()=>{
const form=document.querySelector('#log');
if(form){
 const fields=form.elements;
 const show=(selector,fn)=>document.querySelectorAll(selector).forEach(el=>{
   el.hidden=false; el.addEventListener('click',()=>fn(el));
 });
 const say=text=>{
   speechSynthesis.cancel();
   speechSynthesis.speak(new SpeechSynthesisUtterance(text));
 };
 const hint=document.querySelector('#hint');
 if(window.speechSynthesis && window.SpeechSynthesisUtterance){
   show('[data-read]',()=>say(document.querySelector('#brief').textContent));
   const readBack=${readBack.toString()};
   show('#confirm',()=>say(readBack({contact:fields.contact.value,email:fields.email.value,direct:fields.direct.value})||'No contact details entered'));
 }
 const phone=${phone.toString()};
 const suggest=${suggest.toString()};
 show('#extract',()=>{
   const suggestions=suggest(fields.notes.value);
   let count=0;
   for(const [key,value] of Object.entries(suggestions)){
     if(value&&!fields[key].value){fields[key].value=value;count++}
   }
   hint.textContent=count?'Check the suggested details below.':'No clear new details. Enter them below.';
 });
 show('[data-date]',el=>fields.follow.value=el.dataset.date);
 const refresh=()=>{
   const end=(${closed.toString()})(fields.outcome.value);
   document.querySelector('#reminder').hidden=end;
   fields.follow.required=fields.outcome.value==='callback';
   document.querySelector('#warning').textContent=end?'This will close outreach and clear reminders.':'';
 };
 fields.outcome.addEventListener('change',refresh);
 refresh();
 fields.direct.addEventListener('input',()=>fields.direct.setCustomValidity(fields.direct.value&&!phone(fields.direct.value)?'Enter a ten-digit number.':''));
 window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
}
})();
`;

export async function voiceSetup(db,request,url,actor,send,redirect){
  actor=actor.toLowerCase();
  const path=home+'/voice';
  let token='';
  if(request.method==='POST'){
    const f=await boundedForm(request);
    if(f.get('action')==='stop'){
      await db.run('DELETE FROM call_sessions WHERE actor=?',actor);
      return redirect(path);
    }
    if(f.get('action')!=='start')stop();
    token=newCode();
    await db.run('INSERT OR REPLACE INTO call_sessions(actor,token_hash,expires) VALUES(?,?,unixepoch()+28800)',actor,await digest(token));
  }
  const session=await db.one('SELECT expires FROM call_sessions WHERE actor=? AND expires>unixepoch()',actor);
  const endpoint=url.origin+'/call-shortcut/';
  return send(page('<h1>Voice setup</h1><p><a href="'+home+'">Back to calls</a></p>'+
    '<section class="card"><h2>Lunch break</h2><p>Use the regular Call button. After hanging up, tap Notes and use the iPhone keyboard microphone or type. Tap Fill from notes and check every detail before saving.</p>'+
    '<p>Twilio is disconnected. No audio is recorded by this app.</p></section>'+
    '<section class="card"><h2>Optional Siri shortcuts</h2><p>Set up and test while parked. Use only approved businesses reserved for you. A session key lasts eight hours and works like a password. Keep it private.</p>'+
    (session?'<p>Active until '+e(new Date(session.expires*1000).toLocaleString('en-US',{timeZone:'America/Chicago'}))+' Central.</p>':'')+
    (token?'<label>Copy once · Authorization header<input readonly value="Bearer '+token+'"></label>':'')+
    '<form method="post" class="actions"><button name="action" value="start">'+(session?'Replace key':'Create session key')+'</button>'+
    (session?'<button name="action" class="secondary" value="stop">End session</button>':'')+'</form></section>'+
    '<section class="card"><h2>On your iPhone</h2><p>Create three shortcuts in Shortcuts. Each uses Get Contents of URL with POST, a header named Authorization containing the full Bearer value above, and a Form body. Replace the header when you start a new session.</p>'+
    '<ol><li><strong>Next prospect</strong><p>'+e(endpoint)+'next</p>Speak the returned text. Repeating this reads the same business until you log notes.</li>'+
    '<li><strong>Call prospect</strong><p>'+e(endpoint)+'number</p>If the result matches a US phone number beginning with +1, use the Call action with that number. Otherwise speak the result and stop.</li>'+
    '<li><strong>Log prospect</strong><p>After hanging up, use Dictate Text, then POST to '+e(endpoint)+'note with form field “notes” set to Dictated Text. Speak the response. If someone declines, select Not interested or Do not contact when reviewing the draft.</p></li></ol>'+
    '<p>Dictation removes the lead from this voice queue. Review it at the call desk before any further contact. Saving a result requires confirmation there. Stop if Siri asks you to unlock while driving.</p></section>'));
}

// A short-lived capability for three actions only. No dashboard access, email sending or outbound calls.
export async function shortcut(db,request,send){
  const auth=request.headers.get('Authorization')||'';
  const respond=(body,status=200)=>send(body,status,{'Content-Type':'text/plain; charset=utf-8'});
  if(request.method!=='POST'||!/^Bearer [A-Za-z0-9_-]{24}$/.test(auth))return respond('Session required.',401);
  const hash=await digest(auth.slice(7));
  const session=await db.one('SELECT * FROM call_sessions WHERE token_hash=? AND expires>unixepoch()',hash);
  if(!session)return respond('Session expired.',401);
  const action=new URL(request.url).pathname.split('/').pop();
  const actor=session.actor;
  const rows=await db.all(list+" AND s.status IS NULL AND d.stamp IS NULL ORDER BY p.name",actor);
  let p=rows.find(x=>x.id===session.current_id && x.revision===session.current_revision);
  if(action==='next'&&!p){
    p=rows.find(dial);
    if(!p)return respond('No reserved first calls left.');
    const r=await db.run('UPDATE call_sessions SET current_id=?,current_revision=? WHERE token_hash=? AND expires>unixepoch()',p.id,p.revision,hash);
    if(!r.meta.changes)return respond('Session expired.',401);
  }
  if(!p)return respond('Ask for the next prospect first.');
  if(action==='next')return respond(intro(p));
  if(action==='number')return respond(dial(p));
  if(action!=='note')return respond('Unknown action.',404);
  const notes=field(await boundedForm(request,6000),'notes',1100,true);
  const result=await db.run(`INSERT INTO call_drafts(prospect_id,actor,stamp,body)
    SELECT p.id,?,?,? ${active} AND p.id=? AND p.revision=? AND d.stamp IS NULL AND s.status IS NULL
    AND EXISTS (SELECT 1 FROM call_sessions WHERE token_hash=? AND current_id=p.id AND current_revision=p.revision AND expires>unixepoch())
    ON CONFLICT DO NOTHING`,actor,crypto.randomUUID(),notes,actor,p.id,p.revision,hash);
  if(!result.meta.changes)return respond('Check the call desk before continuing.');
  const details=readBack(suggest(notes));
  return respond('Notes saved for review.'+(details?' I heard: '+details+'. Check before using.':' No clear contact details detected.'));
}

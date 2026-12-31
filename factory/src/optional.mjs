import {escape as e,field,offerPrice as money,Problem} from './model.mjs';
import {digest,newCode} from './auth.mjs';
import {select} from './views.mjs';

export const labels={gift:'Gift accepted',pledged:'Awaiting voluntary payment',paid:'Paid',open:'Open',pending:'Checkout started'};
export const accepted=q=>['gift','pledged','paid'].includes(q?.state);
const stages={none:'No opportunity yet',interested:'Interested',contacted:'Contacted',quoted:'Quoted',won:'Won',lost:'Closed'};
export function giftOffer(q,online){
 if(q.package!==1||q.state!=='open')return '';
 return '<section class="card"><h2>Keep the website either way</h2><p>If you like it and think it’s worth '+money(q.setup)+', we’d appreciate your payment. Otherwise, consider it a gift. Both choices include the same website files, agreed changes and a publishing guide. After confirmed payment, we also guide publishing in your hosting account. You control domain registration, renewals and hosting costs. No 7D subscription is required.</p>'+
 (online?'':'<form method="post"><button name="choice" value="pledged">I’d like to pay '+money(q.setup)+'</button><p>Arrange payment directly with 7D. No charge or obligation today.</p></form>')+
 '<form method="post"><button class="secondary" name="choice" value="gift">Accept as a gift · $0</button></form></section>';
}
export async function choose(db,q,choice,online){
 if(q.package!==1||q.state!=='open'||!['gift','pledged'].includes(choice)||(online&&choice==='pledged'))throw new Problem(409,'This option is unavailable.');
 const key=newCode();
 const saved=await db.run(`UPDATE proposals SET state=?,choice_at=unixepoch(),receipt_hash=?
 WHERE id=? AND state='open' AND expires>unixepoch() AND EXISTS(SELECT 1 FROM previews WHERE id=? AND approved=1)`,choice,await digest(key),q.id,q.preview_id);
 if(!saved.meta.changes)throw new Problem(409,'Offer has changed. Please reload.');
 return '/proposal/'+q.id+'?receipt='+key;
}
export const thanks='<p>After you’ve seen the finished site, would you share a brief testimonial or introduce us to another business owner? Both are optional.</p>';
export function feedback(){
 return '<details><summary>Optional feedback and referrals</summary>'+thanks+
 '<form method="post"><label>Testimonial for our team<textarea maxlength="1000" name="feedback"></textarea></label><label>Referral or introduction you’d like to make (please omit private contact details)<textarea maxlength="500" name="referral"></textarea></label><button name="action" value="feedback">Send to 7D</button></form></details>';
}
export function relationship(q,back,allow){
 const confirm=q.state==='pledged'||q.state==='open'&&q.package===1;
 return '<section class="card"><h2>Customer relationship</h2>'+
 (confirm?'<form method="post" action="'+back+'"><input type="hidden" name="id" value="'+q.id+'"><label class="check"><input type="checkbox" name="verified" value="yes" required>I verified receipt of '+money(q.setup)+' outside Stripe.</label><button name="action" value="received">Record payment</button></form>':'')+
 (accepted(q)?'<p>Deliver the source files, customer guide and agreed changes regardless of payment.</p>'+
 (allow?'<details><summary>Optional follow-up message</summary>'+thanks+'</details>':'')+
 '<p>Testimonial · '+e(q.feedback||'None')+'</p><p>Referral · '+e(q.referral||'None')+'</p><small>Get permission before publishing a testimonial.</small>':'')+
 '<form method="post" action="'+back+'"><input type="hidden" name="revision" value="'+q.relationship_revision+'"><input type="hidden" name="id" value="'+q.id+'">'+
 select('bookkeeping','Bookkeeping',stages,q.bookkeeping)+select('upgrade','Package 2',stages,q.upgrade)+
 '<label>Next steps, delivery, testimonials and referrals<textarea maxlength="1600" name="notes">'+e(q.relationship_notes)+'</textarea></label><button name="action" value="relationship">Save opportunities</button></form></section>';
}
export async function record(db,q,f,actor){
 if(!q||q.id!==f.get('id'))throw new Problem(409,'Reload the offer.');
 let result;
 if(f.get('action')==='received'){
  if(f.get('verified')!=='yes'||q.package!==1)throw new Problem(400,'Verify payment first.');
  result=await db.run("UPDATE proposals SET state='paid',paid_at=unixepoch(),payment=? WHERE id=? AND state IN ('open','pledged')",'manual:'+q.id+':'+actor,q.id);
 }else{
  const b=f.get('bookkeeping'),u=f.get('upgrade');
  if(!Object.hasOwn(stages,b)||!Object.hasOwn(stages,u))throw new Problem(400,'Choose valid stages.');
  result=await db.run('UPDATE proposals SET bookkeeping=?,upgrade=?,relationship_notes=?,relationship_revision=relationship_revision+1 WHERE id=? AND relationship_revision=?',b,u,field(f,'notes',1600),q.id,field(f,'revision',12,true));
 }
 if(!result.meta.changes)throw new Problem(409,'Already recorded or changed. Reload to check.');
}

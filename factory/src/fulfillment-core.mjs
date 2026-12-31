import {digest,newCode} from './auth.mjs';
import {Problem} from './model.mjs';
import {buildPackage} from './package.mjs';

export const desk='/admin/fulfillment';
export const base=`SELECT f.*,q.prospect_id,q.preview_id,q.onboarding_hash,q.state,q.setup,q.package,q.payment,q.session,
 p.name,p.stage,v.approved AS visible,s.status,b.id AS submission,b.content AS submitted,
 d.content AS content,d.approved_at AS reviewed,
 (SELECT id FROM drafts WHERE submission_id=b.id ORDER BY rowid DESC LIMIT 1) AS latest
 FROM fulfillment f JOIN proposals q ON q.id=f.order_id
 JOIN prospects p ON p.id=q.prospect_id JOIN previews v ON v.id=q.preview_id AND v.prospect_id=p.id
 LEFT JOIN sales_pilot_prospects s ON s.prospect_id=p.id
 LEFT JOIN submissions b ON b.invite_hash=q.onboarding_hash AND b.preview_id=v.id
 LEFT JOIN drafts d ON d.id=f.release_id AND d.submission_id=b.id`;
export const find=(db,id)=>db.one(base+' WHERE f.order_id=?',id);
export const active=r=>r&&!r.paused&&r.visible&&r.stage!=='Closed / Not interested'&&
  !['declined','opted_out'].includes(r.status)&&['paid','gift','pledged'].includes(r.state);
export const paid=r=>r.state==='paid'&&!!r.payment&&!r.session?.startsWith('cs_test_');
export const released=r=>!!(r.release_id&&r.reviewed&&r.content&&r.latest===r.release_id);
export const ready=r=>released(r)&&!!r.approved;
export const now=()=>Math.floor(Date.now()/1000);
export const fail=(message='This order has changed. Reopen your private link.',status=409)=>{throw new Problem(status,message)};
export const requireChange=r=>{if(!r.meta.changes)fail()};
export const address=s=>/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(s)&&s.length<=254;
export const config=env=>({
 key:/^[a-f0-9]{64}$/i.test(env.DELIVERY_KEY||''),
 origin:/^https:\/\/[a-z0-9.-]+$/i.test(env.DELIVERY_ORIGIN||''),
 mail:!!(env.RESEND_API_KEY&&env.DELIVERY_EMAIL_FROM&&env.RESEND_WEBHOOK_SECRET&&env.DELIVERY_SEND==='enabled'),
 host:!!(env.NETLIFY_CLIENT_ID&&env.NETLIFY_CLIENT_SECRET)
});
export async function archive(db,r){
 if(!released(r))fail('A newer draft or missing approval prevents release.');
 const content=JSON.parse(r.content);
 const rows=await db.all('SELECT number,kind,mime,bytes FROM uploads WHERE submission_id=? ORDER BY number',r.submission);
 return buildPackage(content,rows,{releaseId:r.release_id,domain:r.domain,liveUrl:r.live_url});
}
export async function grant(db,r,token=newCode()){
 if(!active(r))fail();
 await db.run('INSERT OR IGNORE INTO delivery_links(hash,order_id,epoch,expires) VALUES(?,?,?,unixepoch()+1209600)',await digest(token),r.order_id,r.epoch);
 return '/handoff/'+token;
}
export async function resolve(db,token){
 const r=await db.one(base+' JOIN delivery_links k ON k.order_id=f.order_id AND k.epoch=f.epoch WHERE k.hash=? AND k.expires>unixepoch()',await digest(token));
 if(!active(r))fail('This private link is unavailable. Ask 7D for a new link.',404);
 return r;
}
export function material(env){
 if(!config(env).key)fail('Delivery credentials need configuration.',503);
 return Uint8Array.from(env.DELIVERY_KEY.match(/../g),x=>parseInt(x,16));
}
export const enc=new TextEncoder();
export const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
export async function lock(db,r){
 const key=crypto.randomUUID();
 requireChange(await db.run(`UPDATE fulfillment SET lease=?,lease_until=unixepoch()+180
 WHERE order_id=? AND epoch=? AND paused=0 AND release_id IS ? AND approved IS ? AND deploy_id IS ?
 AND (lease IS NULL OR lease_until<unixepoch())`,key,r.order_id,r.epoch,r.release_id,r.approved,r.deploy_id));
 return key;
}
export async function unlock(db,id,key){
 await db.run('UPDATE fulfillment SET lease=NULL,lease_until=NULL WHERE order_id=? AND lease=?',id,key);
}

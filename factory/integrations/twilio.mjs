// Offline adapter. Deliberately not imported by the live Worker. No public webhooks.
import {phone,suggest} from '../src/call-tools.mjs';
import {escape} from '../src/model.mjs';

// Planning assumptions in thousandths of a dollar. Allow one extra minute of setup.
// Throttle only: a provider spending alert and reconciliation are still required.
export function budget(usedMills,limitMills=25000){
  if(!Number.isSafeInteger(usedMills)||usedMills<0||!Number.isSafeInteger(limitMills)||limitMills<0)
    throw Error('Invalid budget');
  const minutes=Math.min(30,Math.floor((limitMills-1150-usedMills-9)/28));
  if(minutes<1)throw Error('Pilot budget exhausted');
  return {seconds:minutes*60,reserveMills:minutes*28+9};
}

// The authenticated seller must initiate the inbound leg. The destination comes
// only from the current, approved reservation resolved by the trusted adapter.
export function dialXml({verified,caller,seller,local,lead,consent,seconds,callback}){
  if(verified!==true||!phone(seller)||phone(caller)!==phone(seller)||!phone(local)||
     !lead?.approved||!lead.reserved||lead.blocked||!phone(lead.phone)||
     !Number.isInteger(seconds)||seconds<60||seconds>1800)throw Error('Call not authorized');
  let recording='record="do-not-record"';
  if(consent===true){
    const url=new URL(callback);
    if(url.protocol!=='https:'||url.username||url.password)throw Error('Invalid callback');
    recording='record="record-from-answer" recordingTrack="inbound" recordingStatusCallback="'+escape(url.href)+'" recordingStatusCallbackEvent="completed"';
  }
  return '<Response><Dial callerId="'+phone(local)+'" timeout="25" timeLimit="'+seconds+'" '+recording+'><Number>'+phone(lead.phone)+'</Number></Dial></Response>';
}

// Dependencies are supplied only after provider setup. Never fetch a webhook-supplied URL.
export async function ingest(event,job,{recordings,ai,drafts}){
  if(event.verified!==true||event.RecordingStatus!=='completed'||!job.consent||
     !job.inboundOnly||!job.callSid||event.CallSid!==job.callSid||
     !/^RE[a-f0-9]{32}$/i.test(event.RecordingSid)||!job.actor||!job.prospect)
    throw Error('Unexpected recording');
  const id=event.RecordingSid;
  if(await drafts.has(id))return 'duplicate';
  const audio=await recordings.readBase64(id);
  const {text}=await ai.run('@cf/openai/whisper-large-v3-turbo',{audio,language:'en'});
  if(!text?.trim())throw Error('Transcript unavailable');
  // Unique recording ID; the production implementation must recheck actor,
  // revision, reservation and suppression status inside the insertion transaction.
  await drafts.insertOnce({id,actor:job.actor,prospect:job.prospect,revision:job.revision,
    notes:text.trim().slice(0,1100),suggestions:suggest(text),needsReview:true,truncated:text.length>1100});
  return 'pending';
}

export async function purge(id,{recordings,drafts}){
  if(!/^RE[a-f0-9]{32}$/i.test(id)||!await drafts.confirmed(id))throw Error('Review required');
  await recordings.remove(id);
}

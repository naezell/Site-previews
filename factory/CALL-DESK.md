# 7D Call desk

## First two calls

1. Sign in at /admin/calls with your existing team login. Choose **Add businesses**.
2. Open one preview. Check the facts, image rights and mobile layout. Approve and reserve only when ready. The phone queue opens the reserved card automatically.
3. Use **Call** for a normal phone call. Your own caller ID may appear. Nothing is recorded or logged just by dialing.
4. After hanging up, type notes or use keyboard dictation. Try “Spoke with Sam Jones. Sam at example dot org. 979 555 0111.” Choose **Fill from notes**, check spelling and digits, and correct any mistakes. The parser is conservative and only fills empty fields. Use the read-back button where speech synthesis is supported.
5. Pick an outcome. Change the default three-day reminder if needed. **Call back** requires a date. **Not interested**, **Wrong number** and **Do not contact** close outreach, remove reminders and withdraw showcase approval. Use **Save result & continue** once.
6. Check **Today's results**. The private activity log retains all call notes. Future calls use the saved callback number. The original public business details remain unchanged. The email button opens a draft for review only when a business mailing address is configured. Nothing sends automatically.

## Optional voice trial

Open /admin/calls/voice while parked for the three Shortcut recipes. Keys are issued per actor, expire after eight hours and are stored hashed. Replacing or ending a session invalidates the old key. Only give the key to your own shortcuts. Do not share shortcuts containing a key.

The bearer-only routes support POST to /call-shortcut/next, /call-shortcut/number and /call-shortcut/note. They are limited to approved first calls reserved for that actor. The third accepts a form field named notes and parks a draft for manual review. No shortcut invokes Twilio, updates the public website or marks a contact complete. Review all pending notes before restarting outreach. If Siri requests screen interaction, stop and wait until parked. Test on the actual phone before relying on CarPlay.

## Deployment

Apply migrations/0004_calls.sql to the existing factory D1 binding before deploying the Worker. Include calls.mjs and call-tools.mjs alongside the existing source modules. No new external bindings are needed. Roll back by restoring the previous Worker and retaining the additional tables. Run node --test test/*.test.mjs on Node 24.

## Future Twilio connection

The offline adapter in integrations/twilio.mjs has no live route or credentials. No number is provisioned. It models a seller calling into a local number, with only the seller's inbound track eligible for recording. Reversing the call direction would require reevaluating the track.

Before activation, connect a provider account and verified seller, authenticate all webhooks with the provider SDK, and require a fresh one-time call authorization in addition to caller ID. Check the active reservation and suppression state server-side. Use an approved consent process before any recording starts. Recording defaults off. Configure recording and status callbacks, job storage, authenticated recording retrieval, a Workers AI binding, idempotent draft insertion and confirmed deletion with retry and retention limits. Verify the recording track with controlled test calls. No automatic dialing or sending.

The budget helper models a $25 pilot at $1.15 monthly plus $0.028 per connected minute and a setup allowance. It is a planning estimate. Before going live, add atomic monthly reservations, actual usage reconciliation, provider alerts and a stop switch. Confirm current pricing and taxes. No billing controls are active in this disconnected build.

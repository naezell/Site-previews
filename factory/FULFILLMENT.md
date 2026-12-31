# Website fulfillment

## Run an order

1. Open Daily sales. Review the preview, verify ownership of the delivery address, and create a proposal. Leave the private recipient blank to use a manual link. A public business email or a number from call notes never authorizes delivery.
2. The owner chooses the gift, a voluntary payment pledge or checkout. Confirm an offline payment only after receipt. A pledge does not qualify for guided publishing. Both paths include the agreed changes, site and guide.
3. Open **Fulfillment** under the admin navigation. Use **Create private link** when email is off. Share it only with the verified owner. The original authenticated receipt can also open the portal until link rotation. Portal links expire after 14 days. Pause to invalidate links or save a corrected recipient to rotate them. Saving also removes the stored Netlify credential. Existing orders are paused by the migration.
4. The owner submits details and authorized imagery through the portal or original proposal intake. Starting again invalidates the unused intake code. The submission must belong to the same order and preview. Earlier standalone briefs have to be resubmitted through the order.
5. Open **Review submission**. For legacy linked previews, compare the design and details manually. They are independent demos. The approved Factory production draft is what ships. Inherited demo images are excluded. Use **Prepare another version** to explicitly include customer uploads and select a main photo. Review the copy and images and approve the latest version. An owner change request appears under **Needs attention**. Prepare and approve a new version to address it.
6. The owner opens the final preview and approves it, or requests changes. The download includes WEBSITE-GUIDE.txt and a portable website folder with index.html, embedded CSS and selected assets. A new draft blocks stale delivery. ZIP requested means the authenticated endpoint returned the file. It cannot verify that the owner saved it.
7. Gift recipients can request launch help. Confirm the agreed payment separately before unlocking managed setup. A request does not charge the owner. Maintenance requests are leads only.
8. Paid owners authorize their own Netlify account, choose a team and site name, and confirm publication. The site becomes public at this step. They can keep the Netlify URL, attach a domain they control and configure DNS, or purchase one directly through the project’s domain settings. They own billing and renewal. Never replace business email records. Confirm any existing live site can be replaced before changing DNS.
9. Check the dashboard for stalled orders, delivery failures, requests and verification issues. HTTPS, release marker, local images, links and anchors are checked on Netlify. Custom domains also use provider association, public DNS and certificate data. Verify redirects, proxies, external links and the final custom URL in a browser. Launch checks run while authorization is available for up to seven days. Revoking a portal link or disconnecting does not unpublish a site. Owners can revoke OAuth at Netlify.

## Configure a deployment

Run Node 24 and npm test. Apply 0005_fulfillment.sql after the previous migrations, before the Worker release. Preserve the existing Access, D1 and card service settings. Deploy all src modules. Deploy the FulfillmentClock SQLite migration and FULFILLMENT_CLOCK binding in wrangler.toml. The first authenticated Fulfillment visit or sales action arms one private alarm that reschedules every ten minutes. Do not add a duplicate cron trigger. It processes a rotating batch of five orders, up to two launch checks and three mail jobs. A larger backlog takes more cycles. Verify the binding on the deployed Worker. Preserve the Durable Object class and database tables when rolling back. No historical deliveries are started automatically.

The portal, approvals and ZIPs work without external providers. For automation use the Worker settings below. Keep credentials in Worker secrets, outside source control. Provision after a test order. Do not use live recipients during smoke testing.

| Setting | Use |
|---|---|
| DELIVERY_ORIGIN | Canonical HTTPS Worker origin without a trailing slash |
| DELIVERY_KEY | Secret, 32 random bytes encoded as 64 hex characters. Protect it and plan reconnections before rotating it |
| NETLIFY_CLIENT_ID and NETLIFY_CLIENT_SECRET | Register a Netlify OAuth application with the exact callback at DELIVERY_ORIGIN/hosting/return |
| RESEND_API_KEY | Sending key restricted to the verified sender domain |
| DELIVERY_EMAIL_FROM | Verified sender, for example 7D Delivery &lt;delivery@example.com&gt; |
| DELIVERY_EMAIL_REPLY_TO | Optional monitored reply address |
| RESEND_WEBHOOK_SECRET | Signing secret for POST to DELIVERY_ORIGIN/hooks/delivery. Subscribe to email.delivered, email.bounced, email.failed and email.complained |
| DELIVERY_SEND | Set to enabled only after validating the sender, callback and queued recipients |

Disable email link rewriting and tracking for private links. Keep request logs private and redact handoff paths, code and state parameters. The admin dashboard is behind Access. The portal relies on a random bearer link. The OAuth callback requires an unexpired, single-use state and matching browser cookie. Tokens are encrypted at rest and removed on expiry. No domain purchase, plan change or automatic renewal is performed by Factory.

The queue skips outdated stages and suppresses repeated sends within a milestone. Temporary failures use bounded backoff with the same provider idempotency key. Check provider history before manual resend. A signed bounce or complaint blocks that recipient version. Only resume after confirming the correct owner and permission. After three days the app can send one reminder per incomplete milestone. A launch email is queued only after checks pass. Proposals using Stripe test sessions are excluded from real mail and assisted publication.

## Acceptance check

Use a controlled mailbox and a test team after configuring providers. Run a gift and a paid order. Inspect the private ZIP, click the preview and check its images. Verify a revoked URL fails, test a bounce with the provider, and confirm that a duplicate payment or approval does not create a duplicate launch. Verify the project appears in the owner's chosen team. Check both desktop and mobile layouts, HTTPS and customer contact links before signing off.

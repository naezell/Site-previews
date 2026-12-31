CREATE TABLE fulfillment (
 order_id TEXT PRIMARY KEY REFERENCES proposals(id),
 recipient TEXT NOT NULL DEFAULT '', epoch INTEGER NOT NULL DEFAULT 0,
 paused INTEGER NOT NULL DEFAULT 0, touched INTEGER NOT NULL DEFAULT(unixepoch()),
 release_id TEXT REFERENCES drafts(id), approved INTEGER, downloaded INTEGER,
 change_request TEXT NOT NULL DEFAULT '', upgrade_request INTEGER, maintenance INTEGER,
 oauth_hash TEXT UNIQUE, oauth_until INTEGER, credential TEXT, credential_until INTEGER,
 site_id TEXT, site_name TEXT, team TEXT, deploy_id TEXT, published_release TEXT,
 domain TEXT, domain_mode TEXT, live_url TEXT, checked INTEGER, checks TEXT, problem TEXT,
 lease TEXT, lease_until INTEGER, next_check INTEGER NOT NULL DEFAULT 0, polled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE delivery_links (
 hash TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES fulfillment(order_id),
 epoch INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE delivery_mail (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES fulfillment(order_id),
 epoch INTEGER NOT NULL, kind TEXT NOT NULL, milestone TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
 created INTEGER NOT NULL DEFAULT(unixepoch()), due INTEGER NOT NULL DEFAULT(unixepoch()),
 first_attempt INTEGER, sent_at INTEGER, message_id TEXT UNIQUE, error TEXT, UNIQUE(order_id,epoch,kind,milestone)
);
CREATE INDEX mail_due ON delivery_mail(state,due);
CREATE INDEX delivery_link_expiry ON delivery_links(expires);
INSERT INTO fulfillment(order_id,paused) SELECT id,1 FROM proposals;
CREATE TRIGGER prepare_fulfillment AFTER INSERT ON proposals BEGIN
 INSERT INTO fulfillment(order_id) VALUES(NEW.id);
END;
CREATE TRIGGER fulfillment_accept AFTER UPDATE OF state ON proposals
WHEN OLD.state<>NEW.state AND NEW.state IN ('paid','gift','pledged') BEGIN
 UPDATE fulfillment SET touched=unixepoch(),polled=0 WHERE order_id=NEW.id;
END;
CREATE TRIGGER fulfillment_release AFTER UPDATE OF approved_at ON drafts
WHEN NEW.approved_at IS NOT NULL AND OLD.approved_at IS NULL BEGIN
 UPDATE fulfillment SET release_id=NEW.id,approved=NULL,downloaded=NULL,change_request='',touched=unixepoch(),
   problem=NULL,deploy_id=NULL,checks=NULL,live_url=NULL,checked=NULL,next_check=0,polled=0
 WHERE order_id IN (SELECT q.id FROM proposals q JOIN submissions s ON s.invite_hash=q.onboarding_hash AND s.preview_id=q.preview_id
 WHERE s.id=NEW.submission_id AND q.state IN ('paid','pledged','gift'))
 AND NEW.id=(SELECT id FROM drafts WHERE submission_id=NEW.submission_id ORDER BY rowid DESC LIMIT 1);
END;

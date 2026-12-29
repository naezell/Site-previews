CREATE TABLE sales_settings (
 id INTEGER PRIMARY KEY CHECK(id=1), second_setup INTEGER, second_monthly INTEGER DEFAULT 0,
 second_scope TEXT DEFAULT '', commission INTEGER DEFAULT 0, revision INTEGER DEFAULT 0
);
INSERT INTO sales_settings(id) VALUES(1);
CREATE TABLE interest (
 preview_id TEXT REFERENCES previews(id), day TEXT, visits INTEGER DEFAULT 0,
 opens INTEGER DEFAULT 0, designs INTEGER DEFAULT 0, updated INTEGER,
 PRIMARY KEY(preview_id,day)
);
CREATE INDEX interest_dates ON interest(day);
CREATE TABLE proposals (
 id TEXT PRIMARY KEY, prospect_id TEXT NOT NULL REFERENCES prospects(id),
 preview_id TEXT NOT NULL REFERENCES previews(id), package INTEGER NOT NULL,
 setup INTEGER NOT NULL, monthly INTEGER NOT NULL, scope TEXT NOT NULL, days INTEGER, revisions INTEGER,
 rep TEXT NOT NULL, commission INTEGER NOT NULL, expires INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','pending','paid','void','gift','pledged')),
 choice_at INTEGER, receipt_hash TEXT, feedback TEXT DEFAULT '', referral TEXT DEFAULT '',
 bookkeeping TEXT DEFAULT 'none', upgrade TEXT DEFAULT 'none', relationship_notes TEXT DEFAULT '',
 relationship_revision INTEGER DEFAULT 0,
 started INTEGER,last_check INTEGER DEFAULT 0,onboarding_hash TEXT UNIQUE,session TEXT UNIQUE, payment TEXT UNIQUE, paid_at INTEGER, created INTEGER NOT NULL DEFAULT(unixepoch())
);
CREATE UNIQUE INDEX single_sale ON proposals(prospect_id) WHERE state <> 'void';
CREATE TRIGGER sale_paid AFTER UPDATE OF state ON proposals WHEN NEW.state='paid' AND OLD.state<>'paid'
BEGIN
 INSERT INTO sales_pilot_prospects(prospect_id,status,preview_id) VALUES(NEW.prospect_id,'paid',NEW.preview_id)
 ON CONFLICT(prospect_id) DO UPDATE SET status=CASE WHEN status IN ('launched','opted_out') THEN status ELSE 'paid' END,
 follow_up='',revision=revision+1;
 UPDATE prospects SET stage='In production',revision=revision+1 WHERE id=NEW.prospect_id
 AND stage NOT IN ('Published','Ready for approval','Closed / Not interested');
END;

UPDATE sales_pilot_offer SET setup_cents=100000,
 scope='Package 1 includes the completed one-page site, source files, customer guide and minor personalization. Domain registration, ongoing hosting, maintenance and Package 2 services are separate.'
 WHERE id=1 AND setup_cents=49900;

CREATE TRIGGER accept_optional AFTER UPDATE OF state ON proposals
WHEN NEW.state IN ('gift','pledged') AND OLD.state='open'
BEGIN
 INSERT INTO sales_pilot_prospects(prospect_id,status,preview_id) VALUES(NEW.prospect_id,'replied',NEW.preview_id)
 ON CONFLICT(prospect_id) DO UPDATE SET status=CASE WHEN status='opted_out' THEN status ELSE 'replied' END,
 follow_up='',revision=revision+1;
 UPDATE prospects SET stage='In production',revision=revision+1 WHERE id=NEW.prospect_id
 AND stage NOT IN ('Published','Ready for approval','Closed / Not interested');
END;

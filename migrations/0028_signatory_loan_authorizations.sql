CREATE TABLE IF NOT EXISTS loan_application_signatory_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES loan_applications(id) ON DELETE CASCADE,
  signatory_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  signature_name TEXT NOT NULL,
  signed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (application_id, signatory_member_id)
);

CREATE INDEX IF NOT EXISTS loan_signatory_approvals_application
  ON loan_application_signatory_approvals(application_id, signed_at);

CREATE TRIGGER IF NOT EXISTS sync_signatory_approvals_insert
AFTER INSERT ON loan_application_signatory_approvals BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1
    WHERE member_id = NEW.signatory_member_id;
END;

CREATE TRIGGER IF NOT EXISTS sync_signatory_approvals_delete
AFTER DELETE ON loan_application_signatory_approvals BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1
    WHERE member_id = OLD.signatory_member_id;
END;

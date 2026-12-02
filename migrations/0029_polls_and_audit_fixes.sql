-- Migration 0029: Secret-ballot immutable member polls + sync trigger & index repairs

CREATE TABLE IF NOT EXISTS polls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closes_at TEXT,
  closed_at TEXT,
  created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS poll_options (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  option_text TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  vote_count INTEGER NOT NULL DEFAULT 0 CHECK (vote_count >= 0)
);

CREATE TABLE IF NOT EXISTS poll_voters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  voted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (poll_id, member_id)
);

CREATE INDEX IF NOT EXISTS poll_options_poll_order ON poll_options(poll_id, sort_order, id);
CREATE INDEX IF NOT EXISTS poll_voters_member_poll ON poll_voters(member_id, poll_id);

CREATE TRIGGER IF NOT EXISTS poll_voters_immutable_update
BEFORE UPDATE ON poll_voters BEGIN
  SELECT RAISE(ABORT, 'Recorded poll votes cannot be modified.');
END;

CREATE TRIGGER IF NOT EXISTS poll_voters_immutable_delete
BEFORE DELETE ON poll_voters
WHEN EXISTS (SELECT 1 FROM polls WHERE id = OLD.poll_id)
  AND EXISTS (SELECT 1 FROM members WHERE id = OLD.member_id)
BEGIN
  SELECT RAISE(ABORT, 'Recorded poll votes cannot be deleted.');
END;

CREATE TRIGGER IF NOT EXISTS poll_options_immutable_guard
BEFORE UPDATE ON poll_options
WHEN NEW.vote_count < OLD.vote_count OR NEW.option_text != OLD.option_text OR NEW.poll_id != OLD.poll_id
BEGIN
  SELECT RAISE(ABORT, 'Poll options and recorded vote counts cannot be altered or reduced.');
END;

CREATE TRIGGER IF NOT EXISTS sync_polls_insert AFTER INSERT ON polls BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1;
END;
CREATE TRIGGER IF NOT EXISTS sync_polls_update AFTER UPDATE ON polls BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1;
END;
CREATE TRIGGER IF NOT EXISTS sync_polls_delete AFTER DELETE ON polls BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1;
END;
CREATE TRIGGER IF NOT EXISTS sync_poll_votes_insert AFTER INSERT ON poll_voters BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1 WHERE member_id = NEW.member_id;
END;

-- Recreate statement indexes & sync triggers dropped by 0023_allow_zero_savings_entries.sql
CREATE INDEX IF NOT EXISTS savings_transactions_member_statement
  ON savings_transactions(member_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS savings_transactions_deposit_statement
  ON savings_transactions(occurred_at DESC, id DESC)
  WHERE entry_type = 'deposit';

CREATE TRIGGER IF NOT EXISTS sync_savings_insert AFTER INSERT ON savings_transactions BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1 WHERE member_id = NEW.member_id;
END;
CREATE TRIGGER IF NOT EXISTS sync_savings_update AFTER UPDATE ON savings_transactions BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1 WHERE member_id IN (OLD.member_id, NEW.member_id);
END;
CREATE TRIGGER IF NOT EXISTS sync_savings_delete AFTER DELETE ON savings_transactions BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1 WHERE member_id = OLD.member_id;
END;

-- Missing sync triggers for admin_charges, pending_profile_changes, and admin_notifications
CREATE TRIGGER IF NOT EXISTS sync_admin_charges_insert AFTER INSERT ON admin_charges BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1;
END;
CREATE TRIGGER IF NOT EXISTS sync_pending_profile_insert AFTER INSERT ON pending_profile_changes BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1 WHERE member_id = NEW.member_id;
END;
CREATE TRIGGER IF NOT EXISTS sync_pending_profile_update AFTER UPDATE ON pending_profile_changes BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
  UPDATE member_sync_revisions SET revision = revision + 1 WHERE member_id IN (OLD.member_id, NEW.member_id);
END;
CREATE TRIGGER IF NOT EXISTS sync_admin_notifications_insert AFTER INSERT ON admin_notifications BEGIN
  UPDATE sync_revisions SET revision = revision + 1 WHERE id = 1;
END;

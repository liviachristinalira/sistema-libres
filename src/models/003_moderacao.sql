ALTER TABLE users ADD COLUMN IF NOT EXISTS block_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status VARCHAR(20) NOT NULL DEFAULT 'active'
  CHECK (account_status IN ('active', 'under_review', 'banned'));
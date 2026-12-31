-- Store the last successful Parent Portal sign-in on the global parent identity.
-- A school can read it only for a parent who has a relationship in that school.
alter table parent_accounts
  add column if not exists last_sign_in_at timestamptz;

-- Reuse parent_email_verifications for secure email-change confirmation.
alter table parent_email_verifications
  add column if not exists purpose text not null default 'signup',
  add column if not exists target_email text;

alter table parent_email_verifications
  drop constraint if exists parent_email_verifications_purpose_check;

alter table parent_email_verifications
  add constraint parent_email_verifications_purpose_check
  check (purpose in ('signup', 'email_change'));

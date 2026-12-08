-- Public school applications do not create tenants until platform approval.
begin;
create table if not exists school_registration_applications (
  id uuid primary key default gen_random_uuid(),
  school_name text not null check (length(trim(school_name)) between 2 and 160),
  academic_year text not null check (length(trim(academic_year)) between 4 and 20),
  address text not null default '',
  principal text not null default 'The Principal',
  applicant_name text not null check (length(trim(applicant_name)) between 2 and 160),
  applicant_email text not null,
  applicant_phone text not null default '',
  admin_password_hash text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text,
  reviewed_by uuid references users(id) on delete restrict,
  reviewed_at timestamptz,
  school_id uuid references schools(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint school_registration_applications_email_format check (applicant_email = lower(applicant_email) and applicant_email like '%@%')
);
create unique index if not exists school_registration_applications_pending_email_unique on school_registration_applications (applicant_email) where status = 'pending';
create index if not exists school_registration_applications_status_created_idx on school_registration_applications (status, created_at desc);
alter table school_registration_applications enable row level security;
alter table school_registration_applications force row level security;
drop policy if exists school_registration_applications_platform_policy on school_registration_applications;
create policy school_registration_applications_platform_policy on school_registration_applications using (current_setting('app.platform_auth', true) = 'true') with check (current_setting('app.platform_auth', true) = 'true');

-- Grant the dedicated Nextech Worker access without granting BYPASSRLS.
do $grant$
begin
  if exists (select 1 from pg_roles where rolname = 'nextech_worker') then
    grant select, insert, update on school_registration_applications to nextech_worker;
  end if;
end
$grant$;

commit;
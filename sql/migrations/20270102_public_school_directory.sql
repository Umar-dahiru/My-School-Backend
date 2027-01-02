-- Public school discovery is opt-in. Existing schools remain private by default.
begin;
alter table schools
  add column if not exists public_directory_enabled boolean not null default false;
comment on column schools.public_directory_enabled is
  'When true, the school may appear in the public Parent Portal school directory. No student or parent data is exposed.';

-- Runtime roles may change only the directory flag and timestamp, not tenant identity or status.
grant update (public_directory_enabled, updated_at) on schools to nextech_worker;
grant update (public_directory_enabled, updated_at) on schools to nextech_api;
commit;

-- Nextech SMS document-template persistence and immutable publication versions.
-- Staged only. Do not execute until the tenant foundation and billing migration
-- have been reviewed against a disposable copy of the exact legacy schema.

create table if not exists document_templates (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  document_type text not null
    check (document_type in ('report_card', 'broadsheet', 'transcript', 'attendance_summary', 'certificate')),
  status text not null default 'draft'
    check (status in ('draft', 'active', 'archived')),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, school_id)
);

create index if not exists document_templates_school_status_idx
  on document_templates(school_id, status, updated_at desc);


create table if not exists document_template_versions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  template_id uuid not null,
  version_number integer not null check (version_number > 0),
  schema_version integer not null check (schema_version = 1),
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  status text not null default 'draft'
    check (status in ('draft', 'published')),
  created_by uuid references users(id) on delete restrict,
  published_by uuid references users(id) on delete restrict,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (template_id, version_number),
  unique (id, school_id),
  foreign key (template_id, school_id)
    references document_templates(id, school_id) on delete restrict,
  check (
    (status = 'draft' and published_at is null and published_by is null)
    or (status = 'published' and published_at is not null and published_by is not null)
  )
);

create index if not exists document_template_versions_school_template_idx
  on document_template_versions(school_id, template_id, version_number desc);


-- Published definitions are immutable, including against direct SQL updates
-- and deletes. New edits must be made in a new draft version.
create or replace function prevent_published_document_template_version_mutation()
returns trigger
language plpgsql
as $$
begin
  if old.status = 'published' then
    raise exception 'Published document template versions are immutable'
      using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists document_template_versions_immutable on document_template_versions;
create trigger document_template_versions_immutable
before update or delete on document_template_versions
for each row execute function prevent_published_document_template_version_mutation();


do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'document_templates',
    'document_template_versions'
  ] loop
    execute format('alter table %I enable row level security', table_name);
    execute format('alter table %I force row level security', table_name);
    execute format('drop policy if exists %I on %I', table_name || '_tenant_policy', table_name);
    execute format(
      'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      table_name || '_tenant_policy', table_name
    );
  end loop;
end $$;

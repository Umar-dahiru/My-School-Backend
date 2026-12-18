-- Browser-generated report-card templates. All rows are tenant-scoped and protected by forced RLS.
create table if not exists report_templates (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 80),
  level text,
  is_default boolean not null default false,
  version integer not null default 1 check (version > 0),
  json jsonb not null check (jsonb_typeof(json) = 'object'),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (id, school_id)
);
create index if not exists report_templates_school_idx
  on report_templates(school_id, deleted_at, level, updated_at desc);
create unique index if not exists report_templates_one_default_per_level
  on report_templates(school_id, coalesce(level, '')) where is_default = true and deleted_at is null;

create table if not exists report_template_versions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references schools(id) on delete restrict,
  template_id uuid not null,
  version integer not null check (version > 0),
  json jsonb not null check (jsonb_typeof(json) = 'object'),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (template_id, version),
  foreign key (template_id, school_id) references report_templates(id, school_id) on delete restrict
);
create index if not exists report_template_versions_lookup
  on report_template_versions(school_id, template_id, version desc);

do $$
declare t text;
begin
  foreach t in array array['report_templates','report_template_versions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists %I on %I', t || '_tenant_policy', t);
    execute format(
      'create policy %I on %I using (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) with check (school_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      t || '_tenant_policy', t
    );
  end loop;
end $$;

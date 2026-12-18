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


-- Give every existing tenant a usable Classic starting point.
insert into report_templates (school_id, name, level, is_default, version, json)
select s.id, 'Classic', null, true, 1,
  jsonb_build_object(
    'name','Classic','version',1,'level',null,
    'page',jsonb_build_object('size','A4','margin',30,'baseFont',10,'fontFamily','Helvetica'),
    'theme',jsonb_build_object('accent','#2f7a5f','headerFill','#e8eef5','border','#cbd5e1','ink','#172033','muted','#647082'),
    'sections',jsonb_build_array(
      jsonb_build_object('id','header','type','header','visible',true,'locked',true),
      jsonb_build_object('id','student-info','type','infoGrid','visible',true,'locked',true,'fields',jsonb_build_array('name','admissionNo','gender','class','level','position','promotion','classSize')),
      jsonb_build_object('id','results','type','table','visible',true,'locked',true,'columns',jsonb_build_array(
        jsonb_build_object('id','no'),jsonb_build_object('id','subject'),jsonb_build_object('id','ca1'),jsonb_build_object('id','ca2'),
        jsonb_build_object('id','ca3'),jsonb_build_object('id','exam'),jsonb_build_object('id','total','required',true),
        jsonb_build_object('id','grade','required',true),jsonb_build_object('id','remark')
      )),
      jsonb_build_object('id','attendance','type','keyValue','visible',true,'title','Attendance','fields',jsonb_build_array('opened','present','late','absent','percent','status')),
      jsonb_build_object('id','summary','type','keyValue','visible',true,'title','Result Summary','fields',jsonb_build_array('subjectsOffered','subjectsWithResults','passed','failed','total','average','grade','position')),
      jsonb_build_object('id','grade-key','type','gradeKey','visible',true),
      jsonb_build_object('id','comments','type','comments','visible',true,'fields',jsonb_build_array('teacherComment','headTeacherComment','principalComment','teacherSignature','principalSignature')),
      jsonb_build_object('id','footer','type','footer','visible',true,'fields',jsonb_build_array('nextTermBegins','dateIssued'))
    )
  )
from schools s
where not exists (
  select 1 from report_templates t where t.school_id=s.id and t.name='Classic' and t.deleted_at is null
);

insert into report_template_versions (school_id, template_id, version, json)
select school_id, id, version, json from report_templates t
where t.name='Classic' and t.version=1
  and not exists (select 1 from report_template_versions v where v.template_id=t.id and v.version=1);

create or replace function prevent_report_template_version_mutation()
returns trigger
language plpgsql
as $body$
begin
  raise exception 'Report template versions are immutable'
    using errcode = '55000';
end;
$body$;
drop trigger if exists report_template_versions_immutable on report_template_versions;
create trigger report_template_versions_immutable
before update or delete on report_template_versions
for each row execute function prevent_report_template_version_mutation();

do $policy$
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
end $policy$;

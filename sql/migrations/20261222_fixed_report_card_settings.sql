-- Fixed-design report-card settings migration. Legacy templates remain untouched as a read-only backup.
create table if not exists report_card_settings (
  school_id uuid primary key references schools(id) on delete restrict,
  version integer not null default 1 check (version > 0),
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table report_periods
  add column if not exists report_settings_version integer,
  add column if not exists report_design_id text,
  add column if not exists report_settings_snapshot jsonb;

-- Seed one flat settings record per tenant. Existing template values are mapped
-- into fixed switches. Unsupported custom blocks and unknown fields are ignored.
with school_levels as (
  select s.id as school_id, ss.name as level_name,
         case
           when lower(ss.name) ~ '(nursery|early[[:space:]_-]*years|pre.?school|pre.?nursery)' then 'nursery'
           when lower(ss.name) ~ '(primary|elementary)' then 'primary'
           when lower(ss.name) ~ '(junior|jss)' then 'jss'
           when lower(ss.name) ~ '(senior|sss)' then 'sss'
           else lower(regexp_replace(ss.name, '[^a-z0-9]+', '_', 'g'))
         end as level_key
    from schools s
    join school_sections ss on ss.school_id=s.id and ss.status='active'
),
level_templates as (
  select sl.school_id, sl.level_name, sl.level_key,
         coalesce(t.json, td.json) as template_json,
         rl.sections as legacy_sections
    from school_levels sl
    left join report_level_layouts rl
      on rl.school_id=sl.school_id and lower(rl.level)=lower(sl.level_name)
    left join lateral (
      select json from report_templates rt
       where rt.school_id=sl.school_id and rt.deleted_at is null
         and (rt.level=sl.level_name or rt.level is null)
       order by (rt.level=sl.level_name) desc, rt.is_default desc, rt.updated_at desc
       limit 1
    ) t on true
    left join lateral (
      select json from report_templates rt
       where rt.school_id=sl.school_id and rt.deleted_at is null
       order by rt.is_default desc, rt.updated_at desc limit 1
    ) td on t.json is null
),
per_school as (
  select school_id,
    jsonb_object_agg(level_key,
      case
        when coalesce(legacy_sections->>'template','') in ('nursery','nursery-ratings') and level_key='nursery' then 'nursery-ratings'
        when coalesce(legacy_sections->>'template','') in ('modern','modern-banner') and level_key in ('primary','jss','sss') then 'modern-banner'
        when coalesce(legacy_sections->>'template','') in ('dense','nigerian-dense') and level_key in ('primary','jss','sss') then 'nigerian-dense'
        when coalesce(legacy_sections->>'template','') in ('classic','classic-green') then 'classic-green'
        when coalesce(template_json->>'designId','classic-green')='nursery-ratings' and level_key='nursery' then 'nursery-ratings'
        when coalesce(template_json->>'designId','classic-green')='modern-banner' and level_key in ('primary','jss','sss') then 'modern-banner'
        when coalesce(template_json->>'designId','classic-green')='nigerian-dense' and level_key in ('primary','jss','sss') then 'nigerian-dense'
        else 'classic-green'
      end
    ) as design_by_level,
    (array_agg(template_json order by level_key))[1] as sample_template
  from level_templates
  group by school_id
),
template_switches as (
  select s.id as school_id,
    coalesce(t.json->'theme'->>'accent','#2f7a5f') as accent,
    case coalesce((t.json->'page'->>'baseFont')::int,10)
      when 9 then 'small' when 11 then 'large' else 'normal' end as text_size,
    t.json as template_json,
    legacy.attendance as legacy_attendance,
    legacy.result_summary as legacy_result_summary,
    legacy.grade_key as legacy_grade_key,
    legacy.school_summary as legacy_school_summary,
    legacy.affective as legacy_affective,
    legacy.psychomotor as legacy_psychomotor,
    legacy.comments as legacy_comments
  from schools s
  left join lateral (
    select json from report_templates rt where rt.school_id=s.id and rt.deleted_at is null
    order by rt.is_default desc, rt.updated_at desc limit 1
  ) t on true
  left join lateral (
    select
      bool_or((sections->>'attendanceSummary')::boolean) as attendance,
      bool_or((sections->>'subjectSummary')::boolean) as result_summary,
      bool_or((sections->>'gradeKey')::boolean) as grade_key,
      bool_or((sections->>'schoolSummary')::boolean) as school_summary,
      bool_or((sections->>'affectiveAssessment')::boolean) as affective,
      bool_or((sections->>'psychomotorAssessment')::boolean) as psychomotor,
      bool_or(
        coalesce((sections->>'classTeacherComment')::boolean,false)
        or coalesce((sections->>'headTeacherComment')::boolean,false)
        or coalesce((sections->>'principalComment')::boolean,false)
        or coalesce((sections->>'developmentComment')::boolean,false)
        or coalesce((sections->>'principalSignature')::boolean,false)
      ) as comments
    from report_level_layouts where school_id=s.id
  ) legacy on true
)
insert into report_card_settings(school_id,version,settings)
select s.id, 1,
  jsonb_build_object(
    'version',1,
    'designByLevel',coalesce(ps.design_by_level,'{}'::jsonb),
    'look',jsonb_build_object('accent',ts.accent,'textSize',ts.text_size),
    'show',jsonb_build_object(
      'photo',coalesce((ts.template_json->'features'->>'showPhoto')::boolean,(select (x->'fields') ? 'photo' from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='student-info' limit 1),true),
      'verificationQr',coalesce((ts.template_json->'features'->>'showQR')::boolean,false),
      'stamp',coalesce((ts.template_json->'features'->>'showStamp')::boolean,false),
      'watermark',coalesce((ts.template_json->'features'->>'showWatermark')::boolean,false),
      'pageBorder',coalesce((ts.template_json->'features'->>'showPageBorder')::boolean,false),
      'attendance',coalesce(ts.legacy_attendance,(select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='attendance' limit 1),true),
      'resultSummary',coalesce(ts.legacy_result_summary,(select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='summary' limit 1),true),
      'gradeKey',coalesce(ts.legacy_grade_key,(select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='grade-key' limit 1),true),
      'schoolSummary',coalesce(ts.legacy_school_summary,(select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='school-summary' limit 1),false),
      'affective',coalesce(ts.legacy_affective,(select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='affective-assessment' limit 1),false),
      'psychomotor',coalesce(ts.legacy_psychomotor,(select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='psychomotor-assessment' limit 1),false),
      'comments',coalesce(ts.legacy_comments,(select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='comments' limit 1),true),
      'nextTermAndFees',coalesce((select (x->>'visible')::boolean from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='footer' limit 1),true),
      'position',coalesce((select (x->'fields') ? 'position' from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='student-info' limit 1),true),
      'promotion',coalesce((select (x->'fields') ? 'promotion' from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='student-info' limit 1),true),
      'classSize',coalesce((select (x->'fields') ? 'classSize' from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x where x->>'id'='student-info' limit 1),true),
      'classAverage',coalesce((select bool_or(col->>'id'='classAverage') from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x, lateral jsonb_array_elements(coalesce(x->'columns','[]'::jsonb)) col where x->>'id'='results'),true),
      'subjectPosition',coalesce((select bool_or(col->>'id'='subjectPosition') from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x, lateral jsonb_array_elements(coalesce(x->'columns','[]'::jsonb)) col where x->>'id'='results'),true),
      'remarkColumn',coalesce((select bool_or(col->>'id'='remark') from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x, lateral jsonb_array_elements(coalesce(x->'columns','[]'::jsonb)) col where x->>'id'='results'),true),
      'ca3Column',coalesce((select bool_or(col->>'id'='ca3') from jsonb_array_elements(coalesce(ts.template_json->'sections','[]'::jsonb)) x, lateral jsonb_array_elements(coalesce(x->'columns','[]'::jsonb)) col where x->>'id'='results'),true)
    ),
    'footerText',''
  )
from schools s
left join per_school ps on ps.school_id=s.id
left join template_switches ts on ts.school_id=s.id
on conflict (school_id) do nothing;

-- Pin the migrated settings onto already-issued report periods so historical
-- reprints keep the design that was active when the legacy templates were migrated.
update report_periods rp
   set report_settings_version=coalesce(rp.report_settings_version,rcs.version),
       report_design_id=coalesce(rp.report_design_id,'per-level'),
       report_settings_snapshot=coalesce(rp.report_settings_snapshot,rcs.settings),
       updated_at=now()
  from report_card_settings rcs
 where rcs.school_id=rp.school_id
   and rp.report_settings_snapshot is null;

alter table report_card_settings enable row level security;
alter table report_card_settings force row level security;
drop policy if exists report_card_settings_tenant_policy on report_card_settings;
create policy report_card_settings_tenant_policy on report_card_settings
using (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
with check (school_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Cleanup note: report_templates and report_template_versions remain read-only backups
-- for one release. Drop them only in a separately approved cleanup migration.

grant select, insert, update on report_card_settings to nextech_api;
grant update on report_periods to nextech_api;

-- Runtime owns the legacy template tables, so privileges alone cannot make
-- them read-only. Statement triggers block all application-level mutations.
create or replace function prevent_legacy_report_template_mutation()
returns trigger
language plpgsql
as $legacy_guard$
begin
  raise exception 'Legacy report template backups are read-only for this release'
    using errcode = '55000';
  return null;
end;
$legacy_guard$;

drop trigger if exists report_templates_read_only_dml on report_templates;
create trigger report_templates_read_only_dml
  before insert or update or delete on report_templates
  for each statement execute function prevent_legacy_report_template_mutation();
drop trigger if exists report_templates_read_only_truncate on report_templates;
create trigger report_templates_read_only_truncate
  before truncate on report_templates
  for each statement execute function prevent_legacy_report_template_mutation();

drop trigger if exists report_template_versions_read_only_dml on report_template_versions;
create trigger report_template_versions_read_only_dml
  before insert or update or delete on report_template_versions
  for each statement execute function prevent_legacy_report_template_mutation();
drop trigger if exists report_template_versions_read_only_truncate on report_template_versions;
create trigger report_template_versions_read_only_truncate
  before truncate on report_template_versions
  for each statement execute function prevent_legacy_report_template_mutation();

-- Keep read access for recovery; remove write grants from non-owner runtime roles.
do $legacy_read_only$
begin
  if exists (select 1 from pg_roles where rolname='nextech_worker') then
    execute 'revoke all on report_templates, report_template_versions from nextech_worker';
    execute 'grant select on report_templates, report_template_versions to nextech_worker';
  end if;
  if exists (select 1 from pg_roles where rolname='nextech_tenant_probe') then
    execute 'revoke all on report_templates, report_template_versions from nextech_tenant_probe';
    execute 'grant select on report_templates, report_template_versions to nextech_tenant_probe';
  end if;
end
$legacy_read_only$;

-- Follow-up hardening for the fixed report-card settings migration.
-- This is additive because 20261222_fixed_report_card_settings.sql is already deployed.

-- Rebuild design keys from the current school-section catalog. The original
-- migration lowercased after removing uppercase letters for unknown labels;
-- use the actual lowercased name here and preserve any prior valid design.
with school_levels as (
  select ss.school_id,
         case
           when lower(ss.name) ~ '(nursery|early[[:space:]_-]*years|pre.?school|pre.?nursery)' then 'nursery'
           when lower(ss.name) ~ '(primary|elementary)' then 'primary'
           when lower(ss.name) ~ '(junior|jss)' then 'jss'
           when lower(ss.name) ~ '(senior|sss)' then 'sss'
           else regexp_replace(lower(ss.name), '[^a-z0-9]+', '_', 'g')
         end as level_key,
         lower(regexp_replace(ss.name, '[^a-z0-9]+', '_', 'g')) as legacy_level_key
    from school_sections ss
   where ss.status='active'
),
normalized_designs as (
  select rcs.school_id,
         jsonb_object_agg(
           sl.level_key,
           case
             when sl.level_key='nursery' and coalesce(rcs.settings->'designByLevel'->>sl.level_key,rcs.settings->'designByLevel'->>sl.legacy_level_key) in ('nursery-ratings','classic-green')
               then coalesce(rcs.settings->'designByLevel'->>sl.level_key,rcs.settings->'designByLevel'->>sl.legacy_level_key)
             when sl.level_key<>'nursery' and coalesce(rcs.settings->'designByLevel'->>sl.level_key,rcs.settings->'designByLevel'->>sl.legacy_level_key) in ('classic-green','modern-banner','nigerian-dense')
               then coalesce(rcs.settings->'designByLevel'->>sl.level_key,rcs.settings->'designByLevel'->>sl.legacy_level_key)
             else 'classic-green'
           end
         ) as design_by_level
    from report_card_settings rcs
    join school_levels sl on sl.school_id=rcs.school_id
   group by rcs.school_id
)
update report_card_settings rcs
   set settings=jsonb_set(jsonb_set(rcs.settings,'{designByLevel}',nd.design_by_level,true),'{version}',to_jsonb(rcs.version+1),true),
       version=rcs.version+1,
       updated_at=now()
  from normalized_designs nd
 where nd.school_id=rcs.school_id
   and coalesce(rcs.settings->'designByLevel','{}'::jsonb) is distinct from nd.design_by_level;

-- Preserve the exact migrated settings for periods that were already issued
-- before snapshot support was added. Existing snapshots are never overwritten.
update report_periods rp
   set report_settings_version=rcs.version,
       report_design_id='per-level',
       report_settings_snapshot=rcs.settings,
       updated_at=now()
  from report_card_settings rcs
 where rcs.school_id=rp.school_id
   and rp.report_settings_snapshot is null;

-- Legacy template tables remain as read-only recovery copies for one release.
-- The runtime role owns these tables, so statement triggers enforce immutability
-- even where ownership would otherwise bypass ordinary GRANT/REVOKE controls.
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

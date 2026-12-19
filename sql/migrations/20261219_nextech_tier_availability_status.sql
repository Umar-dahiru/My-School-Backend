-- Central Tier 3 lifecycle state. This is the single source of truth for tier availability.
begin;

alter table tiers
  add column if not exists availability_status text not null default 'live'
    check (availability_status in ('coming_soon', 'in_development', 'live'));

update tiers
   set availability_status = case
     when code = 'tier_3' then 'in_development'
     else 'live'
   end,
   is_available = case
     when code = 'tier_3' then true
     else is_available
   end,
   updated_at = now();

create index if not exists tiers_availability_status_idx
  on tiers (availability_status, sort_order);

commit;

-- Per-level report card section visibility. Existing schools keep all sections enabled.
create table if not exists report_level_layouts (
  level text primary key check (level in ('Nursery', 'Primary', 'JSS', 'SSS')),
  sections jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table report_level_layouts enable row level security;

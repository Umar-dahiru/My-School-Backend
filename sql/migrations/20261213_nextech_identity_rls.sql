-- Nextech SMS global identity and school-membership RLS contexts.
-- Global users remain one identity per person; membership rows determine school access.
-- Platform operations and narrowly scoped school identity lookups use explicit
-- transaction-local context flags. This does not grant BYPASSRLS to the app role.

begin;

alter table users enable row level security;
alter table users force row level security;

drop policy if exists users_context_select on users;
create policy users_context_select on users
  for select
  using (
    current_setting('app.platform_auth', true) = 'true'
    or current_setting('app.identity_lookup', true) = 'true'
    or exists (
      select 1
        from school_memberships sm
       where sm.user_id = users.id
         and sm.school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
    or exists (
      select 1
        from platform_admins pa
       where pa.user_id = users.id
         and pa.status = 'active'
    )
  );

drop policy if exists users_context_insert on users;
create policy users_context_insert on users
  for insert
  with check (
    current_setting('app.platform_auth', true) = 'true'
    or current_setting('app.identity_lookup', true) = 'true'
  );

drop policy if exists users_context_update on users;
create policy users_context_update on users
  for update
  using (
    current_setting('app.platform_auth', true) = 'true'
    or current_setting('app.identity_lookup', true) = 'true'
    or exists (
      select 1
        from school_memberships sm
       where sm.user_id = users.id
         and sm.school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
    or exists (
      select 1
        from platform_admins pa
       where pa.user_id = users.id
         and pa.status = 'active'
    )
  )
  with check (
    current_setting('app.platform_auth', true) = 'true'
    or current_setting('app.identity_lookup', true) = 'true'
    or exists (
      select 1
        from school_memberships sm
       where sm.user_id = users.id
         and sm.school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    )
    or exists (
      select 1
        from platform_admins pa
       where pa.user_id = users.id
         and pa.status = 'active'
    )
  );

alter table school_memberships enable row level security;
alter table school_memberships force row level security;

drop policy if exists school_memberships_context_isolation on school_memberships;
create policy school_memberships_context_isolation on school_memberships
  using (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  )
  with check (
    current_setting('app.platform_auth', true) = 'true'
    or school_id = nullif(current_setting('app.tenant_id', true), '')::uuid
  );

commit;

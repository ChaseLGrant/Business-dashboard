-- Least-privilege runtime role + business-level row security.
-- The web app connects as dashboard_app (see docs/SETUP.md). Each request runs inside a
-- transaction that sets app.user_id and app.business_id; RLS only exposes that business's rows.
-- Migrations and CLI scripts run as the database owner.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'dashboard_app') then
    create role dashboard_app nologin;
  end if;
end $$;

grant usage on schema public to dashboard_app;
grant select, insert, update, delete on all tables in schema public to dashboard_app;
grant usage, select on all sequences in schema public to dashboard_app;
revoke insert, update, delete on channels from dashboard_app;

-- Supabase exposes the public schema over its REST API to anon/authenticated. This dashboard never
-- uses that path, so close it.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema public from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema public from authenticated';
  end if;
end $$;

create or replace function app_business_id() returns uuid language sql stable as
$$ select nullif(current_setting('app.business_id', true), '')::uuid $$;
create or replace function app_user_id() returns uuid language sql stable as
$$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

alter table businesses enable row level security;
create policy member_read on businesses for select to dashboard_app
  using (id in (select business_id from memberships where user_id = app_user_id()));

alter table memberships enable row level security;
create policy own_rows on memberships for select to dashboard_app using (user_id = app_user_id());

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_name = c.table_name and tb.table_schema = c.table_schema
    where c.table_schema = 'public' and c.column_name = 'business_id'
      and tb.table_type = 'BASE TABLE' and c.table_name not in ('memberships')
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy business_scope on %I to dashboard_app using (business_id = app_business_id()) with check (business_id = app_business_id())', t);
  end loop;
end $$;

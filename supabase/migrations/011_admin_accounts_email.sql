-- QRC admin accounts by email (Super Admin only).
-- Current admins are listed by email instead of user ID, an existing
-- registered user is made admin by selecting their email, and an admin
-- can be removed by email. Creating the login itself happens in the
-- browser with a temporary password (secondary Supabase client), then
-- make_admin_by_email grants the role; no password ever touches SQL.
-- Every RPC re-checks is_super_admin() server-side, so a normal admin,
-- teacher, student or parent calling them directly is rejected.
-- Run once in Supabase SQL Editor. Safe to re-run (idempotent).

set check_function_bodies = off;

-- Current admins + super admins, by email.
create or replace function public.list_admin_accounts()
returns table (user_id uuid, email text, full_name text, role text, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can view admin accounts';
  end if;
  return query
    select ur.user_id, u.email::text,
           coalesce(nullif(p.full_name, ''), u.raw_user_meta_data->>'full_name', ''),
           ur.role, ur.created_at
    from public.user_roles ur
    join auth.users u on u.id = ur.user_id
    left join public.profiles p on p.id = ur.user_id
    where ur.role in ('admin', 'super_admin')
    order by case ur.role when 'super_admin' then 0 else 1 end, u.email;
end $$;

-- All registered users, for the Make Admin email dropdown/search.
create or replace function public.list_users_for_admin()
returns table (user_id uuid, email text, full_name text, roles text[], created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can list users for admin creation';
  end if;
  return query
    select u.id, u.email::text,
           coalesce(nullif(p.full_name, ''), u.raw_user_meta_data->>'full_name', ''),
           coalesce(array_agg(ur.role order by ur.role) filter (where ur.role is not null), '{}'::text[]),
           u.created_at
    from auth.users u
    left join public.profiles p on p.id = u.id
    left join public.user_roles ur on ur.user_id = u.id
    where u.email is not null
    group by u.id, u.email, p.full_name, u.raw_user_meta_data, u.created_at
    order by u.email;
end $$;

-- Grant the admin role to an existing account, found by email.
create or replace function public.make_admin_by_email(p_email text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user auth.users%rowtype;
  v_name text;
  v_inserted int;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can make an admin';
  end if;
  select * into v_user from auth.users
   where lower(email) = lower(trim(coalesce(p_email, '')))
   limit 1;
  if not found then
    raise exception 'No account found with email %. Create the admin account first.', trim(coalesce(p_email, ''));
  end if;
  select coalesce(nullif(full_name, ''), '') into v_name
    from public.profiles where id = v_user.id;
  insert into public.user_roles (user_id, role, assigned_by)
  values (v_user.id, 'admin', auth.uid())
  on conflict (user_id, role) do nothing;
  get diagnostics v_inserted = row_count;
  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'admin_granted', 'user_roles', v_user.id::text,
          jsonb_build_object('email', v_user.email, 'already_admin', v_inserted = 0));
  return jsonb_build_object(
    'ok', true, 'user_id', v_user.id, 'email', v_user.email,
    'full_name', coalesce(v_name, ''),
    'already_admin', v_inserted = 0,
    'is_super_admin', exists (select 1 from public.user_roles
                               where user_id = v_user.id and role = 'super_admin'));
end $$;

-- Remove the admin role by email. The super_admin role is never touched.
create or replace function public.remove_admin_by_email(p_email text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user auth.users%rowtype;
  v_deleted int;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can remove an admin';
  end if;
  select * into v_user from auth.users
   where lower(email) = lower(trim(coalesce(p_email, '')))
   limit 1;
  if not found then
    raise exception 'No account found with email %', trim(coalesce(p_email, ''));
  end if;
  delete from public.user_roles
   where user_id = v_user.id and role = 'admin';
  get diagnostics v_deleted = row_count;
  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'admin_removed', 'user_roles', v_user.id::text,
          jsonb_build_object('email', v_user.email, 'removed', v_deleted > 0));
  return jsonb_build_object('ok', true, 'email', v_user.email,
                            'removed', v_deleted > 0);
end $$;

revoke all on function public.list_admin_accounts() from public, anon;
revoke all on function public.list_users_for_admin() from public, anon;
revoke all on function public.make_admin_by_email(text) from public, anon;
revoke all on function public.remove_admin_by_email(text) from public, anon;
grant execute on function public.list_admin_accounts() to authenticated;
grant execute on function public.list_users_for_admin() to authenticated;
grant execute on function public.make_admin_by_email(text) to authenticated;
grant execute on function public.remove_admin_by_email(text) to authenticated;

notify pgrst, 'reload schema';

-- Verification: the four functions exist. (They return data only when
-- called by the signed-in Super Admin from the website.)
select proname as function_name
from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('list_admin_accounts', 'list_users_for_admin',
                  'make_admin_by_email', 'remove_admin_by_email')
order by proname;

-- Verification: current admins by email.
select u.email, ur.role, ur.created_at::date as since
from public.user_roles ur
join auth.users u on u.id = ur.user_id
where ur.role in ('admin', 'super_admin')
order by ur.role, u.email;

-- QRC self-registration roles.
-- Students, teachers and parents may register themselves and receive that
-- role immediately. Admin and super_admin can NEVER be self-assigned:
-- admin is created by the super admin only.
-- Run once in Supabase SQL Editor. Safe to re-run (idempotent).

set check_function_bodies = off;

-- Helper used by RLS to avoid recursion on user_roles.
create or replace function public.has_any_role(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = p_user);
$$;
revoke all on function public.has_any_role(uuid) from public;
grant execute on function public.has_any_role(uuid) to authenticated;

-- On signup, assign the requested role automatically when it is one of
-- student / teacher / parent. Any other requested_role value is ignored.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text := new.raw_user_meta_data->>'requested_role';
begin
  insert into public.profiles (id, full_name, email, phone)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), new.email,
          nullif(new.raw_user_meta_data->>'phone',''))
  on conflict (id) do nothing;
  if v_role in ('student','teacher','parent') then
    insert into public.user_roles (user_id, role)
    values (new.id, v_role)
    on conflict (user_id, role) do nothing;
  end if;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Guard: unchanged for super_admin / admin / SQL editor, plus a narrow
-- self-registration exception. A signed-in user with no role yet may insert
-- ONLY their own student/teacher/parent role. Updates and deletes by
-- ordinary users remain blocked, as do admin/super_admin self-grants.
create or replace function public.guard_user_roles()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text := coalesce(new.role, old.role);
begin
  if auth.uid() is null then
    return coalesce(new, old);  -- SQL editor / service role / signup trigger
  end if;
  if public.is_super_admin() then
    return coalesce(new, old);
  end if;
  if public.is_admin() and v_role in ('teacher','student','parent') then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT'
     and new.user_id = auth.uid()
     and new.role in ('student','teacher','parent')
     and not exists (select 1 from public.user_roles where user_id = auth.uid()) then
    return new;
  end if;
  raise exception 'Not permitted to change role %', v_role;
end $$;
drop trigger if exists guard_user_roles_trg on public.user_roles;
create trigger guard_user_roles_trg before insert or update or delete on public.user_roles
  for each row execute function public.guard_user_roles();

-- RLS: allow the same narrow self-insert (the guard trigger re-checks it).
drop policy if exists roles_self_register on public.user_roles;
create policy roles_self_register on public.user_roles for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and role in ('student','teacher','parent')
    and not public.has_any_role(auth.uid())
  );

-- Backfill: anyone who already registered with a requested_role but has no
-- role row yet (for example before this migration ran) gets their role now.
insert into public.user_roles (user_id, role)
select u.id, u.raw_user_meta_data->>'requested_role'
from auth.users u
where u.raw_user_meta_data->>'requested_role' in ('student','teacher','parent')
  and not exists (select 1 from public.user_roles r where r.user_id = u.id)
on conflict (user_id, role) do nothing;

-- Verification: role counts. Admin/super_admin rows should only be the
-- accounts the super admin created.
select role, count(*) as accounts
from public.user_roles
group by role
order by role;

-- QRC Eziowelle: Teachers page must list ONLY teacher accounts.
--
-- Problem: migration 012's list_teachers_for_assignment() filtered
-- role = 'teacher', but accounts can hold more than one role row
-- (e.g. the Super Admin or a student test account that also picked up
-- a teacher role during registration/testing). Those accounts then
-- appeared in the Teachers dropdown even though they are not teachers.
--
-- Fix: return only PURE teacher accounts -- the account has the
-- teacher role and no student, parent, admin or super_admin role.
-- The roles list is returned too so the frontend can double-check.
-- Safe to re-run.

drop function if exists public.list_teachers_for_assignment();

create function public.list_teachers_for_assignment()
returns table (user_id uuid, email text, full_name text, roles text[])
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only Admin or Super Admin can assign subjects to teachers';
  end if;
  return query
    select u.id, u.email::text,
           coalesce(nullif(p.full_name, ''), u.raw_user_meta_data->>'full_name', ''),
           array_agg(distinct ur.role order by ur.role)
    from public.user_roles ur
    join auth.users u on u.id = ur.user_id
    left join public.profiles p on p.id = ur.user_id
    group by u.id, u.email, p.full_name, u.raw_user_meta_data
    having bool_or(ur.role = 'teacher')
       and not bool_or(ur.role in ('student', 'parent', 'admin', 'super_admin'))
    order by coalesce(nullif(p.full_name, ''), u.email);
end $$;
revoke all on function public.list_teachers_for_assignment() from public, anon;
grant execute on function public.list_teachers_for_assignment() to authenticated;

notify pgrst, 'reload schema';

-- Verification 1: accounts that WILL show on the Teachers page
-- (pure teachers only).
select u.email, array_agg(distinct ur.role order by ur.role) as roles
from public.user_roles ur
join auth.users u on u.id = ur.user_id
group by u.email
having bool_or(ur.role = 'teacher')
   and not bool_or(ur.role in ('student', 'parent', 'admin', 'super_admin'))
order by u.email;

-- Verification 2: accounts that have a teacher role PLUS another role.
-- These were the student / Super Admin accounts wrongly showing on the
-- Teachers page; they are now excluded. If one of them is a real
-- teacher, remove the extra role row for that account in user_roles.
select u.email, array_agg(distinct ur.role order by ur.role) as roles,
       'excluded from Teachers page' as note
from public.user_roles ur
join auth.users u on u.id = ur.user_id
group by u.email
having bool_or(ur.role = 'teacher')
   and bool_or(ur.role in ('student', 'parent', 'admin', 'super_admin'))
order by u.email;

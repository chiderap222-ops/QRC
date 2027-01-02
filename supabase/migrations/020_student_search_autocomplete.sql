-- QRC migration 020: student search autocomplete
--
-- Why: list_students_for_registration() (migration 008) only read
-- public.student_details. A student-role account with no
-- registration-details row yet (registered before details were
-- saved, email confirmation pending, or details saved only in auth
-- metadata) never appeared in Subject Registration search at all,
-- so searching their name found nobody.
--
-- This recreates the function from every student-role account,
-- left-joining registration details, profile and auth user. Name
-- falls back details -> profile -> auth metadata -> email prefix.
-- Email is returned for searching/display, and details_complete
-- lets the UI flag incomplete registrations. Teacher/Admin only,
-- same as before. Safe to re-run.

drop function if exists public.list_students_for_registration();

create function public.list_students_for_registration()
returns table (
  user_id uuid,
  full_name text,
  current_class text,
  admission_number text,
  email text,
  details_complete boolean
)
language sql stable security definer set search_path = public as $$
  select
    ur.user_id,
    coalesce(
      nullif(btrim(sd.full_name), ''),
      nullif(btrim(p.full_name), ''),
      nullif(btrim(au.raw_user_meta_data ->> 'full_name'), ''),
      nullif(btrim(au.raw_user_meta_data ->> 'name'), ''),
      nullif(split_part(coalesce(au.email, p.email, ''), '@', 1), ''),
      'Student'
    ) as full_name,
    sd.current_class,
    sd.admission_number,
    coalesce(nullif(btrim(p.email), ''), au.email) as email,
    (sd.user_id is not null) as details_complete
  from (select distinct user_id from public.user_roles where role = 'student') ur
  left join public.student_details sd on sd.user_id = ur.user_id
  left join public.profiles p on p.id = ur.user_id
  left join auth.users au on au.id = ur.user_id
  where public.has_role('teacher') or public.is_admin()
  order by sd.current_class nulls last, 2;
$$;

revoke all on function public.list_students_for_registration()
  from public, anon;
grant execute on function public.list_students_for_registration()
  to authenticated;

notify pgrst, 'reload schema';

-- Verification (direct query, because the function itself correctly
-- returns nothing without a signed-in teacher/admin): every
-- student-role account, including details_complete = false rows
-- that were invisible to Subject Registration search before.
select
  coalesce(nullif(btrim(sd.full_name), ''),
           nullif(btrim(p.full_name), ''),
           nullif(btrim(au.raw_user_meta_data ->> 'full_name'), ''),
           au.email, 'Student') as full_name,
  sd.current_class,
  sd.admission_number,
  coalesce(p.email, au.email) as email,
  (sd.user_id is not null) as details_complete
from (select distinct user_id from public.user_roles where role = 'student') ur
left join public.student_details sd on sd.user_id = ur.user_id
left join public.profiles p on p.id = ur.user_id
left join auth.users au on au.id = ur.user_id
order by sd.current_class nulls last, 1;

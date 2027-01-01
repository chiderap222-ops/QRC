-- QRC student registration details.
-- Run once in Supabase SQL Editor (after 001-005). Safe to re-run.
--
-- The student registration form collects more than the account itself
-- (class, Science/Arts/Commercial, guardian details, passport photo).
-- Those details live here, one row per student account, instead of
-- forcing a row into public.students (which needs an official
-- admission number and class record created by the school office).
-- The form also stores the same details in the account metadata, so
-- a registration is never lost if this migration has not run yet or
-- email confirmation is still pending.
--
-- Privacy: a student can read/write only their own row. Only Admin /
-- Super Admin can read or manage other students' registration rows.
-- Nobody else (anon, teacher, parent, other students) can read them.

set check_function_bodies = off;

create table if not exists public.student_details (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  full_name text not null default '',
  admission_number text,
  gender text check (gender in ('female', 'male')),
  date_of_birth date,
  admission_year int check (admission_year between 1991 and 2100),
  current_class text check (current_class in
    ('JSS 1', 'JSS 2', 'JSS 3', 'SS 1', 'SS 2', 'SS 3')),
  -- Department choice for senior students. No arm/section is collected.
  track text check (track in ('Science', 'Arts', 'Commercial')),
  academic_session text,
  current_term text check (current_term in
    ('First Term', 'Second Term', 'Third Term')),
  guardian_name text,
  guardian_phone text,
  guardian_email text,
  home_address text,
  photo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Senior students must choose Science, Arts or Commercial;
  -- junior students may leave it undecided.
  constraint student_details_ss_track check (
    current_class is null
    or current_class not like 'SS %'
    or track is not null
  )
);
create index if not exists student_details_class_idx
  on public.student_details (current_class);
create index if not exists student_details_admission_idx
  on public.student_details (admission_number);

alter table public.student_details enable row level security;

-- Student: read own registration row only. Admin: read all.
drop policy if exists student_details_read on public.student_details;
create policy student_details_read on public.student_details for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- Student: create own row only, and only with the student role.
drop policy if exists student_details_insert_own on public.student_details;
create policy student_details_insert_own on public.student_details for insert
  to authenticated
  with check (user_id = auth.uid() and public.has_role('student'));

-- Student: update own row only (form upserts on registration).
drop policy if exists student_details_update_own on public.student_details;
create policy student_details_update_own on public.student_details for update
  to authenticated
  using (user_id = auth.uid() and public.has_role('student'))
  with check (user_id = auth.uid() and public.has_role('student'));

-- Admin / Super Admin: manage any registration row.
drop policy if exists student_details_admin_write on public.student_details;
create policy student_details_admin_write on public.student_details for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Keep updated_at current.
create or replace function public.touch_student_details()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists student_details_touch on public.student_details;
create trigger student_details_touch before update on public.student_details
  for each row execute function public.touch_student_details();

-- Verification: columns of the new table (expect 18 rows), then how
-- many student registrations are stored (0 until a student registers
-- after this migration; an empty count result is still success).
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'student_details'
order by ordinal_position;

select current_class, count(*) as students
from public.student_details
group by current_class
order by current_class;

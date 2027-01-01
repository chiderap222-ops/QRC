-- QRC admission numbers: one student, one admission number.
-- Run once in Supabase SQL Editor (after 001-006). Safe to re-run.
--
-- How it works:
-- * An existing student may enter their admission number when they
--   register. The form first calls admission_number_taken(); a number
--   already used by somebody else is refused.
-- * A student with no admission number leaves the field blank and
--   registers with admission_number_status = 'pending'. An Admin /
--   Super Admin then assigns one from Portal > Students (automatic
--   QRC/<year>/<number>, or a manual number typed by the office).
-- * A new applicant uses Apply for Admission to request admission.
--   Before the application is saved the form calls
--   check_existing_student(); a child who is already a registered
--   student (or already has a live application) is blocked, so no
--   student can end up with two admission numbers.
-- * Both public checks return ONLY true/false. They never return a
--   name, number, phone, email or any other student record.
--
-- Note: creating the unique index below will fail if duplicate
-- admission numbers already exist in student_details. If that
-- happens, the office must correct the duplicate rows first, then
-- re-run this file. Nothing is deleted automatically.

set check_function_bodies = off;

-- ---------- status column ----------
alter table public.student_details
  add column if not exists admission_number_status text;

-- Clean blanks to null so "pending" is unambiguous.
update public.student_details
   set admission_number = nullif(btrim(admission_number), '');

update public.student_details
   set admission_number_status =
         case when admission_number is null then 'pending'
              else 'assigned' end
 where admission_number_status is null
    or admission_number_status not in ('pending', 'assigned')
    or (admission_number is null     and admission_number_status <> 'pending')
    or (admission_number is not null and admission_number_status <> 'assigned');

alter table public.student_details
  alter column admission_number_status set default 'pending';
alter table public.student_details
  alter column admission_number_status set not null;

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'student_details_admission_status_check') then
    alter table public.student_details
      add constraint student_details_admission_status_check
      check (admission_number_status in ('pending', 'assigned'));
  end if;
  if not exists (select 1 from pg_constraint
                  where conname = 'student_details_admission_status_match') then
    alter table public.student_details
      add constraint student_details_admission_status_match
      check ((admission_number is null     and admission_number_status = 'pending')
          or (admission_number is not null and admission_number_status = 'assigned'));
  end if;
end $$;

-- One admission number can belong to only one registered student
-- (case/space-insensitive). Pending students (null) are exempt.
create unique index if not exists student_details_admission_number_unique
  on public.student_details (lower(btrim(admission_number)))
  where admission_number is not null;

-- Counter for office-generated numbers: QRC/<year>/0001, 0002, ...
create sequence if not exists public.admission_number_seq start with 1;

-- ---------- normalisation helpers (internal) ----------
create or replace function public.qrc_normalize_name(p_text text)
returns text language sql immutable set search_path = public as $$
  -- Lowercase, punctuation removed, name parts sorted so
  -- "Adaeze Okafor" and "Okafor Adaeze" compare equal.
  with cleaned as (
    select nullif(btrim(regexp_replace(
             regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', ' ', 'g'),
             '\s+', ' ', 'g')), '') as n
  )
  select case when n is null then null
              else (select string_agg(tok, ' ' order by tok)
                      from unnest(string_to_array(n, ' ')) as tok)
         end
    from cleaned;
$$;

create or replace function public.qrc_normalize_phone(p_text text)
returns text language sql immutable set search_path = public as $$
  -- Digits only; Nigerian numbers compare on the last 10 digits so
  -- 0801..., +234801... and 234801... all match each other.
  select case
           when length(d) >= 10 then right(d, 10)
           else nullif(d, '')
         end
    from (select regexp_replace(coalesce(p_text, ''), '\D', '', 'g') as d) s;
$$;

create or replace function public.qrc_normalize_email(p_text text)
returns text language sql immutable set search_path = public as $$
  select nullif(lower(btrim(coalesce(p_text, ''))), '');
$$;

-- ---------- public boolean checks ----------
-- Is this admission number already used by a registered student or
-- by an official student record? Boolean only.
create or replace function public.admission_number_taken(p_number text)
returns boolean language sql stable security definer
set search_path = public as $$
  select nullif(btrim(coalesce(p_number, '')), '') is not null and (
    exists (select 1 from public.student_details
             where admission_number is not null
               and lower(btrim(admission_number)) = lower(btrim(p_number)))
    or
    exists (select 1 from public.students
             where lower(btrim(admission_number)) = lower(btrim(p_number)))
  );
$$;

-- Is this child already a registered/existing student, or already
-- the subject of a live admission application? Boolean only.
-- A match needs the child's name plus one more matching detail
-- (date of birth, guardian phone or guardian email), so a sibling
-- who merely shares a parent's phone/email is not blocked.
create or replace function public.check_existing_student(
  p_full_name text,
  p_dob date,
  p_guardian_phone text,
  p_email text)
returns boolean language plpgsql stable security definer
set search_path = public as $$
declare
  v_name  text := public.qrc_normalize_name(p_full_name);
  v_phone text := public.qrc_normalize_phone(p_guardian_phone);
  v_email text := public.qrc_normalize_email(p_email);
begin
  if v_name is null then
    return false;
  end if;

  -- Already registered as a student on the portal.
  if exists (
    select 1 from public.student_details sd
     where public.qrc_normalize_name(sd.full_name) = v_name
       and ((p_dob is not null and sd.date_of_birth = p_dob)
         or (v_phone is not null
             and public.qrc_normalize_phone(sd.guardian_phone) = v_phone)
         or (v_email is not null
             and public.qrc_normalize_email(sd.guardian_email) = v_email))
  ) then
    return true;
  end if;

  -- Already an official student record (office-created).
  if exists (
    select 1 from public.students s
     where public.qrc_normalize_name(s.full_name) = v_name
       and p_dob is not null
       and s.date_of_birth = p_dob
  ) then
    return true;
  end if;

  -- Already has a student portal account under this name + email.
  if v_email is not null and exists (
    select 1
      from public.profiles p
      join public.user_roles ur
        on ur.user_id = p.id and ur.role = 'student'
     where public.qrc_normalize_name(p.full_name) = v_name
       and public.qrc_normalize_email(p.email) = v_email
  ) then
    return true;
  end if;

  -- Duplicate live admission application for the same child.
  -- (A rejected application does not block applying again.)
  if exists (
    select 1 from public.admission_applications a
     where coalesce(a.status, 'new') <> 'rejected'
       and public.qrc_normalize_name(a.child_name) = v_name
       and ((p_dob is not null and a.date_of_birth = p_dob)
         or (v_phone is not null
             and public.qrc_normalize_phone(a.phone) = v_phone)
         or (v_email is not null
             and public.qrc_normalize_email(a.guardian_email) = v_email))
  ) then
    return true;
  end if;

  return false;
end $$;

revoke all on function public.admission_number_taken(text) from public;
revoke all on function public.check_existing_student(text, date, text, text) from public;
grant execute on function public.admission_number_taken(text)
  to anon, authenticated;
grant execute on function public.check_existing_student(text, date, text, text)
  to anon, authenticated;

-- ---------- guard: status stays in sync; numbers are office-owned --
create or replace function public.guard_student_admission_number()
returns trigger language plpgsql security definer
set search_path = public as $$
begin
  new.admission_number := nullif(btrim(coalesce(new.admission_number, '')), '');

  -- After registration, only Admin / Super Admin (or the SQL Editor /
  -- service role, where auth.uid() is null) may set or change the
  -- number. A student can never give themselves a second number.
  if tg_op = 'UPDATE'
     and auth.uid() is not null
     and not public.is_admin()
     and new.admission_number is distinct from old.admission_number then
    raise exception 'Admission numbers are assigned by the school office';
  end if;

  new.admission_number_status :=
    case when new.admission_number is null then 'pending'
         else 'assigned' end;
  return new;
end $$;

drop trigger if exists student_details_admission_guard on public.student_details;
create trigger student_details_admission_guard
  before insert or update on public.student_details
  for each row execute function public.guard_student_admission_number();

-- ---------- admin assignment ----------
-- Admin / Super Admin only. With p_number null/blank the office
-- number is generated as QRC/<current year>/<4-digit sequence>.
-- A student who already has a number keeps it: assigning a
-- different second number is refused.
create or replace function public.assign_admission_number(
  p_student_user_id uuid,
  p_number text default null)
returns text language plpgsql security definer
set search_path = public as $$
declare
  v_row    public.student_details%rowtype;
  v_number text := nullif(btrim(coalesce(p_number, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only an Admin or the Super Admin can assign admission numbers';
  end if;

  select * into v_row
    from public.student_details
   where user_id = p_student_user_id
   for update;
  if not found then
    raise exception 'Student registration not found';
  end if;

  if v_row.admission_number is not null then
    if v_number is null
       or lower(v_number) = lower(btrim(v_row.admission_number)) then
      return v_row.admission_number;
    end if;
    raise exception 'This student already has an admission number and cannot have a second one';
  end if;

  if v_number is not null then
    if length(v_number) < 3 or length(v_number) > 40 then
      raise exception 'Admission number must be between 3 and 40 characters';
    end if;
    if public.admission_number_taken(v_number) then
      raise exception 'That admission number is already used by another student';
    end if;
  else
    loop
      v_number := 'QRC/' || extract(year from current_date)::int::text
                  || '/' || lpad(nextval('public.admission_number_seq')::text, 4, '0');
      exit when not public.admission_number_taken(v_number);
    end loop;
  end if;

  update public.student_details
     set admission_number = v_number,
         admission_number_status = 'assigned'
   where user_id = p_student_user_id;

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'admission_number_assigned', 'student_details',
          p_student_user_id::text,
          jsonb_build_object('admission_number', v_number));

  return v_number;
end $$;

revoke all on function public.assign_admission_number(uuid, text) from public;
grant execute on function public.assign_admission_number(uuid, text)
  to authenticated;

-- Verification: status counts (pending = waiting for the office to
-- assign a number), then confirm the three functions exist.
select admission_number_status, count(*) as students
from public.student_details
group by admission_number_status
order by admission_number_status;

select routine_name
from information_schema.routines
where routine_schema = 'public'
  and routine_name in ('admission_number_taken',
                       'check_existing_student',
                       'assign_admission_number')
order by routine_name;

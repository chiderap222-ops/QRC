-- QRC teacher subject assignment + score entry + result publishing.
-- Run after 001-011 in Supabase SQL Editor. Safe to re-run.
--
-- MARK SCHEME NOTE: Exam 60 + CA 40 + Assignment 40 totals 140, not 100.
-- The configurable default here is Exam 60 + CA 20 + Assignment 20 = 100.
-- Admin/Super Admin can change the three maxima in School Settings, but
-- the database requires them to total exactly 100, and every score row
-- snapshots the scheme in force when it was saved.

set check_function_bodies = off;
create extension if not exists pgcrypto;

-- ---------- configurable mark scheme (must total 100) ----------
alter table public.school_settings
  add column if not exists exam_max numeric not null default 60,
  add column if not exists ca_max numeric not null default 20,
  add column if not exists assignment_max numeric not null default 20;

update public.school_settings set
  exam_max = coalesce(exam_max, 60),
  ca_max = coalesce(ca_max, 20),
  assignment_max = coalesce(assignment_max, 20)
where id = 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'school_settings_mark_scheme_total_100'
      and conrelid = 'public.school_settings'::regclass
  ) then
    alter table public.school_settings
      add constraint school_settings_mark_scheme_total_100
      check (exam_max >= 0 and ca_max >= 0 and assignment_max >= 0
             and exam_max + ca_max + assignment_max = 100);
  end if;
end $$;

-- ---------- teacher -> subject assignments (admin / super admin) ----------
create table if not exists public.teacher_subjects (
  id uuid primary key default gen_random_uuid(),
  teacher_user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  subject_name text not null,
  class_name text, -- null = all classes
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists teacher_subjects_unique
  on public.teacher_subjects
  (teacher_user_id, lower(subject_name), coalesce(class_name, ''));
create index if not exists teacher_subjects_teacher_idx
  on public.teacher_subjects (teacher_user_id);

-- Teachers with emails, for the Admin/Super Admin assignment screen.
create or replace function public.list_teachers_for_assignment()
returns table (user_id uuid, email text, full_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only Admin or Super Admin can assign subjects to teachers';
  end if;
  return query
    select ur.user_id, u.email::text,
           coalesce(nullif(p.full_name, ''), u.raw_user_meta_data->>'full_name', '')
    from public.user_roles ur
    join auth.users u on u.id = ur.user_id
    left join public.profiles p on p.id = ur.user_id
    where ur.role = 'teacher'
    order by coalesce(nullif(p.full_name, ''), u.email);
end $$;
revoke all on function public.list_teachers_for_assignment() from public, anon;
grant execute on function public.list_teachers_for_assignment() to authenticated;

-- Is the signed-in teacher assigned this subject (and class, if scoped)?
create or replace function public.teacher_can_enter_scores(
  p_subject_name text, p_class_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('teacher') and exists (
    select 1 from public.teacher_subjects ts
    where ts.teacher_user_id = auth.uid()
      and lower(ts.subject_name) = lower(trim(coalesce(p_subject_name, '')))
      and (ts.class_name is null
           or ts.class_name = p_class_name)
  );
$$;
revoke all on function public.teacher_can_enter_scores(text, text) from public, anon;
grant execute on function public.teacher_can_enter_scores(text, text) to authenticated;

-- ---------- student scores ----------
create table if not exists public.student_scores (
  id uuid primary key default gen_random_uuid(),
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  student_name text,
  admission_number text,
  class_name text,
  subject_id uuid references public.subjects(id) on delete set null,
  subject_name text not null,
  session_name text not null,
  term_name text not null
    check (term_name in ('First Term', 'Second Term', 'Third Term')),
  ca_score numeric,
  assignment_score numeric,
  exam_score numeric,
  -- Scheme snapshot: the maxima in force when the score was saved.
  ca_max numeric not null default 20,
  assignment_max numeric not null default 20,
  exam_max numeric not null default 60,
  total numeric generated always as
    (coalesce(ca_score, 0) + coalesce(assignment_score, 0)
     + coalesce(exam_score, 0)) stored,
  grade text generated always as (
    case
      when coalesce(ca_score, 0) + coalesce(assignment_score, 0)
           + coalesce(exam_score, 0) >= 70 then 'A'
      when coalesce(ca_score, 0) + coalesce(assignment_score, 0)
           + coalesce(exam_score, 0) >= 60 then 'B'
      when coalesce(ca_score, 0) + coalesce(assignment_score, 0)
           + coalesce(exam_score, 0) >= 50 then 'C'
      when coalesce(ca_score, 0) + coalesce(assignment_score, 0)
           + coalesce(exam_score, 0) >= 45 then 'D'
      when coalesce(ca_score, 0) + coalesce(assignment_score, 0)
           + coalesce(exam_score, 0) >= 40 then 'E'
      else 'F'
    end) stored,
  remark text,
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'published')),
  entered_by uuid references auth.users(id) on delete set null,
  published_by uuid references auth.users(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint student_scores_scheme_total_100
    check (ca_max >= 0 and assignment_max >= 0 and exam_max >= 0
           and ca_max + assignment_max + exam_max = 100),
  constraint student_scores_ca_range
    check (ca_score is null or (ca_score >= 0 and ca_score <= ca_max)),
  constraint student_scores_assignment_range
    check (assignment_score is null
           or (assignment_score >= 0 and assignment_score <= assignment_max)),
  constraint student_scores_exam_range
    check (exam_score is null or (exam_score >= 0 and exam_score <= exam_max)),
  constraint student_scores_total_max_100
    check (coalesce(ca_score, 0) + coalesce(assignment_score, 0)
           + coalesce(exam_score, 0) <= 100)
);
create unique index if not exists student_scores_unique
  on public.student_scores
  (student_user_id, lower(subject_name), session_name, term_name);
create index if not exists student_scores_lookup_idx
  on public.student_scores (session_name, term_name, class_name, status);

-- Guard: snapshot the current scheme server-side (client values are
-- ignored), teachers only for assigned subjects/classes, teachers can
-- never publish or edit a published score, submitted scores must be
-- complete. Admin/Super Admin may do all of the above except break
-- the range/total checks.
create or replace function public.guard_student_scores()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ca numeric; v_as numeric; v_ex numeric;
begin
  if auth.uid() is not null and not public.is_admin() then
    if not public.teacher_can_enter_scores(new.subject_name, new.class_name) then
      raise exception 'You are not assigned to enter scores for % (%)',
        new.subject_name, coalesce(new.class_name, 'all classes');
    end if;
    if new.status = 'published' then
      raise exception 'Only Admin or Super Admin can publish results';
    end if;
    if tg_op = 'UPDATE' and old.status = 'published' then
      raise exception 'Published scores can only be changed by Admin or Super Admin';
    end if;
    new.entered_by := auth.uid();
    new.published_by := null;
    new.published_at := null;
  end if;

  if new.status = 'submitted'
     and (new.ca_score is null or new.assignment_score is null
          or new.exam_score is null) then
    raise exception 'Submitted scores need CA, Assignment and Exam marks';
  end if;

  -- Keep the original snapshot on a published row an admin is editing;
  -- otherwise snapshot the scheme currently in School Settings.
  if not (tg_op = 'UPDATE' and (old.status = 'published' or new.status = 'published')) then
    select ca_max, assignment_max, exam_max into v_ca, v_as, v_ex
    from public.school_settings where id = 1;
    new.ca_max := coalesce(v_ca, 20);
    new.assignment_max := coalesce(v_as, 20);
    new.exam_max := coalesce(v_ex, 60);
  end if;

  if coalesce(new.ca_score, 0) > new.ca_max
     or coalesce(new.assignment_score, 0) > new.assignment_max
     or coalesce(new.exam_score, 0) > new.exam_max then
    raise exception 'A mark is above its maximum (CA %, Assignment %, Exam %)',
      new.ca_max, new.assignment_max, new.exam_max;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists student_scores_guard on public.student_scores;
create trigger student_scores_guard
  before insert or update on public.student_scores
  for each row execute function public.guard_student_scores();

-- Students to score: those registered for the subject this session/term,
-- plus everyone in the selected class (registration may be incomplete).
-- Minimal fields only; teacher must be assigned the subject/class.
create or replace function public.list_students_for_scores(
  p_subject_name text, p_class_name text,
  p_session_name text, p_term_name text)
returns table (user_id uuid, full_name text, current_class text,
               admission_number text, registered boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.is_admin()
          or public.teacher_can_enter_scores(p_subject_name, p_class_name)) then
    raise exception 'You are not assigned to enter scores for this subject';
  end if;
  return query
    select sd.user_id, sd.full_name, sd.current_class, sd.admission_number,
           exists (
             select 1 from public.student_subjects ss
             where ss.student_user_id = sd.user_id
               and lower(ss.subject_name) = lower(trim(coalesce(p_subject_name, '')))
               and ss.session_name = p_session_name
               and ss.term_name = p_term_name
           ) as registered
    from public.student_details sd
    where exists (
            select 1 from public.student_subjects ss
            where ss.student_user_id = sd.user_id
              and lower(ss.subject_name) = lower(trim(coalesce(p_subject_name, '')))
              and ss.session_name = p_session_name
              and ss.term_name = p_term_name
          )
       or (p_class_name is not null and p_class_name <> ''
           and sd.current_class = p_class_name)
    order by sd.current_class, sd.full_name;
end $$;
revoke all on function public.list_students_for_scores(text, text, text, text)
  from public, anon;
grant execute on function public.list_students_for_scores(text, text, text, text)
  to authenticated;

-- ---------- publish into result_summaries (PIN checking reads these) ----------
alter table public.result_summaries
  add column if not exists assignment_score numeric,
  add column if not exists ca_max numeric,
  add column if not exists assignment_max numeric,
  add column if not exists exam_max numeric,
  add column if not exists class_name text,
  add column if not exists student_user_id uuid
    references public.profiles(id) on delete set null;

create or replace function public.publish_results(
  p_session_name text, p_term_name text, p_class_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_student_id uuid;
  v_published int := 0;
  v_skipped int := 0;
  v_students int := 0;
begin
  if not public.is_admin() then
    raise exception 'Only Admin or Super Admin can publish results';
  end if;

  for r in
    select sc.*,
           coalesce(nullif(trim(sc.admission_number), ''),
                    nullif(trim(sd.admission_number), '')) as adm,
           coalesce(nullif(trim(sc.student_name), ''),
                    nullif(trim(sd.full_name), '')) as sname,
           coalesce(sc.class_name, sd.current_class) as cname
    from public.student_scores sc
    left join public.student_details sd on sd.user_id = sc.student_user_id
    where sc.session_name = p_session_name
      and sc.term_name = p_term_name
      and sc.status in ('submitted', 'published')
      and (p_class_name is null or p_class_name = ''
           or coalesce(sc.class_name, sd.current_class) = p_class_name)
  loop
    if r.adm is null then
      v_skipped := v_skipped + 1; -- no admission number: cannot PIN-check
      continue;
    end if;

    -- Official student record PIN checking reads from.
    insert into public.students (user_id, admission_number, full_name)
    values (r.student_user_id, r.adm, coalesce(r.sname, 'Student'))
    on conflict (admission_number) do update
      set user_id = coalesce(public.students.user_id, excluded.user_id),
          full_name = excluded.full_name,
          updated_at = now()
    returning id into v_student_id;

    insert into public.result_summaries
      (student_id, student_user_id, session_name, term_name, subject_name,
       ca_score, assignment_score, exam_score, total, grade, remark,
       ca_max, assignment_max, exam_max, class_name, published)
    values
      (v_student_id, r.student_user_id, r.session_name, r.term_name,
       r.subject_name, r.ca_score, r.assignment_score, r.exam_score,
       r.total, r.grade, r.remark,
       r.ca_max, r.assignment_max, r.exam_max, r.cname, true)
    on conflict (student_id, session_name, term_name, subject_name) do update
      set student_user_id = excluded.student_user_id,
          ca_score = excluded.ca_score,
          assignment_score = excluded.assignment_score,
          exam_score = excluded.exam_score,
          total = excluded.total,
          grade = excluded.grade,
          remark = excluded.remark,
          ca_max = excluded.ca_max,
          assignment_max = excluded.assignment_max,
          exam_max = excluded.exam_max,
          class_name = excluded.class_name,
          published = true;

    update public.student_scores
       set status = 'published', published_by = auth.uid(),
           published_at = now()
     where id = r.id;
    v_published := v_published + 1;
  end loop;

  select count(distinct student_user_id) into v_students
  from public.student_scores
  where session_name = p_session_name and term_name = p_term_name
    and status = 'published'
    and (p_class_name is null or p_class_name = '' or class_name = p_class_name);

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'results_published', 'student_scores',
          p_session_name || ' ' || p_term_name,
          jsonb_build_object('class', p_class_name,
                             'published', v_published,
                             'skipped_no_admission_number', v_skipped));

  return jsonb_build_object(
    'published', v_published,
    'skipped_no_admission_number', v_skipped,
    'students', v_students);
end $$;
revoke all on function public.publish_results(text, text, text) from public, anon;
grant execute on function public.publish_results(text, text, text) to authenticated;

-- ---------- result sheet data: include Assignment + scheme snapshot ----------
create or replace function public.redeem_result_code(
  p_admission_number text, p_code text,
  p_session_name text, p_term_name text)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_code public.result_access_codes%rowtype;
  v_student public.students%rowtype;
  v_admission text := trim(coalesce(p_admission_number, ''));
  v_subjects jsonb; v_class text; v_overall text; v_scheme jsonb;
  v_rows int;
begin
  select * into v_code from public.result_access_codes
   where code_hash = encode(sha256(convert_to(upper(trim(coalesce(p_code, ''))), 'UTF8')), 'hex')
     and session_name = trim(coalesce(p_session_name, ''))
     and term_name = trim(coalesce(p_term_name, ''))
     and (admission_number is null
          or lower(admission_number) = lower(v_admission))
   for update;
  if not found or v_code.status <> 'unused'
     or v_code.used_count >= v_code.max_uses
     or (v_code.expires_at is not null and v_code.expires_at < now()) then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false);
  end if;

  select * into v_student from public.students
   where lower(admission_number) = lower(v_admission)
   limit 1;
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', subject_name, 'ca', ca_score,
           'assignment', assignment_score, 'exam', exam_score,
           'total', total, 'grade', grade, 'remark', remark,
           'ca_max', ca_max, 'assignment_max', assignment_max,
           'exam_max', exam_max) order by subject_name), '[]'::jsonb),
         max(overall_remark), max(class_name),
         (select jsonb_build_object('ca_max', ca_max,
                  'assignment_max', assignment_max, 'exam_max', exam_max)
          from public.result_summaries rs2
          where rs2.student_id = v_student.id
            and rs2.session_name = v_code.session_name
            and rs2.term_name = v_code.term_name and rs2.published
          order by rs2.subject_name limit 1)
    into v_subjects, v_overall, v_class, v_scheme
    from public.result_summaries
   where student_id = v_student.id and session_name = v_code.session_name
     and term_name = v_code.term_name and published = true;
  if v_student.id is null or v_subjects = '[]'::jsonb then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false);  -- not published yet; code not consumed
  end if;

  if v_class is null then
    select name into v_class from public.classes where id = v_student.class_id;
  end if;

  update public.result_access_codes
     set used_count = used_count + 1,
         status = case when used_count + 1 >= max_uses then 'redeemed' else 'unused' end
   where id = v_code.id and status = 'unused' and used_count < max_uses;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    return jsonb_build_object('ok', false);
  end if;

  insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
  values (v_code.id, v_student.admission_number, auth.uid(), true);
  return jsonb_build_object('ok', true,
    'student_name', v_student.full_name, 'admission_number', v_student.admission_number,
    'class_name', v_class, 'session_name', v_code.session_name,
    'term_name', v_code.term_name, 'subjects', v_subjects,
    'mark_scheme', v_scheme, 'overall_remark', v_overall);
end $$;
grant execute on function public.redeem_result_code(text, text, text, text)
  to anon, authenticated;

create or replace function public.save_result_access(
  p_admission_number text, p_session_name text, p_term_name text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_student public.students%rowtype;
  v_subjects jsonb;
  v_overall text;
  v_class text;
  v_scheme jsonb;
begin
  if auth.uid() is null or not public.has_role('student') then
    return false;
  end if;
  if not exists (
    select 1 from public.student_details
    where user_id = auth.uid()
      and lower(btrim(coalesce(admission_number,''))) = lower(btrim(p_admission_number))
  ) and not exists (
    select 1 from public.students
    where user_id = auth.uid()
      and lower(btrim(admission_number)) = lower(btrim(p_admission_number))
  ) then
    return false;
  end if;

  select * into v_student from public.students
  where lower(btrim(admission_number)) = lower(btrim(p_admission_number))
  limit 1;
  if v_student.id is null then return false; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'subject', subject_name, 'ca', ca_score,
      'assignment', assignment_score, 'exam', exam_score,
      'total', total, 'grade', grade, 'remark', remark,
      'ca_max', ca_max, 'assignment_max', assignment_max,
      'exam_max', exam_max)
      order by subject_name), '[]'::jsonb),
    max(overall_remark), max(class_name),
    (select jsonb_build_object('ca_max', ca_max,
              'assignment_max', assignment_max, 'exam_max', exam_max)
     from public.result_summaries rs2
     where rs2.student_id = v_student.id
       and rs2.session_name = p_session_name
       and rs2.term_name = p_term_name and rs2.published
     order by rs2.subject_name limit 1)
  into v_subjects, v_overall, v_class, v_scheme
  from public.result_summaries
  where student_id = v_student.id
    and session_name = p_session_name
    and term_name = p_term_name
    and published;
  if v_subjects = '[]'::jsonb then return false; end if;
  if v_class is null then
    select name into v_class from public.classes where id = v_student.class_id;
  end if;

  insert into public.student_result_access
    (user_id, admission_number, session_name, term_name, result_snapshot, accessed_at)
  values (auth.uid(), v_student.admission_number, p_session_name, p_term_name,
    jsonb_build_object(
      'ok', true,
      'student_name', v_student.full_name,
      'admission_number', v_student.admission_number,
      'class_name', v_class,
      'session_name', p_session_name,
      'term_name', p_term_name,
      'subjects', v_subjects,
      'mark_scheme', v_scheme,
      'overall_remark', v_overall),
    now())
  on conflict (user_id, admission_number, session_name, term_name)
  do update set result_snapshot = excluded.result_snapshot,
                accessed_at = now();
  return true;
end $$;
revoke all on function public.save_result_access(text,text,text) from public, anon;
grant execute on function public.save_result_access(text,text,text) to authenticated;

-- ---------- RLS ----------
alter table public.teacher_subjects enable row level security;
alter table public.student_scores enable row level security;

drop policy if exists teacher_subjects_read on public.teacher_subjects;
create policy teacher_subjects_read on public.teacher_subjects for select
  to authenticated
  using (teacher_user_id = auth.uid() or public.is_admin());
drop policy if exists teacher_subjects_admin_write on public.teacher_subjects;
create policy teacher_subjects_admin_write on public.teacher_subjects for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists student_scores_admin_all on public.student_scores;
create policy student_scores_admin_all on public.student_scores for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists student_scores_teacher_read on public.student_scores;
create policy student_scores_teacher_read on public.student_scores for select
  to authenticated
  using (public.teacher_can_enter_scores(subject_name, class_name));
drop policy if exists student_scores_teacher_insert on public.student_scores;
create policy student_scores_teacher_insert on public.student_scores for insert
  to authenticated
  with check (status in ('draft', 'submitted')
              and public.teacher_can_enter_scores(subject_name, class_name));
drop policy if exists student_scores_teacher_update on public.student_scores;
create policy student_scores_teacher_update on public.student_scores for update
  to authenticated
  using (status in ('draft', 'submitted')
         and public.teacher_can_enter_scores(subject_name, class_name))
  with check (status in ('draft', 'submitted')
              and public.teacher_can_enter_scores(subject_name, class_name));
-- Student reads own published scores; verified guardian reads child's.
drop policy if exists student_scores_student_read on public.student_scores;
create policy student_scores_student_read on public.student_scores for select
  to authenticated
  using (status = 'published' and (
    student_user_id = auth.uid()
    or exists (
      select 1 from public.students st
      join public.student_guardians g on g.student_id = st.id
      where st.user_id = public.student_scores.student_user_id
        and g.guardian_id = auth.uid() and g.verified
    )
  ));

notify pgrst, 'reload schema';

-- Verification: mark scheme (must total 100), new tables, functions.
select exam_max, ca_max, assignment_max,
       exam_max + ca_max + assignment_max as scheme_total
from public.school_settings where id = 1;
select table_name from information_schema.tables
where table_schema = 'public'
  and table_name in ('teacher_subjects', 'student_scores')
order by table_name;
select proname as function_name from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('list_teachers_for_assignment', 'teacher_can_enter_scores',
                  'list_students_for_scores', 'publish_results')
order by proname;
select count(*) as teacher_subject_assignments from public.teacher_subjects;
select status, count(*) as scores from public.student_scores group by status;

-- QRC result positions + remarks (migration 017).
-- Run after 001-016 in Supabase SQL Editor. Safe to re-run.
--
-- What this adds:
--   1. Per-subject position: rank by total among students in the
--      same class doing that subject that session/term
--      (e.g. 3rd of 42 in Mathematics).
--   2. Overall position: rank by average (then total) among
--      students in the same class/set that session/term
--      (e.g. 5th of 60).
--   3. Remark per subject from performance when blank:
--      70+ Excellent, 60-69 Very Good, 50-59 Good,
--      45-49 Pass, 40-44 Fair, below 40 Failed.
--   4. publish_results() computes positions every time Admin
--      publishes; existing published results are backfilled.
--   5. redeem_result_code() and save_result_access() return the
--      positions so the sheet + dashboard download show them.

set check_function_bodies = off;

alter table public.result_summaries
  add column if not exists subject_position int,
  add column if not exists subject_cohort int,
  add column if not exists overall_position int,
  add column if not exists class_size int;

create or replace function public.remark_for_total(p_total numeric)
returns text language sql immutable as $$
  select case
    when p_total is null then null
    when p_total >= 70 then 'Excellent'
    when p_total >= 60 then 'Very Good'
    when p_total >= 50 then 'Good'
    when p_total >= 45 then 'Pass'
    when p_total >= 40 then 'Fair'
    else 'Failed'
  end
$$;

-- Recompute positions for one session/term (all classes, so a
-- class published in parts still ranks against the whole class).
-- Internal only: called by publish_results() and the backfill.
create or replace function public.compute_result_positions(
  p_session_name text, p_term_name text)
returns void language plpgsql security definer
set search_path = public as $$
declare
  v_session text := public.normalize_session(p_session_name);
  v_term text := public.normalize_term(p_term_name);
begin
  -- Fill blank remarks from performance.
  update public.result_summaries
     set remark = public.remark_for_total(total)
   where public.normalize_session(session_name) = v_session
     and public.normalize_term(term_name) = v_term
     and published
     and coalesce(nullif(btrim(remark), ''), '') = ''
     and total is not null;

  -- Subject position within class + subject cohort.
  with ranked as (
    select id,
      rank() over (
        partition by coalesce(class_name, ''), subject_name
        order by total desc nulls last) as pos,
      count(*) over (
        partition by coalesce(class_name, ''), subject_name) as cohort
    from public.result_summaries
    where public.normalize_session(session_name) = v_session
      and public.normalize_term(term_name) = v_term
      and published
  )
  update public.result_summaries rs
     set subject_position = ranked.pos,
         subject_cohort = ranked.cohort
    from ranked
   where rs.id = ranked.id;

  -- Overall position within class/set by average, then total.
  with per_student as (
    select student_id,
           coalesce(max(class_name), '') as cname,
           avg(total) as avg_total,
           sum(total) as sum_total
    from public.result_summaries
    where public.normalize_session(session_name) = v_session
      and public.normalize_term(term_name) = v_term
      and published and total is not null
    group by student_id
  ), ranked as (
    select student_id,
      rank() over (
        partition by cname
        order by avg_total desc, sum_total desc) as pos,
      count(*) over (partition by cname) as class_size
    from per_student
  )
  update public.result_summaries rs
     set overall_position = ranked.pos,
         class_size = ranked.class_size
    from ranked
   where rs.student_id = ranked.student_id
     and public.normalize_session(rs.session_name) = v_session
     and public.normalize_term(rs.term_name) = v_term
     and rs.published;
end $$;
revoke all on function public.compute_result_positions(text, text)
  from public, anon, authenticated;

-- ---------- publish: remarks + positions ----------
create or replace function public.publish_results(
  p_session_name text, p_term_name text, p_class_name text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_student_id uuid;
  v_published int := 0;
  v_skipped int := 0;
  v_students int := 0;
  v_session text := public.normalize_session(p_session_name);
  v_term text := public.normalize_term(p_term_name);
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
    where public.normalize_session(sc.session_name) = v_session
      and public.normalize_term(sc.term_name) = v_term
      and sc.status in ('submitted', 'published')
      and (p_class_name is null or p_class_name = ''
           or coalesce(sc.class_name, sd.current_class) = p_class_name)
  loop
    if r.adm is null then
      v_skipped := v_skipped + 1;
      continue;
    end if;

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
      (v_student_id, r.student_user_id, v_session, v_term,
       r.subject_name, r.ca_score, r.assignment_score, r.exam_score,
       r.total, r.grade,
       coalesce(nullif(btrim(r.remark), ''),
                public.remark_for_total(r.total)),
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

  -- Positions across the whole session/term, not just this class.
  perform public.compute_result_positions(v_session, v_term);

  select count(distinct student_user_id) into v_students
  from public.student_scores
  where public.normalize_session(session_name) = v_session
    and public.normalize_term(term_name) = v_term
    and status = 'published'
    and (p_class_name is null or p_class_name = '' or class_name = p_class_name);

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'results_published', 'student_scores',
          v_session || ' ' || v_term,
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

-- ---------- backfill existing published results ----------
do $$
declare r record;
begin
  for r in
    select distinct public.normalize_session(session_name) as s,
                    public.normalize_term(term_name) as t
    from public.result_summaries where published
  loop
    perform public.compute_result_positions(r.s, r.t);
  end loop;
end $$;

-- ---------- redemption: include positions + remarks ----------
create or replace function public.redeem_result_code(
  p_admission_number text, p_code text,
  p_session_name text, p_term_name text)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_code public.result_access_codes%rowtype;
  v_student public.students%rowtype;
  v_admission text := public.normalize_admission(p_admission_number);
  v_session text := public.normalize_session(p_session_name);
  v_term text := public.normalize_term(p_term_name);
  v_subjects jsonb; v_class text; v_overall text; v_scheme jsonb;
  v_overall_pos int; v_class_size int;
  v_rows int;
begin
  select * into v_code from public.result_access_codes
   where code_hash = encode(sha256(convert_to(public.normalize_code(p_code), 'UTF8')), 'hex')
     and public.normalize_session(session_name) = v_session
     and public.normalize_term(term_name) = v_term
     and (admission_number is null
          or public.normalize_admission(admission_number) = v_admission)
   for update;

  if not found then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (null, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false, 'reason', 'invalid_or_mismatch');
  end if;

  if v_code.status = 'revoked' then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false, 'reason', 'code_revoked');
  end if;
  if v_code.expires_at is not null and v_code.expires_at < now() then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false, 'reason', 'code_expired');
  end if;
  if v_code.status <> 'unused' or v_code.used_count >= v_code.max_uses then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false, 'reason', 'code_used');
  end if;

  select * into v_student from public.students
   where public.normalize_admission(admission_number) = v_admission
   limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', subject_name, 'ca', ca_score,
           'assignment', assignment_score, 'exam', exam_score,
           'total', total, 'grade', grade,
           'remark', coalesce(nullif(btrim(remark), ''),
                              public.remark_for_total(total)),
           'subject_position', subject_position,
           'subject_cohort', subject_cohort,
           'ca_max', ca_max, 'assignment_max', assignment_max,
           'exam_max', exam_max) order by subject_name), '[]'::jsonb),
         max(overall_remark), max(class_name),
         max(overall_position), max(class_size),
         (select jsonb_build_object('ca_max', ca_max,
                  'assignment_max', assignment_max, 'exam_max', exam_max)
          from public.result_summaries rs2
          where rs2.student_id = v_student.id
            and public.normalize_session(rs2.session_name) = v_session
            and public.normalize_term(rs2.term_name) = v_term
            and rs2.published
          order by rs2.subject_name limit 1)
    into v_subjects, v_overall, v_class, v_overall_pos, v_class_size, v_scheme
    from public.result_summaries
   where student_id = v_student.id
     and public.normalize_session(session_name) = v_session
     and public.normalize_term(term_name) = v_term
     and published = true;

  if v_student.id is null or v_subjects = '[]'::jsonb then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false, 'reason', 'result_not_published',
      'session_name', v_session, 'term_name', v_term);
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
    return jsonb_build_object('ok', false, 'reason', 'code_used');
  end if;

  insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
  values (v_code.id, v_student.admission_number, auth.uid(), true);
  return jsonb_build_object('ok', true,
    'student_name', v_student.full_name,
    'admission_number', v_student.admission_number,
    'class_name', v_class, 'session_name', v_session,
    'term_name', v_term, 'subjects', v_subjects,
    'overall_position', v_overall_pos, 'class_size', v_class_size,
    'mark_scheme', v_scheme, 'overall_remark', v_overall);
end $$;
grant execute on function public.redeem_result_code(text, text, text, text)
  to anon, authenticated;

-- ---------- dashboard snapshot: include positions + remarks ----------
create or replace function public.save_result_access(
  p_admission_number text, p_session_name text, p_term_name text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_student public.students%rowtype;
  v_subjects jsonb;
  v_overall text;
  v_class text;
  v_scheme jsonb;
  v_overall_pos int;
  v_class_size int;
  v_session text := public.normalize_session(p_session_name);
  v_term text := public.normalize_term(p_term_name);
  v_admission text := public.normalize_admission(p_admission_number);
begin
  if auth.uid() is null or not public.has_role('student') then
    return false;
  end if;
  if not exists (
    select 1 from public.student_details
    where user_id = auth.uid()
      and public.normalize_admission(admission_number) = v_admission
  ) and not exists (
    select 1 from public.students
    where user_id = auth.uid()
      and public.normalize_admission(admission_number) = v_admission
  ) then
    return false;
  end if;

  select * into v_student from public.students
  where public.normalize_admission(admission_number) = v_admission
  limit 1;
  if v_student.id is null then return false; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'subject', subject_name, 'ca', ca_score,
      'assignment', assignment_score, 'exam', exam_score,
      'total', total, 'grade', grade,
      'remark', coalesce(nullif(btrim(remark), ''),
                         public.remark_for_total(total)),
      'subject_position', subject_position,
      'subject_cohort', subject_cohort,
      'ca_max', ca_max, 'assignment_max', assignment_max,
      'exam_max', exam_max)
      order by subject_name), '[]'::jsonb),
    max(overall_remark), max(class_name),
    max(overall_position), max(class_size),
    (select jsonb_build_object('ca_max', ca_max,
              'assignment_max', assignment_max, 'exam_max', exam_max)
     from public.result_summaries rs2
     where rs2.student_id = v_student.id
       and public.normalize_session(rs2.session_name) = v_session
       and public.normalize_term(rs2.term_name) = v_term and rs2.published
     order by rs2.subject_name limit 1)
  into v_subjects, v_overall, v_class, v_overall_pos, v_class_size, v_scheme
  from public.result_summaries
  where student_id = v_student.id
    and public.normalize_session(session_name) = v_session
    and public.normalize_term(term_name) = v_term
    and published;
  if v_subjects = '[]'::jsonb then return false; end if;
  if v_class is null then
    select name into v_class from public.classes where id = v_student.class_id;
  end if;

  insert into public.student_result_access
    (user_id, admission_number, session_name, term_name, result_snapshot, accessed_at)
  values (auth.uid(), v_student.admission_number, v_session, v_term,
    jsonb_build_object(
      'ok', true,
      'student_name', v_student.full_name,
      'admission_number', v_student.admission_number,
      'class_name', v_class,
      'session_name', v_session,
      'term_name', v_term,
      'subjects', v_subjects,
      'overall_position', v_overall_pos,
      'class_size', v_class_size,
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

notify pgrst, 'reload schema';

-- ---------- verification: read these after running ----------
-- 1) New columns exist.
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'result_summaries'
   and column_name in ('subject_position','subject_cohort',
                       'overall_position','class_size')
 order by column_name;

-- 2) Published results now carry positions + remarks.
select session_name, term_name, class_name,
       count(*) as published_subjects,
       count(subject_position) as with_subject_position,
       count(overall_position) as with_overall_position,
       count(*) filter (where coalesce(nullif(btrim(remark),''),'') = '')
         as blank_remarks
  from public.result_summaries
 where published
 group by session_name, term_name, class_name
 order by session_name, term_name, class_name;

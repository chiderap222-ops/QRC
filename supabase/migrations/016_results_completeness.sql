-- QRC Admin Results completeness tracker.
-- Run after migrations 001-015 in Supabase SQL Editor. Safe to re-run.
--
-- Purpose: before publishing, Admin / Super Admin can see whether every
-- assigned teacher has submitted scores for every expected student.
--
-- Expected students for a teacher_subjects assignment are the union of:
--   1. students registered for that subject in the selected session/term;
--   2. every student currently in the class, when the assignment is for a
--      specific class (or when Admin filters to one class). This mirrors
--      Enter Scores, which lists registered students plus the class roster.
-- An "all classes" assignment with no class filter is split into one row
-- per class represented by its registrations, so each row stays
-- subject + class + teacher. Subjects with no teacher assignment cannot
-- be tracked here; assign a teacher under Teachers first.
--
-- A student is complete only with a submitted or published score. Draft
-- scores are shown separately and still count as incomplete. "Missing"
-- means no score row exists yet.

set check_function_bodies = off;

create or replace function public.results_completeness(
  p_session_name text,
  p_term_name text,
  p_class_name text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_session text := trim(coalesce(p_session_name, ''));
  v_term text := trim(coalesce(p_term_name, ''));
  v_class text := nullif(trim(coalesce(p_class_name, '')), '');
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only Admin or Super Admin can view score submission status';
  end if;
  if v_session = '' or v_term = '' then
    raise exception 'Session and term are required';
  end if;

  with assignments as (
    select
      ts.id as assignment_id,
      ts.teacher_user_id,
      ts.subject_name,
      ts.class_name as assigned_class,
      coalesce(nullif(trim(tp.full_name), ''),
               nullif(trim(tu.raw_user_meta_data->>'full_name'), ''),
               tu.email::text, 'Teacher') as teacher_name,
      tu.email::text as teacher_email
    from public.teacher_subjects ts
    left join public.profiles tp on tp.id = ts.teacher_user_id
    left join auth.users tu on tu.id = ts.teacher_user_id
    where v_class is null
       or ts.class_name is null
       or ts.class_name = v_class
  ),
  registered_expected as (
    select
      a.assignment_id,
      ss.student_user_id,
      coalesce(
        v_class,
        a.assigned_class,
        nullif(trim(sd.current_class), ''),
        nullif(trim(ss.class_name), ''),
        'All classes'
      ) as row_class,
      coalesce(nullif(trim(sd.full_name), ''),
               nullif(trim(sp.full_name), ''),
               nullif(trim(su.raw_user_meta_data->>'full_name'), ''),
               su.email::text, 'Student') as student_name,
      nullif(trim(sd.admission_number), '') as admission_number,
      coalesce(nullif(trim(sd.current_class), ''),
               nullif(trim(ss.class_name), '')) as student_class
    from assignments a
    join public.student_subjects ss
      on lower(trim(ss.subject_name)) = lower(trim(a.subject_name))
     and ss.session_name = v_session
     and ss.term_name = v_term
    left join public.student_details sd on sd.user_id = ss.student_user_id
    left join public.profiles sp on sp.id = ss.student_user_id
    left join auth.users su on su.id = ss.student_user_id
    where (
      v_class is null
      or coalesce(nullif(trim(sd.current_class), ''),
                  nullif(trim(ss.class_name), '')) = v_class
      or nullif(trim(ss.class_name), '') = v_class
    )
    and (
      a.assigned_class is null
      or coalesce(nullif(trim(sd.current_class), ''),
                  nullif(trim(ss.class_name), '')) = a.assigned_class
      or nullif(trim(ss.class_name), '') = a.assigned_class
    )
  ),
  roster_expected as (
    -- Class-scoped assignments (or a class filter) expect the whole
    -- class roster, exactly as Enter Scores presents it to the teacher.
    select
      a.assignment_id,
      sd.user_id as student_user_id,
      coalesce(v_class, a.assigned_class) as row_class,
      coalesce(nullif(trim(sd.full_name), ''),
               nullif(trim(sp.full_name), ''),
               nullif(trim(su.raw_user_meta_data->>'full_name'), ''),
               su.email::text, 'Student') as student_name,
      nullif(trim(sd.admission_number), '') as admission_number,
      sd.current_class as student_class
    from assignments a
    join public.student_details sd
      on sd.current_class = coalesce(v_class, a.assigned_class)
    left join public.profiles sp on sp.id = sd.user_id
    left join auth.users su on su.id = sd.user_id
    where coalesce(v_class, a.assigned_class) is not null
  ),
  expected as (
    select distinct on (assignment_id, row_class, student_user_id)
      assignment_id, row_class, student_user_id,
      student_name, admission_number, student_class
    from (
      select * from registered_expected
      union all
      select * from roster_expected
    ) combined
    order by assignment_id, row_class, student_user_id,
             (admission_number is null), student_name
  ),
  row_keys as (
    -- Keep assignments with zero expected students visible as
    -- "Not started" instead of silently dropping them.
    select a.assignment_id,
           coalesce(v_class, a.assigned_class, 'All classes') as row_class
    from assignments a
    where coalesce(v_class, a.assigned_class) is not null
       or not exists (
         select 1 from expected e where e.assignment_id = a.assignment_id
       )
    union
    select assignment_id, row_class from expected
  ),
  scored as (
    select
      e.*,
      sc.status as score_status
    from expected e
    join assignments a on a.assignment_id = e.assignment_id
    left join public.student_scores sc
      on sc.student_user_id = e.student_user_id
     and lower(trim(sc.subject_name)) = lower(trim(a.subject_name))
     and sc.session_name = v_session
     and sc.term_name = v_term
  ),
  rows_agg as (
    select
      a.assignment_id,
      a.subject_name,
      k.row_class as class_name,
      a.teacher_user_id,
      a.teacher_name,
      a.teacher_email,
      count(s.student_user_id)::int as expected_count,
      count(*) filter (where s.score_status = 'draft')::int as draft_count,
      count(*) filter (where s.score_status = 'submitted')::int as submitted_count,
      count(*) filter (where s.score_status = 'published')::int as published_count,
      count(*) filter (
        where s.student_user_id is not null and s.score_status is null
      )::int as missing_count,
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'student_user_id', s.student_user_id,
            'student_name', s.student_name,
            'admission_number', s.admission_number,
            'class_name', s.student_class,
            'status', case when s.score_status = 'draft'
                           then 'draft' else 'missing' end
          )
          order by s.student_class nulls last, s.student_name
        ) filter (
          where s.student_user_id is not null
            and (s.score_status is null or s.score_status = 'draft')
        ),
        '[]'::jsonb
      ) as incomplete_students
    from row_keys k
    join assignments a on a.assignment_id = k.assignment_id
    left join scored s
      on s.assignment_id = k.assignment_id
     and s.row_class = k.row_class
    group by a.assignment_id, a.subject_name, k.row_class,
             a.teacher_user_id, a.teacher_name, a.teacher_email
  ),
  rows_final as (
    select
      r.*,
      (r.draft_count + r.missing_count)::int as incomplete_count,
      case
        when r.expected_count = 0 then 0
        else round(
          100.0 * (r.submitted_count + r.published_count)
          / r.expected_count
        )::int
      end as complete_percent,
      case
        when r.expected_count > 0
         and r.submitted_count + r.published_count = r.expected_count
          then 'Complete'
        when r.draft_count + r.submitted_count + r.published_count = 0
          then 'Not started'
        else 'Incomplete'
      end as status
    from rows_agg r
  )
  select jsonb_build_object(
    'session_name', v_session,
    'term_name', v_term,
    'class_name', v_class,
    'summary', jsonb_build_object(
      'assignments', count(*)::int,
      'subjects', count(distinct lower(subject_name))::int,
      'expected', coalesce(sum(expected_count), 0)::int,
      'draft', coalesce(sum(draft_count), 0)::int,
      'submitted', coalesce(sum(submitted_count), 0)::int,
      'published', coalesce(sum(published_count), 0)::int,
      'missing', coalesce(sum(missing_count), 0)::int,
      'incomplete', coalesce(sum(incomplete_count), 0)::int,
      'complete_rows', count(*) filter (where status = 'Complete')::int,
      'incomplete_rows', count(*) filter (where status <> 'Complete')::int,
      'complete_percent', case
        when coalesce(sum(expected_count), 0) = 0 then 0
        else round(
          100.0 * coalesce(sum(submitted_count + published_count), 0)
          / sum(expected_count)
        )::int
      end
    ),
    'rows', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'assignment_id', assignment_id,
          'subject_name', subject_name,
          'class_name', class_name,
          'teacher_user_id', teacher_user_id,
          'teacher_name', teacher_name,
          'teacher_email', teacher_email,
          'expected', expected_count,
          'draft', draft_count,
          'submitted', submitted_count,
          'published', published_count,
          'missing', missing_count,
          'incomplete', incomplete_count,
          'complete_percent', complete_percent,
          'status', status,
          'incomplete_students', incomplete_students
        )
        order by
          case status when 'Not started' then 0
                      when 'Incomplete' then 1 else 2 end,
          class_name, subject_name, teacher_name
      )
      from rows_final
    ), '[]'::jsonb)
  )
  into v_result
  from rows_final;

  return coalesce(v_result, jsonb_build_object(
    'session_name', v_session,
    'term_name', v_term,
    'class_name', v_class,
    'summary', jsonb_build_object(
      'assignments', 0, 'subjects', 0, 'expected', 0, 'draft', 0,
      'submitted', 0, 'published', 0, 'missing', 0, 'incomplete', 0,
      'complete_rows', 0, 'incomplete_rows', 0, 'complete_percent', 0
    ),
    'rows', '[]'::jsonb
  ));
end $$;

revoke all on function public.results_completeness(text, text, text)
  from public, anon;
grant execute on function public.results_completeness(text, text, text)
  to authenticated;

notify pgrst, 'reload schema';

-- Verification: the RPC exists (Admin/Super Admin only at call time),
-- and how many teacher assignments the tracker has to check.
select proname as function_name
from pg_proc
where pronamespace = 'public'::regnamespace
  and proname = 'results_completeness';

select count(*) as teacher_subject_assignments
from public.teacher_subjects;

-- QRC editable submitted scores.
-- Run after 001-013 in Supabase SQL Editor. Safe to re-run.
--
-- Teachers may correct their own subject's scores while they are draft
-- or submitted (mistakes happen). Once Admin/Super Admin publishes,
-- teachers can no longer edit. If Admin/Super Admin edits a published
-- score's marks, it goes back to "submitted" so it must be published
-- again before students see the correction. Every correction after
-- submission is stamped with edited_at / edited_by.

set check_function_bodies = off;

alter table public.student_scores
  add column if not exists submitted_at timestamptz,
  add column if not exists edited_at timestamptz,
  add column if not exists edited_by uuid
    references auth.users(id) on delete set null;

-- Backfill: scores already submitted/published were submitted by
-- their last update time, as far as we know.
update public.student_scores
   set submitted_at = updated_at
 where submitted_at is null
   and status in ('submitted', 'published');

create or replace function public.guard_student_scores()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ca numeric; v_as numeric; v_ex numeric;
  v_marks_changed boolean;
begin
  v_marks_changed := tg_op = 'UPDATE' and (
    old.ca_score is distinct from new.ca_score
    or old.assignment_score is distinct from new.assignment_score
    or old.exam_score is distinct from new.exam_score);

  if auth.uid() is not null and not public.is_admin() then
    if not public.teacher_can_enter_scores(new.subject_name, new.class_name) then
      raise exception 'You are not assigned to enter scores for % (%)',
        new.subject_name, coalesce(new.class_name, 'all classes');
    end if;
    if new.status = 'published' then
      raise exception 'Only Admin or Super Admin can publish results';
    end if;
    if tg_op = 'UPDATE' then
      if old.status = 'published' then
        raise exception 'Published scores can only be changed by Admin or Super Admin';
      end if;
      -- A correction may change marks/status, never whose score it is.
      if new.student_user_id is distinct from old.student_user_id
         or lower(new.subject_name) is distinct from lower(old.subject_name)
         or new.session_name is distinct from old.session_name
         or new.term_name is distinct from old.term_name then
        raise exception 'Student, subject, session and term cannot be changed on an existing score';
      end if;
      new.entered_by := old.entered_by;
      new.submitted_at := old.submitted_at;
      new.edited_at := old.edited_at;
      new.edited_by := old.edited_by;
      if old.status = 'submitted' and (v_marks_changed or new.status = 'draft') then
        new.edited_at := now();
        new.edited_by := auth.uid();
      end if;
    else
      new.entered_by := auth.uid();
      new.edited_at := null;
      new.edited_by := null;
    end if;
    new.published_by := null;
    new.published_at := null;
  end if;

  if tg_op = 'INSERT' and new.status = 'submitted' then
    new.submitted_at := coalesce(new.submitted_at, now());
  end if;
  if tg_op = 'UPDATE' and old.status = 'draft' and new.status = 'submitted' then
    new.submitted_at := now();
  end if;

  -- Admin/Super Admin correcting a published score: unpublish it back
  -- to submitted so the correction is republished deliberately.
  -- publish_results() only changes status/published_* (not marks), so
  -- publishing itself is unaffected.
  if auth.uid() is not null and public.is_admin()
     and tg_op = 'UPDATE' and old.status = 'published'
     and v_marks_changed and new.status = 'published' then
    new.status := 'submitted';
    new.published_by := null;
    new.published_at := null;
    new.edited_at := now();
    new.edited_by := auth.uid();
  end if;
  if auth.uid() is not null and public.is_admin()
     and tg_op = 'UPDATE' and old.status = 'submitted' and v_marks_changed then
    new.edited_at := now();
    new.edited_by := auth.uid();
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

-- RLS re-asserted: teacher reads/inserts/updates only assigned
-- subject/class and only while draft/submitted; admin/super all.
alter table public.student_scores enable row level security;
drop policy if exists student_scores_teacher_update on public.student_scores;
create policy student_scores_teacher_update on public.student_scores for update
  to authenticated
  using (status in ('draft', 'submitted')
         and public.teacher_can_enter_scores(subject_name, class_name))
  with check (status in ('draft', 'submitted')
              and public.teacher_can_enter_scores(subject_name, class_name));

notify pgrst, 'reload schema';

-- Verification: new columns, guard trigger, editable score counts.
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'student_scores'
  and column_name in ('submitted_at', 'edited_at', 'edited_by')
order by column_name;
select tgname as trigger_name from pg_trigger
where tgrelid = 'public.student_scores'::regclass and not tgisinternal;
select status, count(*) as scores,
       count(edited_at) as edited_scores
from public.student_scores group by status order by status;

-- QRC Teacher's comment on the result sheet (migration 019).
-- Run after 001-018 in Supabase SQL Editor. Safe to re-run.
--
-- What this adds:
--   1. teacher_comments: one class/form-teacher comment per student,
--      session and term. Admin/Super Admin, the class teacher, or a
--      teacher assigned to that student/class can write it.
--   2. If no manual comment exists, the result sheet automatically
--      uses a comment from the student's average:
--        70+ Excellent performance. Keep it up.
--        60+ Very good performance. Keep it up.
--        50+ Good performance. Keep improving.
--        45+ Fair performance. Needs improvement.
--        40+ Poor performance. Needs improvement.
--        <40 Poor performance. Needs serious improvement.
--   3. redeem_result_code() and save_result_access() return the
--      resolved comment as both teacher_comment and overall_remark.
--   4. publish_results() snapshots the resolved comment into
--      result_summaries.overall_remark. Editing a comment after
--      publishing also updates the published rows and any saved
--      dashboard result snapshot.

set check_function_bodies = off;

-- ---------- automatic comment from average ----------
create or replace function public.teacher_comment_for_average(p_average numeric)
returns text language sql immutable as $$
  select case
    when p_average is null then null
    when p_average >= 70 then 'Excellent performance. Keep it up.'
    when p_average >= 60 then 'Very good performance. Keep it up.'
    when p_average >= 50 then 'Good performance. Keep improving.'
    when p_average >= 45 then 'Fair performance. Needs improvement.'
    when p_average >= 40 then 'Poor performance. Needs improvement.'
    else 'Poor performance. Needs serious improvement.'
  end
$$;

-- ---------- manual comments ----------
create table if not exists public.teacher_comments (
  id uuid primary key default gen_random_uuid(),
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid references public.students(id) on delete set null,
  admission_number text,
  student_name text,
  class_name text,
  session_name text not null,
  term_name text not null
    check (term_name in ('First Term', 'Second Term', 'Third Term')),
  comment text not null
    check (length(btrim(comment)) between 1 and 1000),
  author_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists teacher_comments_unique
  on public.teacher_comments (student_user_id, session_name, term_name);
create index if not exists teacher_comments_class_idx
  on public.teacher_comments (class_name, session_name, term_name);
create index if not exists teacher_comments_admission_idx
  on public.teacher_comments (admission_number, session_name, term_name);

-- Normalise session/term and refresh the student snapshot on every
-- direct write as well as through save_teacher_comment().
create or replace function public.prepare_teacher_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_details public.student_details%rowtype;
begin
  new.session_name := public.normalize_session(new.session_name);
  new.term_name := public.normalize_term(new.term_name);
  new.comment := btrim(new.comment);

  select * into v_details
    from public.student_details
   where user_id = new.student_user_id;

  if v_details.user_id is not null then
    new.student_name := coalesce(nullif(btrim(new.student_name), ''),
                                 nullif(btrim(v_details.full_name), ''));
    new.admission_number := coalesce(
      nullif(btrim(new.admission_number), ''),
      nullif(btrim(v_details.admission_number), ''));
    new.class_name := coalesce(nullif(btrim(new.class_name), ''),
                               v_details.current_class);
  end if;

  if new.student_id is null then
    select id into new.student_id
      from public.students
     where user_id = new.student_user_id
        or (new.admission_number is not null
            and public.normalize_admission(admission_number) =
                public.normalize_admission(new.admission_number))
     limit 1;
  end if;

  if auth.uid() is not null then
    -- The signed-in writer is always the recorded author.
    new.author_id := auth.uid();
  end if;
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, now());
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists teacher_comments_prepare on public.teacher_comments;
create trigger teacher_comments_prepare
  before insert or update on public.teacher_comments
  for each row execute function public.prepare_teacher_comment();

-- ---------- who may write a comment? ----------
-- Admin/Super Admin: any student.
-- Teacher: class/form teacher for the student's class, a teacher
-- assigned to that class, or a subject teacher assigned to a subject
-- the student registered for that session/term.
create or replace function public.can_write_teacher_comment(
  p_student_user_id uuid,
  p_class_name text,
  p_session_name text,
  p_term_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1
      from public.student_details sd
     where sd.user_id = p_student_user_id
       and (
         public.is_admin()
         or (
           public.has_role('teacher')
           -- A supplied class must be the student's class/level,
           -- so a teacher cannot comment on another class by
           -- simply typing that class name.
           and (
             nullif(btrim(coalesce(p_class_name, '')), '') is null
             or lower(btrim(p_class_name)) = lower(coalesce(sd.current_class, ''))
             or exists (
               select 1 from public.classes c
                where lower(btrim(c.name)) = lower(btrim(p_class_name))
                  and lower(btrim(c.level)) = lower(coalesce(sd.current_class, ''))
             )
           )
           and (
             -- Class / form teacher.
             exists (
               select 1 from public.classes c
                where c.class_teacher_id = auth.uid()
                  and c.is_active
                  and (
                    lower(btrim(c.name)) =
                      lower(coalesce(nullif(btrim(p_class_name), ''),
                                     sd.current_class, ''))
                    or lower(btrim(c.level)) =
                      lower(coalesce(sd.current_class, ''))
                  )
             )
             -- Teacher assigned to this class (any subject).
             or exists (
               select 1 from public.teacher_subjects ts
                where ts.teacher_user_id = auth.uid()
                  and ts.class_name is not null
                  and (
                    lower(btrim(ts.class_name)) =
                      lower(coalesce(sd.current_class, ''))
                    or lower(btrim(ts.class_name)) =
                      lower(coalesce(nullif(btrim(p_class_name), ''), ''))
                    or exists (
                      select 1 from public.classes c
                       where lower(btrim(c.name)) =
                             lower(btrim(ts.class_name))
                         and lower(btrim(c.level)) =
                             lower(coalesce(sd.current_class, ''))
                    )
                  )
             )
             -- Subject teacher for a subject this student registered.
             or exists (
               select 1
                 from public.teacher_subjects ts
                 join public.student_subjects ss
                   on lower(btrim(ss.subject_name)) =
                      lower(btrim(ts.subject_name))
                  and ss.student_user_id = sd.user_id
                  and public.normalize_session(ss.session_name) =
                      public.normalize_session(p_session_name)
                  and public.normalize_term(ss.term_name) =
                      public.normalize_term(p_term_name)
                where ts.teacher_user_id = auth.uid()
                  and (
                    ts.class_name is null
                    or lower(btrim(ts.class_name)) =
                       lower(coalesce(sd.current_class, ''))
                    or lower(btrim(ts.class_name)) =
                       lower(coalesce(nullif(btrim(p_class_name), ''), ''))
                    or exists (
                      select 1 from public.classes c
                       where lower(btrim(c.name)) =
                             lower(btrim(ts.class_name))
                         and lower(btrim(c.level)) =
                             lower(coalesce(sd.current_class, ''))
                    )
                  )
             )
           )
         )
       )
  )
$$;
revoke all on function public.can_write_teacher_comment(uuid, text, text, text)
  from public, anon;
grant execute on function public.can_write_teacher_comment(uuid, text, text, text)
  to authenticated;

-- ---------- RLS ----------
alter table public.teacher_comments enable row level security;

drop policy if exists teacher_comments_read on public.teacher_comments;
create policy teacher_comments_read on public.teacher_comments for select
  to authenticated
  using (
    public.is_admin()
    or author_id = auth.uid()
    or public.can_write_teacher_comment(
         student_user_id, class_name, session_name, term_name)
    or (
      -- The student can read their own comment only once a result
      -- for that session/term has actually been published.
      student_user_id = auth.uid()
      and exists (
        select 1 from public.result_summaries rs
         where rs.published
           and (rs.student_user_id = teacher_comments.student_user_id
                or rs.student_id = teacher_comments.student_id)
           and public.normalize_session(rs.session_name) =
               public.normalize_session(teacher_comments.session_name)
           and public.normalize_term(rs.term_name) =
               public.normalize_term(teacher_comments.term_name)
      )
    )
    or (
      -- A verified guardian can read it after publishing too.
      exists (
        select 1
          from public.student_guardians sg
          join public.students st on st.id = sg.student_id
         where sg.guardian_id = auth.uid()
           and sg.verified
           and (st.user_id = teacher_comments.student_user_id
                or st.id = teacher_comments.student_id)
      )
      and exists (
        select 1 from public.result_summaries rs
         where rs.published
           and (rs.student_user_id = teacher_comments.student_user_id
                or rs.student_id = teacher_comments.student_id)
           and public.normalize_session(rs.session_name) =
               public.normalize_session(teacher_comments.session_name)
           and public.normalize_term(rs.term_name) =
               public.normalize_term(teacher_comments.term_name)
      )
    )
  );

drop policy if exists teacher_comments_insert on public.teacher_comments;
create policy teacher_comments_insert on public.teacher_comments for insert
  to authenticated
  with check (
    public.can_write_teacher_comment(
      student_user_id, class_name, session_name, term_name)
  );

drop policy if exists teacher_comments_update on public.teacher_comments;
create policy teacher_comments_update on public.teacher_comments for update
  to authenticated
  using (
    public.can_write_teacher_comment(
      student_user_id, class_name, session_name, term_name)
  )
  with check (
    public.can_write_teacher_comment(
      student_user_id, class_name, session_name, term_name)
  );

drop policy if exists teacher_comments_delete on public.teacher_comments;
create policy teacher_comments_delete on public.teacher_comments for delete
  to authenticated
  using (
    public.can_write_teacher_comment(
      student_user_id, class_name, session_name, term_name)
  );

-- ---------- resolve manual-or-auto comment ----------
create or replace function public.resolve_teacher_comment(
  p_student_user_id uuid,
  p_admission_number text,
  p_session_name text,
  p_term_name text,
  p_average numeric)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (
      select nullif(btrim(tc.comment), '')
        from public.teacher_comments tc
       where public.normalize_session(tc.session_name) =
             public.normalize_session(p_session_name)
         and public.normalize_term(tc.term_name) =
             public.normalize_term(p_term_name)
         and (
           (p_student_user_id is not null
            and tc.student_user_id = p_student_user_id)
           or (nullif(btrim(coalesce(p_admission_number, '')), '') is not null
               and public.normalize_admission(tc.admission_number) =
                   public.normalize_admission(p_admission_number))
         )
       order by tc.updated_at desc
       limit 1
    ),
    public.teacher_comment_for_average(p_average)
  )
$$;
revoke all on function public.resolve_teacher_comment(uuid, text, text, text, numeric)
  from public, anon, authenticated;

-- ---------- students a teacher/admin may comment on ----------
create or replace function public.list_students_for_teacher_comments(
  p_class_name text,
  p_session_name text,
  p_term_name text)
returns table (
  student_user_id uuid,
  student_name text,
  admission_number text,
  class_name text,
  current_class text,
  average numeric,
  subjects_count int,
  published boolean,
  comment text,
  auto_comment text,
  comment_updated_at timestamptz,
  comment_author_name text
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_session text := public.normalize_session(p_session_name);
  v_term text := public.normalize_term(p_term_name);
  v_class text := nullif(btrim(coalesce(p_class_name, '')), '');
begin
  if auth.uid() is null
     or not (public.is_admin() or public.has_role('teacher')) then
    raise exception 'Only Admin, Super Admin or a teacher can enter Teacher''s comments';
  end if;

  return query
  select
    sd.user_id,
    coalesce(nullif(btrim(sd.full_name), ''),
             nullif(btrim(p.full_name), ''), 'Student'),
    sd.admission_number,
    coalesce(tc.class_name, v_class, sd.current_class),
    sd.current_class,
    stats.average,
    stats.subjects_count,
    stats.published,
    tc.comment,
    public.teacher_comment_for_average(stats.average),
    tc.updated_at,
    coalesce(nullif(btrim(author.full_name), ''), author.email)
  from public.student_details sd
  left join public.profiles p on p.id = sd.user_id
  left join public.teacher_comments tc
    on tc.student_user_id = sd.user_id
   and public.normalize_session(tc.session_name) = v_session
   and public.normalize_term(tc.term_name) = v_term
  left join public.profiles author on author.id = tc.author_id
  cross join lateral (
    select
      coalesce(pub.average, submitted.average) as average,
      coalesce(pub.subjects_count, submitted.subjects_count, 0)::int
        as subjects_count,
      coalesce(pub.subjects_count, 0) > 0 as published
    from
      (
        select avg(rs.total) as average,
               count(*)::int as subjects_count
          from public.result_summaries rs
         where rs.published
           and rs.total is not null
           and public.normalize_session(rs.session_name) = v_session
           and public.normalize_term(rs.term_name) = v_term
           and (
             rs.student_user_id = sd.user_id
             or (sd.admission_number is not null and exists (
               select 1 from public.students st
                where st.id = rs.student_id
                  and public.normalize_admission(st.admission_number) =
                      public.normalize_admission(sd.admission_number)
             ))
           )
      ) pub
      cross join
      (
        select avg(sc.total) as average,
               count(*)::int as subjects_count
          from public.student_scores sc
         where sc.student_user_id = sd.user_id
           and sc.status in ('submitted', 'published')
           and public.normalize_session(sc.session_name) = v_session
           and public.normalize_term(sc.term_name) = v_term
      ) submitted
  ) stats
  where (
      v_class is null
      or lower(btrim(coalesce(sd.current_class, ''))) = lower(v_class)
      or lower(btrim(coalesce(tc.class_name, ''))) = lower(v_class)
      or exists (
        select 1 from public.classes c
         where lower(btrim(c.name)) = lower(v_class)
           and lower(btrim(c.level)) =
               lower(btrim(coalesce(sd.current_class, '')))
      )
    )
    and public.can_write_teacher_comment(
          sd.user_id, coalesce(v_class, sd.current_class),
          v_session, v_term)
  order by sd.current_class, sd.full_name;
end $$;
revoke all on function public.list_students_for_teacher_comments(text, text, text)
  from public, anon;
grant execute on function public.list_students_for_teacher_comments(text, text, text)
  to authenticated;

-- ---------- save / clear a manual comment ----------
-- Blank comment clears the manual comment; the automatic comment
-- from the student's average then applies again.
create or replace function public.save_teacher_comment(
  p_student_user_id uuid,
  p_class_name text,
  p_session_name text,
  p_term_name text,
  p_comment text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_details public.student_details%rowtype;
  v_session text := public.normalize_session(p_session_name);
  v_term text := public.normalize_term(p_term_name);
  v_class text := nullif(btrim(coalesce(p_class_name, '')), '');
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_average numeric;
  v_resolved text;
  v_student_id uuid;
begin
  if auth.uid() is null
     or not (public.is_admin() or public.has_role('teacher')) then
    raise exception 'Only Admin, Super Admin or a teacher can enter Teacher''s comments';
  end if;
  if v_term not in ('First Term', 'Second Term', 'Third Term') then
    raise exception 'Choose First Term, Second Term or Third Term';
  end if;
  if v_comment is not null and length(v_comment) > 1000 then
    raise exception 'Teacher''s comment must be 1000 characters or less';
  end if;

  select * into v_details
    from public.student_details
   where user_id = p_student_user_id;
  if v_details.user_id is null then
    raise exception 'Student registration was not found';
  end if;

  v_class := coalesce(v_class, v_details.current_class);
  if not public.can_write_teacher_comment(
       p_student_user_id, v_class, v_session, v_term) then
    raise exception 'You are not assigned to write a Teacher''s comment for this student';
  end if;

  select id into v_student_id
    from public.students
   where user_id = p_student_user_id
      or (v_details.admission_number is not null
          and public.normalize_admission(admission_number) =
              public.normalize_admission(v_details.admission_number))
   limit 1;

  if v_comment is null then
    delete from public.teacher_comments
     where student_user_id = p_student_user_id
       and public.normalize_session(session_name) = v_session
       and public.normalize_term(term_name) = v_term;
  else
    insert into public.teacher_comments (
      student_user_id, student_id, admission_number, student_name,
      class_name, session_name, term_name, comment, author_id)
    values (
      p_student_user_id, v_student_id, v_details.admission_number,
      v_details.full_name, v_class, v_session, v_term, v_comment,
      auth.uid())
    on conflict (student_user_id, session_name, term_name) do update
      set student_id = excluded.student_id,
          admission_number = excluded.admission_number,
          student_name = excluded.student_name,
          class_name = excluded.class_name,
          comment = excluded.comment,
          author_id = auth.uid(),
          updated_at = now();
  end if;

  select coalesce(
           (select avg(rs.total)
              from public.result_summaries rs
             where rs.published and rs.total is not null
               and public.normalize_session(rs.session_name) = v_session
               and public.normalize_term(rs.term_name) = v_term
               and (rs.student_user_id = p_student_user_id
                    or (v_student_id is not null
                        and rs.student_id = v_student_id))),
           (select avg(sc.total)
              from public.student_scores sc
             where sc.student_user_id = p_student_user_id
               and sc.status in ('submitted', 'published')
               and public.normalize_session(sc.session_name) = v_session
               and public.normalize_term(sc.term_name) = v_term)
         )
    into v_average;

  v_resolved := public.resolve_teacher_comment(
    p_student_user_id, v_details.admission_number,
    v_session, v_term, v_average);

  -- Keep already-published sheets and saved dashboard snapshots in
  -- step when a comment is added, edited or cleared after publishing.
  update public.result_summaries
     set overall_remark = v_resolved
   where published
     and public.normalize_session(session_name) = v_session
     and public.normalize_term(term_name) = v_term
     and (student_user_id = p_student_user_id
          or (v_student_id is not null and student_id = v_student_id));

  update public.student_result_access
     set result_snapshot = jsonb_set(
           jsonb_set(result_snapshot, '{teacher_comment}',
                     to_jsonb(v_resolved), true),
           '{overall_remark}', to_jsonb(v_resolved), true)
   where user_id = p_student_user_id
     and public.normalize_session(session_name) = v_session
     and public.normalize_term(term_name) = v_term;

  insert into public.audit_logs (actor_id, action, entity, entity_id, metadata)
  values (
    auth.uid(),
    case when v_comment is null
      then 'teacher_comment_cleared' else 'teacher_comment_saved' end,
    'teacher_comments',
    p_student_user_id::text,
    jsonb_build_object('session', v_session, 'term', v_term,
                       'class', v_class,
                       'admission_number', v_details.admission_number));

  return jsonb_build_object(
    'ok', true,
    'manual_comment', v_comment,
    'teacher_comment', v_resolved,
    'auto_comment', public.teacher_comment_for_average(v_average),
    'average', v_average,
    'session_name', v_session,
    'term_name', v_term,
    'class_name', v_class);
end $$;
revoke all on function public.save_teacher_comment(uuid, text, text, text, text)
  from public, anon;
grant execute on function public.save_teacher_comment(uuid, text, text, text, text)
  to authenticated;

-- ---------- publish: snapshot resolved comment ----------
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

  -- Teacher's comment snapshot: manual comment if one was entered,
  -- otherwise the automatic comment from the published average.
  with averages as (
    select student_id,
           max(student_user_id::text)::uuid as student_user_id,
           avg(total) as average
      from public.result_summaries
     where published and total is not null
       and public.normalize_session(session_name) = v_session
       and public.normalize_term(term_name) = v_term
     group by student_id
  )
  update public.result_summaries rs
     set overall_remark = public.resolve_teacher_comment(
           a.student_user_id,
           (select st.admission_number from public.students st
             where st.id = rs.student_id),
           v_session, v_term, a.average)
    from averages a
   where rs.student_id = a.student_id
     and rs.published
     and public.normalize_session(rs.session_name) = v_session
     and public.normalize_term(rs.term_name) = v_term;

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

-- ---------- PIN redemption: return resolved comment ----------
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
  v_average numeric;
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
         max(class_name),
         max(overall_position), max(class_size), avg(total),
         (select jsonb_build_object('ca_max', ca_max,
                  'assignment_max', assignment_max, 'exam_max', exam_max)
          from public.result_summaries rs2
          where rs2.student_id = v_student.id
            and public.normalize_session(rs2.session_name) = v_session
            and public.normalize_term(rs2.term_name) = v_term
            and rs2.published
          order by rs2.subject_name limit 1)
    into v_subjects, v_class, v_overall_pos, v_class_size,
         v_average, v_scheme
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

  v_overall := public.resolve_teacher_comment(
    v_student.user_id, v_student.admission_number,
    v_session, v_term, v_average);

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
    'average', v_average,
    'overall_position', v_overall_pos, 'class_size', v_class_size,
    'mark_scheme', v_scheme,
    'teacher_comment', v_overall,
    'overall_remark', v_overall);
end $$;
grant execute on function public.redeem_result_code(text, text, text, text)
  to anon, authenticated;

-- ---------- dashboard snapshot: return resolved comment ----------
create or replace function public.save_result_access(
  p_admission_number text, p_session_name text, p_term_name text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_student public.students%rowtype;
  v_subjects jsonb;
  v_overall text;
  v_class text;
  v_scheme jsonb;
  v_average numeric;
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
    max(class_name),
    max(overall_position), max(class_size), avg(total),
    (select jsonb_build_object('ca_max', ca_max,
              'assignment_max', assignment_max, 'exam_max', exam_max)
     from public.result_summaries rs2
     where rs2.student_id = v_student.id
       and public.normalize_session(rs2.session_name) = v_session
       and public.normalize_term(rs2.term_name) = v_term and rs2.published
     order by rs2.subject_name limit 1)
  into v_subjects, v_class, v_overall_pos, v_class_size,
       v_average, v_scheme
  from public.result_summaries
  where student_id = v_student.id
    and public.normalize_session(session_name) = v_session
    and public.normalize_term(term_name) = v_term
    and published;
  if v_subjects = '[]'::jsonb then return false; end if;
  if v_class is null then
    select name into v_class from public.classes where id = v_student.class_id;
  end if;

  v_overall := public.resolve_teacher_comment(
    coalesce(v_student.user_id, auth.uid()),
    v_student.admission_number, v_session, v_term, v_average);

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
      'average', v_average,
      'overall_position', v_overall_pos,
      'class_size', v_class_size,
      'mark_scheme', v_scheme,
      'teacher_comment', v_overall,
      'overall_remark', v_overall),
    now())
  on conflict (user_id, admission_number, session_name, term_name)
  do update set result_snapshot = excluded.result_snapshot,
                accessed_at = now();
  return true;
end $$;
revoke all on function public.save_result_access(text,text,text) from public, anon;
grant execute on function public.save_result_access(text,text,text) to authenticated;

-- ---------- backfill published sheets + saved snapshots ----------
with averages as (
  select student_id,
         max(student_user_id::text)::uuid as student_user_id,
         public.normalize_session(session_name) as session_name,
         public.normalize_term(term_name) as term_name,
         avg(total) as average
    from public.result_summaries
   where published and total is not null
   group by student_id,
            public.normalize_session(session_name),
            public.normalize_term(term_name)
)
update public.result_summaries rs
   set overall_remark = public.resolve_teacher_comment(
         a.student_user_id,
         (select st.admission_number from public.students st
           where st.id = rs.student_id),
         a.session_name, a.term_name, a.average)
  from averages a
 where rs.student_id = a.student_id
   and rs.published
   and public.normalize_session(rs.session_name) = a.session_name
   and public.normalize_term(rs.term_name) = a.term_name;

with snapshot_averages as (
  select sra.id,
         public.resolve_teacher_comment(
           sra.user_id, sra.admission_number,
           sra.session_name, sra.term_name,
           (
             select avg((item->>'total')::numeric)
               from jsonb_array_elements(
                 coalesce(sra.result_snapshot->'subjects', '[]'::jsonb)) item
              where item->>'total' ~ '^-?[0-9]+(\.[0-9]+)?$'
           )) as resolved_comment
    from public.student_result_access sra
   where jsonb_typeof(sra.result_snapshot->'subjects') = 'array'
)
update public.student_result_access sra
   set result_snapshot = jsonb_set(
         jsonb_set(sra.result_snapshot, '{teacher_comment}',
                   to_jsonb(sa.resolved_comment), true),
         '{overall_remark}', to_jsonb(sa.resolved_comment), true)
  from snapshot_averages sa
 where sra.id = sa.id
   and sa.resolved_comment is not null;

notify pgrst, 'reload schema';

-- ---------- verification: read these after running ----------
-- 1) Automatic comment bands.
select average,
       public.teacher_comment_for_average(average) as teacher_comment
  from (values (75::numeric), (65), (55), (47), (42), (35)) v(average)
 order by average desc;

-- 2) Comment table + functions exist.
select table_name
  from information_schema.tables
 where table_schema = 'public' and table_name = 'teacher_comments';

select proname
  from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('teacher_comment_for_average',
                   'can_write_teacher_comment',
                   'list_students_for_teacher_comments',
                   'save_teacher_comment',
                   'resolve_teacher_comment')
 order by proname;

-- 3) Manual comments saved so far, by session/term/class.
select session_name, term_name, class_name,
       count(*) as manual_teacher_comments
  from public.teacher_comments
 group by session_name, term_name, class_name
 order by session_name, term_name, class_name;

-- 4) Published result sheets carrying a Teacher's comment.
select session_name, term_name, class_name,
       count(distinct student_id) as students,
       count(distinct student_id) filter (
         where coalesce(nullif(btrim(overall_remark), ''), '') <> ''
       ) as students_with_teacher_comment
  from public.result_summaries
 where published
 group by session_name, term_name, class_name
 order by session_name, term_name, class_name;

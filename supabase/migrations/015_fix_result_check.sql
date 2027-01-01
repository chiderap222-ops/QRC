-- QRC fix Check Result (migration 015).
-- Run after 001-014 in Supabase SQL Editor. Safe to re-run.
--
-- Why this exists: redeem_result_code returned the same generic
-- {ok:false} for EVERY failure -- wrong code, wrong session/term,
-- code already used, AND the common case where the code is valid
-- but the result has not been PUBLISHED yet (teacher submitted
-- scores, but Admin has not clicked Publish under Results). The
-- user only saw "We could not verify that code..." and could not
-- tell what to fix.
--
-- This migration:
--   1. Normalises session / term / admission number / code on both
--      sides of every comparison (2026-2027 = 2026/2027,
--      "first term" = "First Term", spaces/case in admission
--      numbers and codes are ignored).
--   2. Returns a safe reason: invalid_or_mismatch (generic),
--      code_used / code_revoked / code_expired (only revealed to
--      someone holding the exact code), or result_not_published
--      (code is valid and is NOT consumed, try again after the
--      school publishes). It never reveals whether a student
--      exists: unknown admission number and unpublished result
--      return the same result_not_published reason.
--   3. Normalises already-stored session/term values.
--   4. Prints diagnostic counts at the end so the school can see
--      codes / published results / unpublished submitted scores.

set check_function_bodies = off;

-- ---------- normalisation helpers ----------
create or replace function public.normalize_session(p text)
returns text language plpgsql immutable as $$
declare
  v text := replace(regexp_replace(btrim(coalesce(p,'')), '\s', '', 'g'), '-', '/');
begin
  if v ~ '^[0-9]{4}/[0-9]{2}$' then
    return split_part(v,'/',1) || '/' ||
           left(split_part(v,'/',1),2) || split_part(v,'/',2);
  end if;
  return v;
end $$;

create or replace function public.normalize_term(p text)
returns text language sql immutable as $$
  select case
    when lower(btrim(coalesce(p,''))) ~ '(^|\s)(first|1st|1)(\s|$)'
      then 'First Term'
    when lower(btrim(coalesce(p,''))) ~ '(^|\s)(second|2nd|2)(\s|$)'
      then 'Second Term'
    when lower(btrim(coalesce(p,''))) ~ '(^|\s)(third|3rd|3)(\s|$)'
      then 'Third Term'
    else btrim(coalesce(p,''))
  end
$$;

create or replace function public.normalize_admission(p text)
returns text language sql immutable as $$
  select upper(regexp_replace(btrim(coalesce(p,'')), '\s+', '', 'g'))
$$;

create or replace function public.normalize_code(p text)
returns text language sql immutable as $$
  select upper(regexp_replace(btrim(coalesce(p,'')), '\s+', '', 'g'))
$$;

-- ---------- normalise stored values ----------
update public.result_access_codes
   set session_name = public.normalize_session(session_name),
       term_name    = public.normalize_term(term_name)
 where session_name is distinct from public.normalize_session(session_name)
    or term_name    is distinct from public.normalize_term(term_name);

update public.result_summaries
   set session_name = public.normalize_session(session_name),
       term_name    = public.normalize_term(term_name)
 where session_name is distinct from public.normalize_session(session_name)
    or term_name    is distinct from public.normalize_term(term_name);

update public.student_scores
   set session_name = public.normalize_session(session_name),
       term_name    = public.normalize_term(term_name)
 where session_name is distinct from public.normalize_session(session_name)
    or term_name    is distinct from public.normalize_term(term_name);

update public.school_settings
   set current_session = public.normalize_session(current_session),
       current_term    = public.normalize_term(current_term)
 where id = 1;

-- ---------- redemption with safe reasons ----------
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

  -- Code is valid and unused. A published result must exist for
  -- this admission number in the code's session/term. If not, the
  -- code is NOT consumed. Unknown admission numbers get exactly
  -- the same answer as unpublished results.
  select * into v_student from public.students
   where public.normalize_admission(admission_number) = v_admission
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
            and public.normalize_session(rs2.session_name) = v_session
            and public.normalize_term(rs2.term_name) = v_term
            and rs2.published
          order by rs2.subject_name limit 1)
    into v_subjects, v_overall, v_class, v_scheme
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
    'mark_scheme', v_scheme, 'overall_remark', v_overall);
end $$;
grant execute on function public.redeem_result_code(text, text, text, text)
  to anon, authenticated;

notify pgrst, 'reload schema';

-- ---------- diagnostics: read these after running ----------
-- 1) Codes available per session/term/status.
select session_name, term_name, status, count(*) as codes
  from public.result_access_codes
 group by session_name, term_name, status
 order by session_name, term_name, status;

-- 2) Published results PIN checking can actually find.
select session_name, term_name, count(*) as published_subjects,
       count(distinct student_id) as students
  from public.result_summaries
 where published
 group by session_name, term_name
 order by session_name, term_name;

-- 3) Submitted scores still waiting for Admin to publish.
--    If this shows rows but query 2 is empty, that is the cause:
--    Admin/Super Admin -> Results -> Publish.
select session_name, term_name, status, count(*) as scores,
       count(*) filter (where coalesce(nullif(btrim(admission_number),''), '') = '')
         as missing_admission_number
  from public.student_scores
 group by session_name, term_name, status
 order by session_name, term_name, status;

-- 4) Official student records and current settings.
select (select count(*) from public.students) as students,
       (select count(*) from public.student_details
         where admission_number is not null) as registrations_with_admission_number,
       (select current_session from public.school_settings where id = 1) as current_session,
       (select current_term from public.school_settings where id = 1) as current_term;

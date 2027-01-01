-- QRC bulk result-checking codes (migration 009).
-- Run after 001-008 in Supabase SQL Editor. Safe to re-run.
--
-- New flow: the Super Admin generates a batch of codes for one
-- session + term (e.g. 500 codes for 2026/2027 First Term) and
-- downloads them as a TXT file. No code is tied to an admission
-- number in advance. A student enters their own admission number,
-- the session, the term and one code on Check Result. Each code
-- works once only (max_uses = 1, no expiry date); after a
-- successful check it can never be used again, by anyone.
--
-- SECURITY: generation, batch listing and revocation are Super
-- Admin only, enforced inside SECURITY DEFINER RPCs that re-check
-- is_super_admin(). Normal admin / teacher / student / parent /
-- anon callers are rejected by the database, not just the UI.
-- Only the SHA-256 hash of each code is stored; the plain codes
-- are returned once, at generation, for the TXT download.
-- Old single admission-bound codes keep working.

set check_function_bodies = off;
create extension if not exists pgcrypto;

-- ---------- schema: bulk codes are not admission-bound ----------
alter table public.result_access_codes
  alter column admission_number drop not null;
alter table public.result_access_codes
  add column if not exists batch_id uuid;
alter table public.result_access_codes
  add column if not exists created_by uuid references auth.users(id) on delete set null;

create index if not exists idx_codes_batch
  on public.result_access_codes(batch_id);
create index if not exists idx_codes_session_term_status
  on public.result_access_codes(session_name, term_name, status);

-- RLS stays as in 001: Super Admin may read metadata; there is no
-- client insert/update/delete policy. Re-assert it in case it drifted.
alter table public.result_access_codes enable row level security;
drop policy if exists codes_read on public.result_access_codes;
create policy codes_read on public.result_access_codes for select
  to authenticated
  using (public.is_super_admin());

-- ---------- bulk generation (Super Admin only) ----------
create or replace function public.generate_result_codes(
  p_session text, p_term text, p_count int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_batch uuid := gen_random_uuid();
  v_session text := trim(coalesce(p_session, ''));
  v_term text := trim(coalesce(p_term, ''));
  v_codes text[] := '{}';
  v_plain text;
  v_inserted int := 0;
  v_attempts int := 0;
  v_rows int;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can generate result codes';
  end if;
  if v_session !~ '^[0-9]{4}/[0-9]{4}$'
     or split_part(v_session, '/', 2)::int <> split_part(v_session, '/', 1)::int + 1 then
    raise exception 'Session must look like 2026/2027';
  end if;
  if v_term not in ('First Term', 'Second Term', 'Third Term') then
    raise exception 'Term must be First Term, Second Term or Third Term';
  end if;
  if p_count is null or p_count < 1 or p_count > 2000 then
    raise exception 'Number of codes must be between 1 and 2000';
  end if;

  while v_inserted < p_count loop
    v_attempts := v_attempts + 1;
    if v_attempts > p_count + 100 then
      raise exception 'Could not generate enough unique codes, please try again';
    end if;
    -- Unpredictable code: QRC-XXXXXX-XXXXXX from cryptographic randomness.
    v_plain := 'QRC-' || upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6))
                    || '-' || upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 6));
    insert into public.result_access_codes
      (code_hash, admission_number, student_id, session_name, term_name,
       max_uses, expires_at, generated_by, created_by, batch_id)
    values
      (encode(sha256(convert_to(v_plain, 'UTF8')), 'hex'),
       null, null, v_session, v_term,
       1, null, auth.uid(), auth.uid(), v_batch)
    on conflict (code_hash) do nothing;
    get diagnostics v_rows = row_count;
    if v_rows = 1 then
      v_codes := array_append(v_codes, v_plain);
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  insert into public.audit_logs(actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'result_codes_bulk_generated', 'result_access_codes',
          v_batch::text,
          jsonb_build_object('session_name', v_session, 'term_name', v_term,
                             'count', p_count));

  -- Plain codes are returned once only; only hashes are stored.
  return jsonb_build_object(
    'batch_id', v_batch,
    'session_name', v_session,
    'term_name', v_term,
    'count', v_inserted,
    'codes', to_jsonb(v_codes));
end $$;

-- ---------- batch summary (Super Admin only, metadata only) ----------
create or replace function public.list_result_code_batches()
returns table (
  batch_id uuid, session_name text, term_name text,
  total bigint, unused bigint, redeemed bigint, revoked bigint,
  created_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can view result codes';
  end if;
  return query
    select c.batch_id, c.session_name, c.term_name,
           count(*)::bigint,
           count(*) filter (where c.status = 'unused')::bigint,
           count(*) filter (where c.status = 'redeemed')::bigint,
           count(*) filter (where c.status = 'revoked')::bigint,
           min(c.created_at)
      from public.result_access_codes c
     where c.batch_id is not null
     group by c.batch_id, c.session_name, c.term_name
     order by min(c.created_at) desc
     limit 50;
end $$;

-- ---------- revoke a whole batch (Super Admin only) ----------
create or replace function public.revoke_result_code_batch(p_batch_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_rows int;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can revoke result codes';
  end if;
  update public.result_access_codes
     set status = 'revoked', revoked_by = auth.uid()
   where batch_id = p_batch_id and status = 'unused';
  get diagnostics v_rows = row_count;
  insert into public.audit_logs(actor_id, action, entity, entity_id, metadata)
  values (auth.uid(), 'result_code_batch_revoked', 'result_access_codes',
          p_batch_id::text, jsonb_build_object('revoked_count', v_rows));
  return v_rows;
end $$;

-- ---------- redemption ----------
-- Student enters admission number + session + term + code.
-- A bulk code (admission_number is null) works for any student in
-- that session/term; an old single code still only works for its
-- own admission number. The code is consumed atomically, and only
-- when a published result actually exists, so a code is not burnt
-- because results are not out yet. Every failure returns the same
-- generic {ok:false} and reveals nothing about the student.
create or replace function public.redeem_result_code(
  p_admission_number text, p_code text,
  p_session_name text, p_term_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_code public.result_access_codes%rowtype;
  v_student public.students%rowtype;
  v_admission text := trim(coalesce(p_admission_number, ''));
  v_subjects jsonb; v_class text; v_overall text;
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
           'subject', subject_name, 'ca', ca_score, 'exam', exam_score,
           'total', total, 'grade', grade, 'remark', remark) order by subject_name), '[]'::jsonb),
         max(overall_remark)
    into v_subjects, v_overall
    from public.result_summaries
   where student_id = v_student.id and session_name = v_code.session_name
     and term_name = v_code.term_name and published = true;
  if v_student.id is null or v_subjects = '[]'::jsonb then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, v_admission, auth.uid(), false);
    return jsonb_build_object('ok', false);  -- not published yet; code not consumed
  end if;

  select name into v_class from public.classes where id = v_student.class_id;

  -- Atomic single use: row is locked above and the update re-checks
  -- status/uses, so the same code can never succeed twice.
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
    'class_name', v_class, 'session_name', v_code.session_name, 'term_name', v_code.term_name,
    'subjects', v_subjects, 'overall_remark', v_overall);
end $$;

-- The old two-argument redemption (no session/term check) is removed
-- so the selected session/term is always enforced.
drop function if exists public.redeem_result_code(text, text);

revoke all on function public.generate_result_codes(text, text, int) from public, anon;
revoke all on function public.list_result_code_batches() from public, anon;
revoke all on function public.revoke_result_code_batch(uuid) from public, anon;
grant execute on function public.generate_result_codes(text, text, int) to authenticated;
grant execute on function public.list_result_code_batches() to authenticated;
grant execute on function public.revoke_result_code_batch(uuid) to authenticated;
grant execute on function public.redeem_result_code(text, text, text, text) to anon, authenticated;

-- Verification: columns exist and the new functions are registered.
select column_name, is_nullable
  from information_schema.columns
 where table_schema = 'public' and table_name = 'result_access_codes'
   and column_name in ('admission_number', 'batch_id', 'created_by')
 order by column_name;
select proname from pg_proc
 where pronamespace = 'public'::regnamespace
   and proname in ('generate_result_codes', 'list_result_code_batches',
                   'revoke_result_code_batch', 'redeem_result_code')
 order by proname;

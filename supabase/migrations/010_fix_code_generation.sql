-- QRC fix: bulk result code generation failing (migration 010).
-- Run in Supabase SQL Editor after 009. Safe to re-run.
--
-- ROOT CAUSE: generate_result_codes() (009) and the old
-- generate_result_code() (001) were created with
-- "set search_path = public" and call gen_random_bytes(), which
-- comes from the pgcrypto extension. On Supabase pgcrypto is
-- installed in the "extensions" schema, NOT public, so with
-- search_path = public the function cannot find gen_random_bytes()
-- and every generation fails inside the database. The website
-- then showed its generic "Only the Super Admin can generate
-- codes..." message for ANY error, which hid the real cause and
-- made it look like a role problem. The Super Admin role itself
-- was fine.
--
-- FIX: recreate both generation functions with
-- search_path = public, extensions so gen_random_bytes() resolves
-- wherever pgcrypto lives. Security is unchanged: both still
-- re-check is_super_admin() inside the SECURITY DEFINER function,
-- execute is revoked from public/anon and granted only to
-- authenticated, codes are stored as SHA-256 hashes only, bulk
-- codes are single-use (max_uses = 1, no expiry, no admission
-- number bound in advance).
--
-- This file also re-asserts the Super Admin role row for the
-- school Super Admin account (aricdiah@gmail.com) in case it was
-- ever lost, re-grants execute, and asks PostgREST to reload its
-- schema cache so the fixed functions are picked up immediately.

set check_function_bodies = off;
create extension if not exists pgcrypto;

-- ---------- make sure the Super Admin role row exists ----------
-- Idempotent: does nothing if the account or role already exists.
-- The role guard trigger allows SQL Editor / service context
-- (auth.uid() is null) for exactly this bootstrap/repair.
insert into public.user_roles (user_id, role)
select u.id, 'super_admin'
  from auth.users u
 where lower(u.email) = 'aricdiah@gmail.com'
on conflict (user_id, role) do nothing;

-- ---------- helpers re-asserted (unchanged logic) ----------
create or replace function public.has_role(p_role text)
returns boolean language sql stable security definer
set search_path = public, extensions as $$
  select exists (select 1 from public.user_roles
                  where user_id = auth.uid() and role = p_role);
$$;
create or replace function public.is_super_admin()
returns boolean language sql stable security definer
set search_path = public, extensions as $$
  select public.has_role('super_admin');
$$;

-- ---------- bulk generation (Super Admin only) ----------
-- Same signature and behaviour as 009; only the search_path is
-- fixed so gen_random_bytes() is found.
create or replace function public.generate_result_codes(
  p_session text, p_term text, p_count int)
returns jsonb language plpgsql security definer
set search_path = public, extensions as $$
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

-- ---------- old single-code generation: same search_path fix ----------
create or replace function public.generate_result_code(
  p_admission_number text, p_session_name text, p_term_name text,
  p_max_uses int default 1, p_expires_at timestamptz default null)
returns text language plpgsql security definer
set search_path = public, extensions as $$
declare
  v_plain text; v_student uuid;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can generate result codes';
  end if;
  v_plain := 'QRC-' || upper(substr(encode(gen_random_bytes(6),'hex'),1,6))
                  || '-' || upper(substr(encode(gen_random_bytes(6),'hex'),1,6));
  select id into v_student from public.students
   where admission_number = p_admission_number limit 1;
  insert into public.result_access_codes
    (code_hash, admission_number, student_id, session_name, term_name,
     max_uses, expires_at, generated_by)
  values
    (encode(sha256(convert_to(v_plain,'UTF8')),'hex'),
     p_admission_number, v_student, p_session_name, p_term_name,
     greatest(1, least(coalesce(p_max_uses,1),20)), p_expires_at, auth.uid());
  insert into public.audit_logs(actor_id, action, entity, entity_id)
  values (auth.uid(), 'result_code_generated', 'result_access_codes', p_admission_number);
  return v_plain;  -- shown once; only the hash is stored
end $$;

-- ---------- batch list / revoke: same search_path, same checks ----------
create or replace function public.list_result_code_batches()
returns table (
  batch_id uuid, session_name text, term_name text,
  total bigint, unused bigint, redeemed bigint, revoked bigint,
  created_at timestamptz)
language plpgsql security definer
set search_path = public, extensions as $$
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

create or replace function public.revoke_result_code_batch(p_batch_id uuid)
returns int language plpgsql security definer
set search_path = public, extensions as $$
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

-- ---------- grants (unchanged) ----------
revoke all on function public.generate_result_codes(text, text, int) from public, anon;
revoke all on function public.generate_result_code(text,text,text,int,timestamptz) from public, anon;
revoke all on function public.list_result_code_batches() from public, anon;
revoke all on function public.revoke_result_code_batch(uuid) from public, anon;
grant execute on function public.generate_result_codes(text, text, int) to authenticated;
grant execute on function public.generate_result_code(text,text,text,int,timestamptz) to authenticated;
grant execute on function public.list_result_code_batches() to authenticated;
grant execute on function public.revoke_result_code_batch(uuid) to authenticated;

-- Pick the fixed functions up immediately in the API layer.
notify pgrst, 'reload schema';

-- ---------- verification ----------
-- 1) Super Admin role count (expect at least 1) and who holds it.
select role, count(*) as accounts
  from public.user_roles
 where role = 'super_admin'
 group by role;
select u.email, ur.role
  from public.user_roles ur
  join auth.users u on u.id = ur.user_id
 where ur.role = 'super_admin';
-- 2) The fixed functions exist with the corrected search_path.
select p.proname,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.proconfig as settings
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('generate_result_codes', 'generate_result_code',
                     'list_result_code_batches', 'revoke_result_code_batch',
                     'is_super_admin')
 order by p.proname;
-- 3) pgcrypto location + proof gen_random_bytes resolves now
--    (expect one row, a 12-character hex sample).
select n.nspname as pgcrypto_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
 where e.extname = 'pgcrypto';
set search_path = public, extensions;
select encode(gen_random_bytes(6), 'hex') as random_sample;

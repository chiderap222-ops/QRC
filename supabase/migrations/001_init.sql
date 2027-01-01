-- Queen of the Rosary Comprehensive Secondary School, Eziowelle (QRC)
-- Migration 001: foundation schema, RLS, role guard, result codes.
-- Run once in Supabase SQL Editor. Safe to re-run (idempotent guards).
--
-- SECURITY CORE: only super_admin can generate/revoke result codes.
-- Enforced in generate_result_code()/revoke_result_code() (SECURITY DEFINER
-- functions that re-check the caller's role) plus RLS with NO insert/update/
-- delete policy on result_access_codes for any client role. A normal admin
-- calling the RPC directly is rejected. Codes stored only as SHA-256 hash.

create extension if not exists pgcrypto;
set check_function_bodies = off;

-- ---------- helpers ----------
create or replace function public.has_role(p_role text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = p_role);
$$;
create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('super_admin');
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_role('admin') or public.has_role('super_admin');
$$;

-- ---------- core tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text,
  phone text,
  avatar_url text,
  account_status text not null default 'active' check (account_status in ('active','suspended','deactivated')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.user_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('super_admin','admin','teacher','student','parent')),
  assigned_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table if not exists public.school_settings (
  id int primary key default 1 check (id = 1),
  school_name text not null default 'Queen of the Rosary Comprehensive Secondary School',
  motto text not null default 'Knowledge and Service',
  address text default 'St Edward''s Catholic Church, Eziowelle, Idemili North, Anambra State',
  phone text, email text, logo_url text,
  primary_color text default '#6d1a2d', accent_color text default '#c94f7c',
  fees_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into public.school_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.academic_sessions (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,            -- e.g. 2026/2027
  starts_on date, ends_on date,
  is_current boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.terms (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.academic_sessions(id) on delete cascade,
  name text not null check (name in ('First Term','Second Term','Third Term')),
  starts_on date, ends_on date,
  results_published boolean not null default false,
  results_locked boolean not null default false,
  unique (session_id, name)
);
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null,                   -- e.g. JSS1A, SS2 Science
  level text not null,                  -- JSS1..SS3
  arm text,
  class_teacher_id uuid references auth.users(id),
  is_active boolean not null default true,
  unique (name)
);
create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(),
  name text not null unique, code text,
  is_active boolean not null default true
);
create table if not exists public.teacher_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references auth.users(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  session_id uuid references public.academic_sessions(id) on delete set null,
  unique (teacher_id, class_id, subject_id, session_id)
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  admission_number text not null unique,
  full_name text not null,
  class_id uuid references public.classes(id) on delete set null,
  gender text check (gender in ('male','female')),
  date_of_birth date,
  status text not null default 'active'
    check (status in ('active','graduated','transferred','withdrawn','archived')),
  admitted_on date,
  photo_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.student_guardians (
  student_id uuid not null references public.students(id) on delete cascade,
  guardian_id uuid not null references auth.users(id) on delete cascade,
  relationship text,
  verified boolean not null default false,   -- admin must verify before access
  verified_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (student_id, guardian_id)
);

create table if not exists public.assessments (
  id uuid primary key default gen_random_uuid(),
  term_id uuid not null references public.terms(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete cascade,
  name text not null,                   -- e.g. CA1, CA2, Exam
  max_score numeric not null check (max_score > 0),
  created_at timestamptz not null default now()
);
create table if not exists public.scores (
  id uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  score numeric not null check (score >= 0),
  entered_by uuid references auth.users(id),
  status text not null default 'draft' check (status in ('draft','submitted','approved','returned')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (assessment_id, student_id)
);
-- Published per-subject result summary used by result checking.
create table if not exists public.result_summaries (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  session_name text not null,
  term_name text not null,
  subject_name text not null,
  ca_score numeric, exam_score numeric, total numeric, grade text, remark text,
  overall_remark text,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  unique (student_id, session_name, term_name, subject_name)
);

create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  class_id uuid references public.classes(id) on delete set null,
  on_date date not null,
  status text not null check (status in ('present','absent','late','excused')),
  note text,
  recorded_by uuid references auth.users(id),
  unique (student_id, on_date)
);
create table if not exists public.timetables (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  teacher_id uuid references auth.users(id) on delete set null,
  day_of_week int not null check (day_of_week between 1 and 7),
  starts_at time not null, ends_at time not null, venue text
);

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null, body text not null,
  audience text not null default 'all' check (audience in ('all','students','parents','teachers','admins')),
  class_id uuid references public.classes(id) on delete set null,
  author_id uuid references auth.users(id),
  status text not null default 'published' check (status in ('draft','published','archived')),
  created_at timestamptz not null default now()
);
create table if not exists public.news_posts (
  id uuid primary key default gen_random_uuid(),
  title text not null, slug text unique, body text,
  category text default 'Announcement', image_url text,
  author_id uuid references auth.users(id),
  status text not null default 'draft' check (status in ('draft','published','archived')),
  published_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null, description text,
  starts_at timestamptz not null, ends_at timestamptz, venue text,
  is_public boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.gallery_items (
  id uuid primary key default gen_random_uuid(),
  image_url text not null, caption text, category text,
  is_public boolean not null default false,  -- school must approve (minors)
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.admission_applications (
  id uuid primary key default gen_random_uuid(),
  guardian_name text not null, phone text not null, child_name text not null,
  class_applying text not null, message text,
  status text not null default 'new' check (status in ('new','reviewing','accepted','rejected')),
  reviewed_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- ---------- result access codes (Super Admin only) ----------
create table if not exists public.result_access_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique,       -- SHA-256 hex of the plain code
  admission_number text not null,
  student_id uuid references public.students(id) on delete set null,
  session_name text not null,
  term_name text not null,
  max_uses int not null default 1 check (max_uses between 1 and 20),
  used_count int not null default 0,
  status text not null default 'unused' check (status in ('unused','redeemed','expired','revoked','exhausted')),
  expires_at timestamptz,
  generated_by uuid not null references auth.users(id),
  revoked_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.result_code_redemptions (
  id uuid primary key default gen_random_uuid(),
  code_id uuid references public.result_access_codes(id) on delete set null,
  admission_number text,
  redeemed_by uuid references auth.users(id),
  success boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id),
  action text not null, entity text, entity_id text, metadata jsonb,
  created_at timestamptz not null default now()
);
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  title text not null, body text,
  channel text not null default 'in_app',
  delivery_status text not null default 'queued'
    check (delivery_status in ('queued','sent','failed','unavailable','read')),
  created_at timestamptz not null default now()
);

create index if not exists idx_students_class on public.students(class_id);
create index if not exists idx_scores_student on public.scores(student_id);
create index if not exists idx_attendance_student_date on public.attendance_records(student_id, on_date);
create index if not exists idx_codes_admission on public.result_access_codes(admission_number);
create index if not exists idx_announcements_created on public.announcements(created_at desc);

-- ---------- profile auto-create + role guard ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), new.email)
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Guard: role rows can only be changed by super_admin, EXCEPT from the
-- Supabase SQL Editor / service context where auth.uid() is null (needed to
-- bootstrap the first super_admin; learned from the Webpreneur tracker bug
-- where the guard silently reverted SQL-editor updates).
-- Normal admins may grant teacher/student/parent but NEVER admin/super_admin.
create or replace function public.guard_user_roles()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_role text := coalesce(new.role, old.role);
begin
  if auth.uid() is null then
    return coalesce(new, old);  -- SQL editor / service role bootstrap
  end if;
  if public.is_super_admin() then
    return coalesce(new, old);
  end if;
  if public.is_admin() and v_role in ('teacher','student','parent') then
    return coalesce(new, old);
  end if;
  raise exception 'Not permitted to change role %', v_role;
end $$;
drop trigger if exists guard_user_roles_trg on public.user_roles;
create trigger guard_user_roles_trg before insert or update or delete on public.user_roles
  for each row execute function public.guard_user_roles();

-- Profiles: users cannot change their own account_status.
create or replace function public.guard_profiles()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and new.account_status is distinct from old.account_status then
    new.account_status := old.account_status;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists guard_profiles_trg on public.profiles;
create trigger guard_profiles_trg before update on public.profiles
  for each row execute function public.guard_profiles();

-- ---------- result code RPCs ----------
create or replace function public.generate_result_code(
  p_admission_number text, p_session_name text, p_term_name text,
  p_max_uses int default 1, p_expires_at timestamptz default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_plain text; v_student uuid;
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can generate result codes';
  end if;
  -- Unpredictable code: QRC-XXXXXX-XXXXXX from cryptographic randomness.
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

create or replace function public.revoke_result_code(p_code_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only the Super Admin can revoke result codes';
  end if;
  update public.result_access_codes
     set status='revoked', revoked_by=auth.uid()
   where id=p_code_id and status='unused';
  insert into public.audit_logs(actor_id, action, entity, entity_id)
  values (auth.uid(), 'result_code_revoked', 'result_access_codes', p_code_id::text);
end $$;

-- Redemption: callable by anon (public result page) and authenticated users.
-- Generic failure (returns ok=false) reveals nothing about the student.
create or replace function public.redeem_result_code(p_admission_number text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_code public.result_access_codes%rowtype;
  v_student public.students%rowtype;
  v_subjects jsonb; v_class text; v_overall text;
begin
  select * into v_code from public.result_access_codes
   where code_hash = encode(sha256(convert_to(upper(trim(p_code)),'UTF8')),'hex')
     and admission_number = trim(p_admission_number)
   for update;
  if not found or v_code.status <> 'unused'
     or v_code.used_count >= v_code.max_uses
     or (v_code.expires_at is not null and v_code.expires_at < now()) then
    insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
    values (v_code.id, p_admission_number, auth.uid(), false);
    return jsonb_build_object('ok', false);
  end if;
  select * into v_student from public.students where admission_number = v_code.admission_number;
  select coalesce(jsonb_agg(jsonb_build_object(
           'subject', subject_name, 'ca', ca_score, 'exam', exam_score,
           'total', total, 'grade', grade, 'remark', remark) order by subject_name), '[]'::jsonb),
         max(overall_remark)
    into v_subjects, v_overall
    from public.result_summaries
   where student_id = v_student.id and session_name = v_code.session_name
     and term_name = v_code.term_name and published = true;
  if v_student.id is null or v_subjects = '[]'::jsonb then
    return jsonb_build_object('ok', false);  -- result not published yet; code not consumed
  end if;
  select name into v_class from public.classes where id = v_student.class_id;
  update public.result_access_codes
     set used_count = used_count + 1,
         status = case when used_count + 1 >= max_uses then 'redeemed' else 'unused' end
   where id = v_code.id;
  insert into public.result_code_redemptions(code_id, admission_number, redeemed_by, success)
  values (v_code.id, p_admission_number, auth.uid(), true);
  return jsonb_build_object('ok', true,
    'student_name', v_student.full_name, 'admission_number', v_student.admission_number,
    'class_name', v_class, 'session_name', v_code.session_name, 'term_name', v_code.term_name,
    'subjects', v_subjects, 'overall_remark', v_overall);
end $$;

revoke all on function public.generate_result_code(text,text,text,int,timestamptz) from public, anon;
revoke all on function public.revoke_result_code(uuid) from public, anon;
grant execute on function public.generate_result_code(text,text,text,int,timestamptz) to authenticated;
grant execute on function public.revoke_result_code(uuid) to authenticated;
grant execute on function public.redeem_result_code(text,text) to anon, authenticated;

-- ---------- RLS ----------
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.school_settings enable row level security;
alter table public.academic_sessions enable row level security;
alter table public.terms enable row level security;
alter table public.classes enable row level security;
alter table public.subjects enable row level security;
alter table public.teacher_assignments enable row level security;
alter table public.students enable row level security;
alter table public.student_guardians enable row level security;
alter table public.assessments enable row level security;
alter table public.scores enable row level security;
alter table public.result_summaries enable row level security;
alter table public.attendance_records enable row level security;
alter table public.timetables enable row level security;
alter table public.announcements enable row level security;
alter table public.news_posts enable row level security;
alter table public.events enable row level security;
alter table public.gallery_items enable row level security;
alter table public.admission_applications enable row level security;
alter table public.result_access_codes enable row level security;
alter table public.result_code_redemptions enable row level security;
alter table public.audit_logs enable row level security;
alter table public.notifications enable row level security;

-- helper to (re)create a policy
-- profiles
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select
  using (id = auth.uid() or public.is_admin() or public.has_role('teacher'));
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update
  using (id = auth.uid() or public.is_admin());

-- user_roles: read own (admins read all); writes via guard trigger + super admin
drop policy if exists roles_read on public.user_roles;
create policy roles_read on public.user_roles for select
  using (user_id = auth.uid() or public.is_admin());
drop policy if exists roles_write on public.user_roles;
create policy roles_write on public.user_roles for all
  using (public.is_admin()) with check (public.is_admin());

-- public read tables
drop policy if exists settings_read on public.school_settings;
create policy settings_read on public.school_settings for select using (true);
drop policy if exists settings_write on public.school_settings;
create policy settings_write on public.school_settings for all
  using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists sessions_read on public.academic_sessions;
create policy sessions_read on public.academic_sessions for select using (true);
drop policy if exists sessions_write on public.academic_sessions;
create policy sessions_write on public.academic_sessions for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists terms_read on public.terms;
create policy terms_read on public.terms for select using (true);
drop policy if exists terms_write on public.terms;
create policy terms_write on public.terms for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists classes_read on public.classes;
create policy classes_read on public.classes for select using (auth.uid() is not null);
drop policy if exists classes_write on public.classes;
create policy classes_write on public.classes for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists subjects_read on public.subjects;
create policy subjects_read on public.subjects for select using (auth.uid() is not null);
drop policy if exists subjects_write on public.subjects;
create policy subjects_write on public.subjects for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists assign_read on public.teacher_assignments;
create policy assign_read on public.teacher_assignments for select
  using (teacher_id = auth.uid() or public.is_admin());
drop policy if exists assign_write on public.teacher_assignments;
create policy assign_write on public.teacher_assignments for all
  using (public.is_admin()) with check (public.is_admin());

-- students: admin all; teacher assigned classes; student self; verified guardian
drop policy if exists students_read on public.students;
create policy students_read on public.students for select using (
  public.is_admin()
  or user_id = auth.uid()
  or exists (select 1 from public.student_guardians g
             where g.student_id = students.id and g.guardian_id = auth.uid() and g.verified)
  or exists (select 1 from public.teacher_assignments t
             where t.teacher_id = auth.uid() and t.class_id = students.class_id));
drop policy if exists students_write on public.students;
create policy students_write on public.students for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists guardians_read on public.student_guardians;
create policy guardians_read on public.student_guardians for select
  using (guardian_id = auth.uid() or public.is_admin());
drop policy if exists guardians_write on public.student_guardians;
create policy guardians_write on public.student_guardians for all
  using (public.is_admin()) with check (public.is_admin());

-- assessments/scores/results: staff manage; results only via code RPC for public
drop policy if exists assess_read on public.assessments;
create policy assess_read on public.assessments for select using (auth.uid() is not null);
drop policy if exists assess_write on public.assessments;
create policy assess_write on public.assessments for all
  using (public.is_admin() or public.has_role('teacher'))
  with check (public.is_admin() or public.has_role('teacher'));
drop policy if exists scores_staff on public.scores;
create policy scores_staff on public.scores for all
  using (public.is_admin() or entered_by = auth.uid())
  with check (public.is_admin() or public.has_role('teacher'));
drop policy if exists summaries_admin on public.result_summaries;
create policy summaries_admin on public.result_summaries for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists attendance_read on public.attendance_records;
create policy attendance_read on public.attendance_records for select using (
  public.is_admin() or recorded_by = auth.uid()
  or exists (select 1 from public.students s where s.id = attendance_records.student_id and s.user_id = auth.uid())
  or exists (select 1 from public.student_guardians g
             where g.student_id = attendance_records.student_id and g.guardian_id = auth.uid() and g.verified));
drop policy if exists attendance_write on public.attendance_records;
create policy attendance_write on public.attendance_records for all
  using (public.is_admin() or public.has_role('teacher'))
  with check (public.is_admin() or public.has_role('teacher'));
drop policy if exists timetable_read on public.timetables;
create policy timetable_read on public.timetables for select using (auth.uid() is not null);
drop policy if exists timetable_write on public.timetables;
create policy timetable_write on public.timetables for all
  using (public.is_admin()) with check (public.is_admin());

-- content
drop policy if exists ann_read on public.announcements;
create policy ann_read on public.announcements for select
  using (status = 'published' and auth.uid() is not null or public.is_admin());
drop policy if exists ann_write on public.announcements;
create policy ann_write on public.announcements for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists news_read on public.news_posts;
create policy news_read on public.news_posts for select
  using (status = 'published' or public.is_admin());
drop policy if exists news_write on public.news_posts;
create policy news_write on public.news_posts for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists events_read on public.events;
create policy events_read on public.events for select using (is_public or auth.uid() is not null);
drop policy if exists events_write on public.events;
create policy events_write on public.events for all
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists gallery_read on public.gallery_items;
create policy gallery_read on public.gallery_items for select using (is_public or public.is_admin());
drop policy if exists gallery_write on public.gallery_items;
create policy gallery_write on public.gallery_items for all
  using (public.is_admin()) with check (public.is_admin());

-- admissions: public can submit, only admins can read
drop policy if exists adm_insert on public.admission_applications;
create policy adm_insert on public.admission_applications for insert with check (true);
drop policy if exists adm_read on public.admission_applications;
create policy adm_read on public.admission_applications for select using (public.is_admin());
drop policy if exists adm_update on public.admission_applications;
create policy adm_update on public.admission_applications for update using (public.is_admin());

-- result codes: SUPER ADMIN read metadata only; NO client insert/update/delete
-- (generation/revocation happen inside SECURITY DEFINER RPCs above).
drop policy if exists codes_read on public.result_access_codes;
create policy codes_read on public.result_access_codes for select
  using (public.is_super_admin());
drop policy if exists redemptions_read on public.result_code_redemptions;
create policy redemptions_read on public.result_code_redemptions for select
  using (public.is_super_admin());
drop policy if exists audit_read on public.audit_logs;
create policy audit_read on public.audit_logs for select using (public.is_super_admin());
drop policy if exists notif_read on public.notifications;
create policy notif_read on public.notifications for select using (recipient_id = auth.uid());
drop policy if exists notif_write on public.notifications;
create policy notif_write on public.notifications for all
  using (public.is_admin()) with check (public.is_admin());

-- Storage buckets (run once; ignore error if they exist)
insert into storage.buckets (id, name, public) values
  ('school-media','school-media',true),
  ('student-documents','student-documents',false)
on conflict (id) do nothing;

-- QRC dashboard features: subject registration, learning resources,
-- online classes, assignments, fees/payments, result access records.
-- Run after 001-007 in Supabase SQL Editor. Safe to re-run.
-- Only a Paystack PUBLIC key may be stored in school_settings.
-- Never put a Paystack secret key in the database settings or frontend.

set check_function_bodies = off;
create extension if not exists pgcrypto;

-- ---------- school settings (admin-editable, shown on dashboards) ----------
alter table public.school_settings add column if not exists bank_name text;
alter table public.school_settings add column if not exists bank_account_number text;
alter table public.school_settings add column if not exists bank_account_name text;
alter table public.school_settings add column if not exists paystack_public_key text;
alter table public.school_settings add column if not exists subject_registration_open boolean not null default true;
alter table public.school_settings add column if not exists current_session text;
alter table public.school_settings add column if not exists current_term text;

update public.school_settings set
  bank_name = coalesce(bank_name, 'Demo Bank (change in Admin Settings)'),
  bank_account_number = coalesce(bank_account_number, '0000000000'),
  bank_account_name = coalesce(bank_account_name, 'Queen of the Rosary Comprehensive Secondary School'),
  current_session = coalesce(current_session, '2026/2027'),
  current_term = coalesce(current_term, 'First Term')
where id = 1;

-- Admin (not only Super Admin) manages payment/settings values.
drop policy if exists settings_write on public.school_settings;
create policy settings_write on public.school_settings for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------- subjects ----------
insert into public.subjects (name) values
  ('English Language'),('Mathematics'),('Civic Education'),('Basic Science'),
  ('Basic Technology'),('Social Studies'),('Christian Religious Studies'),
  ('Home Economics'),('Agricultural Science'),('Computer Studies'),
  ('Business Studies'),('French'),('Igbo Language'),('Yoruba Language'),
  ('Hausa Language'),('Physical and Health Education'),('Cultural and Creative Arts'),
  ('Biology'),('Chemistry'),('Physics'),('Further Mathematics'),
  ('Literature in English'),('Government'),('Economics'),('Geography'),
  ('History'),('Financial Accounting'),('Commerce'),('Marketing'),
  ('Technical Drawing'),('Food and Nutrition'),('Animal Husbandry'),
  ('Data Processing'),('Tourism')
on conflict (name) do update set is_active = true;

-- ---------- shared subject registration ----------
-- One row per student+subject+session+term. Student and teacher write
-- to the SAME table, so whoever registers first, the other sees it done.
create table if not exists public.student_subjects (
  id uuid primary key default gen_random_uuid(),
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null,
  subject_name text not null,
  class_name text,
  session_name text not null,
  term_name text not null,
  registered_by uuid references auth.users(id) on delete set null,
  registered_by_role text check (registered_by_role in ('student','teacher','admin','super_admin')),
  created_at timestamptz not null default now()
);
create unique index if not exists student_subjects_unique
  on public.student_subjects (student_user_id, lower(subject_name), session_name, term_name);
create index if not exists student_subjects_student_idx
  on public.student_subjects (student_user_id, session_name, term_name);

-- ---------- learning resources / online classes / assignments ----------
create table if not exists public.learning_resources (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subject_name text,
  resource_type text not null default 'Notes'
    check (resource_type in ('Notes','Past Questions','Video','Audio','Document','Link','Other')),
  class_name text,
  description text,
  file_path text,
  external_url text,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.online_classes (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subject_name text,
  class_name text,
  starts_at timestamptz not null,
  join_url text,
  description text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subject_name text,
  class_name text,
  instructions text,
  due_at timestamptz,
  file_path text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.assignment_submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  title text,
  message text,
  file_path text,
  status text not null default 'submitted'
    check (status in ('submitted','graded','returned')),
  grade text,
  feedback text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (assignment_id, student_user_id)
);

-- ---------- fees and payments ----------
create table if not exists public.fee_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'School Fees',
  class_name text, -- null = all classes
  session_name text not null,
  term_name text not null,
  amount numeric not null check (amount >= 0),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.fee_payments (
  id uuid primary key default gen_random_uuid(),
  student_user_id uuid not null references public.profiles(id) on delete cascade,
  payer_id uuid references auth.users(id) on delete set null,
  fee_item_id uuid references public.fee_items(id) on delete set null,
  category text not null default 'School Fees',
  amount numeric not null check (amount > 0),
  session_name text not null,
  term_name text not null,
  method text not null default 'manual' check (method in ('manual','online')),
  status text not null default 'pending'
    check (status in ('pending','approved','rejected','paid')),
  reference text,
  paid_on date,
  receipt_path text,
  note text,
  reviewed_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fee_payments_student_idx
  on public.fee_payments (student_user_id, session_name, term_name, status);

-- ---------- result access (PIN-checked results on the dashboard) ----------
create table if not exists public.student_result_access (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  admission_number text not null,
  session_name text not null,
  term_name text not null,
  result_snapshot jsonb not null default '{}'::jsonb,
  accessed_at timestamptz not null default now(),
  unique (user_id, admission_number, session_name, term_name)
);

-- Save a PIN-checked result to the signed-in student's dashboard.
-- The snapshot is rebuilt server-side from published result_summaries,
-- and only when the admission number belongs to this student account
-- (student_details or official students record), so a student cannot
-- attach another student's result, or forge scores, through this RPC.
create or replace function public.save_result_access(
  p_admission_number text, p_session_name text, p_term_name text)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_student public.students%rowtype;
  v_subjects jsonb;
  v_overall text;
  v_class text;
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
  select name into v_class from public.classes where id = v_student.class_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'subject', subject_name, 'ca', ca_score, 'exam', exam_score,
      'total', total, 'grade', grade, 'remark', remark)
      order by subject_name), '[]'::jsonb),
    max(overall_remark)
  into v_subjects, v_overall
  from public.result_summaries
  where student_id = v_student.id
    and session_name = p_session_name
    and term_name = p_term_name
    and published;
  if v_subjects = '[]'::jsonb then return false; end if;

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
      'overall_remark', v_overall),
    now())
  on conflict (user_id, admission_number, session_name, term_name)
  do update set result_snapshot = excluded.result_snapshot,
                accessed_at = now();
  return true;
end $$;
revoke all on function public.save_result_access(text,text,text) from public, anon;
grant execute on function public.save_result_access(text,text,text) to authenticated;

-- Minimal student list for teachers registering subjects for students
-- (no guardian phone/address exposure through student_details RLS).
create or replace function public.list_students_for_registration()
returns table (user_id uuid, full_name text, current_class text, admission_number text)
language sql stable security definer set search_path = public as $$
  select sd.user_id, sd.full_name, sd.current_class, sd.admission_number
  from public.student_details sd
  where public.has_role('teacher') or public.is_admin()
  order by sd.current_class, sd.full_name;
$$;
revoke all on function public.list_students_for_registration() from public, anon;
grant execute on function public.list_students_for_registration() to authenticated;

-- Students may not grade their own assignment submissions.
create or replace function public.guard_submission_grading()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and not (public.has_role('teacher') or public.is_admin()) then
    new.grade := old.grade;
    new.feedback := old.feedback;
    new.status := old.status;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists assignment_submissions_guard on public.assignment_submissions;
create trigger assignment_submissions_guard
  before update on public.assignment_submissions
  for each row execute function public.guard_submission_grading();

-- ---------- RLS ----------
alter table public.student_subjects enable row level security;
alter table public.learning_resources enable row level security;
alter table public.online_classes enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_submissions enable row level security;
alter table public.fee_items enable row level security;
alter table public.fee_payments enable row level security;
alter table public.student_result_access enable row level security;

-- student_subjects: student own; teacher/admin any. Student writes
-- only while registration is open (admin toggle in school_settings).
drop policy if exists student_subjects_read on public.student_subjects;
create policy student_subjects_read on public.student_subjects for select
  to authenticated
  using (student_user_id = auth.uid() or public.has_role('teacher') or public.is_admin());
drop policy if exists student_subjects_student_insert on public.student_subjects;
create policy student_subjects_student_insert on public.student_subjects for insert
  to authenticated
  with check (
    student_user_id = auth.uid() and public.has_role('student')
    and coalesce((select subject_registration_open from public.school_settings where id = 1), true)
  );
drop policy if exists student_subjects_student_delete on public.student_subjects;
create policy student_subjects_student_delete on public.student_subjects for delete
  to authenticated
  using (
    student_user_id = auth.uid() and public.has_role('student')
    and coalesce((select subject_registration_open from public.school_settings where id = 1), true)
  );
drop policy if exists student_subjects_teacher_write on public.student_subjects;
create policy student_subjects_teacher_write on public.student_subjects for all
  to authenticated
  using (public.has_role('teacher') or public.is_admin())
  with check (public.has_role('teacher') or public.is_admin());

-- learning resources / online classes / assignments:
-- signed-in users read; teacher/admin create, owner or admin edits.
drop policy if exists resources_read on public.learning_resources;
create policy resources_read on public.learning_resources for select
  to authenticated using (true);
drop policy if exists resources_write on public.learning_resources;
create policy resources_write on public.learning_resources for all
  to authenticated
  using (public.is_admin() or (public.has_role('teacher') and uploaded_by = auth.uid()))
  with check (public.is_admin() or public.has_role('teacher'));

drop policy if exists online_classes_read on public.online_classes;
create policy online_classes_read on public.online_classes for select
  to authenticated using (true);
drop policy if exists online_classes_write on public.online_classes;
create policy online_classes_write on public.online_classes for all
  to authenticated
  using (public.is_admin() or (public.has_role('teacher') and created_by = auth.uid()))
  with check (public.is_admin() or public.has_role('teacher'));

drop policy if exists assignments_read on public.assignments;
create policy assignments_read on public.assignments for select
  to authenticated using (true);
drop policy if exists assignments_write on public.assignments;
create policy assignments_write on public.assignments for all
  to authenticated
  using (public.is_admin() or (public.has_role('teacher') and created_by = auth.uid()))
  with check (public.is_admin() or public.has_role('teacher'));

drop policy if exists submissions_read on public.assignment_submissions;
create policy submissions_read on public.assignment_submissions for select
  to authenticated
  using (student_user_id = auth.uid() or public.has_role('teacher') or public.is_admin());
drop policy if exists submissions_student_write on public.assignment_submissions;
create policy submissions_student_write on public.assignment_submissions for all
  to authenticated
  using (student_user_id = auth.uid() and public.has_role('student'))
  with check (student_user_id = auth.uid() and public.has_role('student'));
drop policy if exists submissions_teacher_write on public.assignment_submissions;
create policy submissions_teacher_write on public.assignment_submissions for all
  to authenticated
  using (public.has_role('teacher') or public.is_admin())
  with check (public.has_role('teacher') or public.is_admin());

-- fees: signed-in read active fee items; admin manages them.
drop policy if exists fee_items_read on public.fee_items;
create policy fee_items_read on public.fee_items for select
  to authenticated using (is_active or public.is_admin());
drop policy if exists fee_items_write on public.fee_items;
create policy fee_items_write on public.fee_items for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- payments: student/payer own rows, insert pending only; admin reviews.
drop policy if exists fee_payments_read on public.fee_payments;
create policy fee_payments_read on public.fee_payments for select
  to authenticated
  using (student_user_id = auth.uid() or payer_id = auth.uid() or public.is_admin());
drop policy if exists fee_payments_insert on public.fee_payments;
create policy fee_payments_insert on public.fee_payments for insert
  to authenticated
  with check (
    status = 'pending'
    and payer_id = auth.uid()
    and (student_user_id = auth.uid() or public.has_role('parent') or public.is_admin())
  );
drop policy if exists fee_payments_admin_write on public.fee_payments;
create policy fee_payments_admin_write on public.fee_payments for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- result access: own rows only (insert only through the RPC above).
drop policy if exists result_access_read on public.student_result_access;
create policy result_access_read on public.student_result_access for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ---------- private document storage ----------
insert into storage.buckets (id, name, public) values
  ('student-documents','student-documents',false)
on conflict (id) do update set public = false;

-- resources/<uid>/... teacher/admin upload, signed-in download (signed URL)
drop policy if exists dash_resources_insert on storage.objects;
create policy dash_resources_insert on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'resources'
    and (public.has_role('teacher') or public.is_admin())
  );
drop policy if exists dash_resources_read on storage.objects;
create policy dash_resources_read on storage.objects for select
  to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'resources'
  );
drop policy if exists dash_resources_write on storage.objects;
create policy dash_resources_write on storage.objects for all
  to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'resources'
    and (public.has_role('teacher') or public.is_admin())
  )
  with check (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'resources'
    and (public.has_role('teacher') or public.is_admin())
  );

-- receipts/<uid>/... payer uploads own, payer/admin read
drop policy if exists dash_receipts_insert on storage.objects;
create policy dash_receipts_insert on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'receipts'
    and (storage.foldername(name))[2] = auth.uid()::text
  );
drop policy if exists dash_receipts_read on storage.objects;
create policy dash_receipts_read on storage.objects for select
  to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'receipts'
    and ((storage.foldername(name))[2] = auth.uid()::text or public.is_admin())
  );

-- assignments/<uid>/... teacher material + student submission files.
-- Student submission files live under assignments/submissions/<uid>/.
drop policy if exists dash_assignments_insert on storage.objects;
create policy dash_assignments_insert on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'assignments'
    and (
      public.has_role('teacher') or public.is_admin()
      or ((storage.foldername(name))[2] = 'submissions'
          and (storage.foldername(name))[3] = auth.uid()::text)
    )
  );
drop policy if exists dash_assignments_read on storage.objects;
create policy dash_assignments_read on storage.objects for select
  to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'assignments'
    and (
      public.has_role('teacher') or public.is_admin()
      or coalesce((storage.foldername(name))[2], '') <> 'submissions'
      or (storage.foldername(name))[3] = auth.uid()::text
    )
  );

-- Verification: new tables + seeded subjects + settings columns.
select table_name from information_schema.tables
where table_schema = 'public'
  and table_name in ('student_subjects','learning_resources','online_classes',
    'assignments','assignment_submissions','fee_items','fee_payments',
    'student_result_access')
order by table_name;
select count(*) as subjects_seeded from public.subjects where is_active;
select bank_name, bank_account_number, subject_registration_open,
       current_session, current_term
from public.school_settings where id = 1;

-- QRC Eziowelle: full online admission application form.
-- Run in Supabase SQL Editor (aricdiah@gmail.com project). Safe to re-run.
-- Adds student/placement/guardian/passport columns to
-- admission_applications and a private passport-photo upload path.
-- There is intentionally NO "preferred arm" and NO "department":
-- placement is preferred class + Science or Arts.

alter table public.admission_applications
  add column if not exists first_name text,
  add column if not exists middle_name text,
  add column if not exists last_name text,
  add column if not exists gender text,
  add column if not exists date_of_birth date,
  add column if not exists preferred_class text,
  add column if not exists science_or_arts text,
  add column if not exists academic_session text,
  add column if not exists term text,
  add column if not exists guardian_email text,
  add column if not exists residential_address text,
  add column if not exists passport_path text,
  add column if not exists application_reference text;

create unique index if not exists admission_applications_reference_key
  on public.admission_applications (application_reference)
  where application_reference is not null;

-- Value checks (nulls allowed so old enquiry rows still pass).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'adm_gender_check') then
    alter table public.admission_applications
      add constraint adm_gender_check check (gender in ('Female','Male'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'adm_class_check') then
    alter table public.admission_applications
      add constraint adm_class_check
      check (preferred_class in ('JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'adm_track_check') then
    alter table public.admission_applications
      add constraint adm_track_check check (science_or_arts in ('Science','Arts'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'adm_term_check') then
    alter table public.admission_applications
      add constraint adm_term_check
      check (term in ('First Term','Second Term','Third Term'));
  end if;
end $$;

alter table public.admission_applications enable row level security;

-- Public may submit a new application only; nobody public can read them.
drop policy if exists adm_insert on public.admission_applications;
create policy adm_insert on public.admission_applications
  for insert with check (status = 'new' and reviewed_by is null);

-- Only Admin / Super Admin can read or update applications.
drop policy if exists adm_read on public.admission_applications;
create policy adm_read on public.admission_applications
  for select using (public.is_admin());
drop policy if exists adm_update on public.admission_applications;
create policy adm_update on public.admission_applications
  for update using (public.is_admin()) with check (public.is_admin());

-- Passport photographs: PRIVATE student-documents bucket.
-- Public applicants may upload one compressed JPEG into admissions/,
-- but cannot read, list, update or delete anything. Only Admin /
-- Super Admin can read them (the portal uses a short signed URL).
insert into storage.buckets (id, name, public) values
  ('student-documents','student-documents',false)
on conflict (id) do update set public = false;

drop policy if exists adm_passport_insert on storage.objects;
create policy adm_passport_insert on storage.objects
  for insert to public
  with check (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'admissions'
    and name like 'admissions/%.jpg'
    and coalesce((metadata->>'size')::bigint, 0) <= 153600
  );

drop policy if exists adm_passport_read_admin on storage.objects;
create policy adm_passport_read_admin on storage.objects
  for select to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = 'admissions'
    and public.is_admin()
  );

-- Verification: columns added + current application counts.
select column_name
from information_schema.columns
where table_schema = 'public'
  and table_name = 'admission_applications'
  and column_name in (
    'first_name','middle_name','last_name','gender','date_of_birth',
    'preferred_class','science_or_arts','academic_session','term',
    'guardian_email','residential_address','passport_path',
    'application_reference'
  )
order by column_name;

select status, count(*) as applications
from public.admission_applications
group by status
order by status;

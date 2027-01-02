-- QRC Classes and Subjects module (migration 018).
-- Run after 001-017 in the Supabase SQL Editor. Safe to re-run.
--
-- What this does:
--   * Classes: name, level (JSS 1 - SS 3), optional arm/section,
--     optional class teacher, optional capacity, active/inactive.
--   * Subjects: name, optional code, category
--     (Science / Arts / Commercial / General), applicable classes,
--     active/inactive. Subject registration, teacher assignment and
--     score entry read active subjects from this table.
--   * Sessions and terms: seeded from School Settings current
--     session/term so the module can manage them.
--   * Only Admin / Super Admin can create, edit or delete
--     (is_admin() covers both). Signed-in users can read.
--   * Seeds JSS 1 - SS 3 and the standard subject list only when
--     the table is empty, and fills category / applicable classes
--     for the subjects seeded by migration 008.

set check_function_bodies = off;

-- ---------- classes ----------
alter table public.classes add column if not exists capacity int;
alter table public.classes add column if not exists created_at timestamptz not null default now();
alter table public.classes add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'classes_capacity_positive') then
    alter table public.classes
      add constraint classes_capacity_positive
      check (capacity is null or capacity > 0);
  end if;
end $$;

-- Case-insensitive unique class name ("JSS 1A" vs "jss 1a").
create unique index if not exists classes_name_lower_unique
  on public.classes (lower(trim(name)));

-- ---------- subjects ----------
alter table public.subjects add column if not exists category text;
alter table public.subjects add column if not exists applicable_classes text[] not null default '{}';
alter table public.subjects add column if not exists created_at timestamptz not null default now();
alter table public.subjects add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'subjects_category_check') then
    alter table public.subjects
      add constraint subjects_category_check
      check (category is null or category in ('Science','Arts','Commercial','General'));
  end if;
end $$;

create unique index if not exists subjects_name_lower_unique
  on public.subjects (lower(trim(name)));
create unique index if not exists subjects_code_lower_unique
  on public.subjects (lower(trim(code)))
  where code is not null and trim(code) <> '';

-- ---------- sessions / terms ----------
alter table public.academic_sessions add column if not exists updated_at timestamptz not null default now();
alter table public.terms add column if not exists created_at timestamptz not null default now();
alter table public.terms add column if not exists updated_at timestamptz not null default now();

-- If older data somehow has several current sessions, keep the first.
update public.academic_sessions
set is_current = false
where is_current
  and id <> (select id from public.academic_sessions
             where is_current order by created_at, name limit 1);

-- At most one current session.
create unique index if not exists academic_sessions_one_current
  on public.academic_sessions (is_current) where is_current;

-- ---------- RLS: Admin/Super Admin manage, signed-in read ----------
alter table public.classes enable row level security;
alter table public.subjects enable row level security;
alter table public.academic_sessions enable row level security;
alter table public.terms enable row level security;

drop policy if exists classes_read on public.classes;
create policy classes_read on public.classes for select
  to authenticated using (true);
drop policy if exists classes_write on public.classes;
create policy classes_write on public.classes for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists subjects_read on public.subjects;
create policy subjects_read on public.subjects for select
  to authenticated using (true);
drop policy if exists subjects_write on public.subjects;
create policy subjects_write on public.subjects for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists sessions_read on public.academic_sessions;
create policy sessions_read on public.academic_sessions for select
  to authenticated using (true);
drop policy if exists sessions_write on public.academic_sessions;
create policy sessions_write on public.academic_sessions for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists terms_read on public.terms;
create policy terms_read on public.terms for select
  to authenticated using (true);
drop policy if exists terms_write on public.terms;
create policy terms_write on public.terms for all
  to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------- seed classes only when the table is empty ----------
insert into public.classes (name, level)
select v.name, v.level
from (values
  ('JSS 1','JSS 1'),('JSS 2','JSS 2'),('JSS 3','JSS 3'),
  ('SS 1','SS 1'),('SS 2','SS 2'),('SS 3','SS 3')
) as v(name, level)
where not exists (select 1 from public.classes)
on conflict do nothing;

-- ---------- seed subjects only when the table is empty ----------
insert into public.subjects (name, category, applicable_classes)
select v.name, v.category, v.classes
from (values
  ('English Language','General', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Mathematics','General', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Civic Education','General', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Basic Science','Science', array['JSS 1','JSS 2','JSS 3']),
  ('Basic Technology','Science', array['JSS 1','JSS 2','JSS 3']),
  ('Social Studies','Arts', array['JSS 1','JSS 2','JSS 3']),
  ('Christian Religious Studies','Arts', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Home Economics','General', array['JSS 1','JSS 2','JSS 3']),
  ('Agricultural Science','Science', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Computer Studies','Science', array['JSS 1','JSS 2','JSS 3']),
  ('Business Studies','Commercial', array['JSS 1','JSS 2','JSS 3']),
  ('French','Arts', array['JSS 1','JSS 2','JSS 3']),
  ('Igbo Language','Arts', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Physical and Health Education','General', array['JSS 1','JSS 2','JSS 3']),
  ('Cultural and Creative Arts','Arts', array['JSS 1','JSS 2','JSS 3']),
  ('Biology','Science', array['SS 1','SS 2','SS 3']),
  ('Chemistry','Science', array['SS 1','SS 2','SS 3']),
  ('Physics','Science', array['SS 1','SS 2','SS 3']),
  ('Further Mathematics','Science', array['SS 1','SS 2','SS 3']),
  ('Literature in English','Arts', array['SS 1','SS 2','SS 3']),
  ('Government','Arts', array['SS 1','SS 2','SS 3']),
  ('Economics','Commercial', array['SS 1','SS 2','SS 3']),
  ('Geography','Arts', array['SS 1','SS 2','SS 3']),
  ('History','Arts', array['SS 1','SS 2','SS 3']),
  ('Financial Accounting','Commercial', array['SS 1','SS 2','SS 3']),
  ('Commerce','Commercial', array['SS 1','SS 2','SS 3']),
  ('Marketing','Commercial', array['SS 1','SS 2','SS 3']),
  ('Technical Drawing','Science', array['SS 1','SS 2','SS 3']),
  ('Food and Nutrition','Science', array['SS 1','SS 2','SS 3']),
  ('Data Processing','Science', array['SS 1','SS 2','SS 3'])
) as v(name, category, classes)
where not exists (select 1 from public.subjects)
on conflict do nothing;

-- Fill category / applicable classes for subjects seeded earlier
-- (migration 008) where they are still blank. Admin edits are kept.
update public.subjects s
set category = coalesce(s.category, v.category),
    applicable_classes = case
      when s.applicable_classes is null or cardinality(s.applicable_classes) = 0
        then v.classes else s.applicable_classes end
from (values
  ('English Language','General', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Mathematics','General', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Civic Education','General', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Basic Science','Science', array['JSS 1','JSS 2','JSS 3']),
  ('Basic Technology','Science', array['JSS 1','JSS 2','JSS 3']),
  ('Social Studies','Arts', array['JSS 1','JSS 2','JSS 3']),
  ('Christian Religious Studies','Arts', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Home Economics','General', array['JSS 1','JSS 2','JSS 3']),
  ('Agricultural Science','Science', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Computer Studies','Science', array['JSS 1','JSS 2','JSS 3']),
  ('Business Studies','Commercial', array['JSS 1','JSS 2','JSS 3']),
  ('French','Arts', array['JSS 1','JSS 2','JSS 3']),
  ('Igbo Language','Arts', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Yoruba Language','Arts', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Hausa Language','Arts', array['JSS 1','JSS 2','JSS 3','SS 1','SS 2','SS 3']),
  ('Physical and Health Education','General', array['JSS 1','JSS 2','JSS 3']),
  ('Cultural and Creative Arts','Arts', array['JSS 1','JSS 2','JSS 3']),
  ('Biology','Science', array['SS 1','SS 2','SS 3']),
  ('Chemistry','Science', array['SS 1','SS 2','SS 3']),
  ('Physics','Science', array['SS 1','SS 2','SS 3']),
  ('Further Mathematics','Science', array['SS 1','SS 2','SS 3']),
  ('Literature in English','Arts', array['SS 1','SS 2','SS 3']),
  ('Government','Arts', array['SS 1','SS 2','SS 3']),
  ('Economics','Commercial', array['SS 1','SS 2','SS 3']),
  ('Geography','Arts', array['SS 1','SS 2','SS 3']),
  ('History','Arts', array['SS 1','SS 2','SS 3']),
  ('Financial Accounting','Commercial', array['SS 1','SS 2','SS 3']),
  ('Commerce','Commercial', array['SS 1','SS 2','SS 3']),
  ('Marketing','Commercial', array['SS 1','SS 2','SS 3']),
  ('Technical Drawing','Science', array['SS 1','SS 2','SS 3']),
  ('Food and Nutrition','Science', array['SS 1','SS 2','SS 3']),
  ('Animal Husbandry','Science', array['SS 1','SS 2','SS 3']),
  ('Data Processing','Science', array['SS 1','SS 2','SS 3']),
  ('Tourism','Arts', array['SS 1','SS 2','SS 3'])
) as v(name, category, classes)
where lower(trim(s.name)) = lower(v.name)
  and (s.category is null
       or s.applicable_classes is null
       or cardinality(s.applicable_classes) = 0);

-- ---------- seed current session + its three terms ----------
insert into public.academic_sessions (name, is_current)
select coalesce(nullif(trim(current_session), ''), '2026/2027'), true
from public.school_settings where id = 1
on conflict (name) do update set is_current = true;

-- Keep exactly one current session (the one from School Settings).
update public.academic_sessions a
set is_current = false
where a.is_current
  and a.name <> coalesce(
    (select nullif(trim(current_session), '') from public.school_settings where id = 1),
    '2026/2027');

insert into public.terms (session_id, name)
select a.id, t.name
from public.academic_sessions a
cross join (values ('First Term'), ('Second Term'), ('Third Term')) as t(name)
where a.is_current
on conflict (session_id, name) do nothing;

notify pgrst, 'reload schema';

-- ---------- verification ----------
select 'classes' as item, count(*) as records,
       count(*) filter (where is_active) as active
from public.classes
union all
select 'subjects', count(*), count(*) filter (where is_active)
from public.subjects
union all
select 'sessions', count(*), count(*) filter (where is_current)
from public.academic_sessions
union all
select 'terms', count(*), null
from public.terms;

select name, level, arm, capacity, is_active
from public.classes order by level, name;

select category, count(*) as subjects
from public.subjects group by category order by category;

select a.name as session, a.is_current, t.name as term
from public.academic_sessions a
left join public.terms t on t.session_id = a.id
order by a.name, t.name;

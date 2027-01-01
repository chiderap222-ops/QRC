-- QRC seed: 3 announcements + 3 upcoming events, editable/deletable in Admin.
-- Run once in Supabase SQL Editor (project aricdiah@gmail.com). Safe to re-run:
-- it first deletes any rows with these exact seed titles, then inserts fresh copies.
-- NOTE: event dates/venues below are starter placeholders. Admin should edit
-- them in Portal > Events to the school's confirmed dates before publicising.

-- Public website reads published announcements meant for everyone.
-- (Previously ann_read required a logged-in user, so announcements never showed publicly.)
-- Admin/super_admin write access already exists via ann_write / events_write in 001_init.sql.
drop policy if exists ann_read on public.announcements;
create policy ann_read on public.announcements for select
  using (
    public.is_admin()
    or (status = 'published' and audience = 'all')
    or (status = 'published' and auth.uid() is not null)
  );

-- ---------- 3 announcements ----------
delete from public.announcements where title in (
  'Welcome Back and Resumption Reminder',
  'Admissions Enquiries Are Open',
  'How to Check Results Online'
);

insert into public.announcements (title, body, audience, status) values
(
  'Welcome Back and Resumption Reminder',
  'Welcome back to a new term at Queen of the Rosary Comprehensive Secondary School, Eziowelle. Parents and guardians are reminded to ensure students resume on the date communicated by the school office, in full uniform and with all required learning materials. Please contact the school office if you need the confirmed resumption date or any other information.',
  'all', 'published'
),
(
  'Admissions Enquiries Are Open',
  'Admission enquiries are welcome for junior and senior secondary classes. Interested parents and guardians can submit an enquiry through the Admissions page on this website or visit the school office at St Edward''s Catholic Church, Eziowelle, for guidance on requirements and next steps.',
  'all', 'published'
),
(
  'How to Check Results Online',
  'Students and parents can now check results on this website. Go to the Check Result page, enter the student''s admission number and the result-checking code issued by the school, and the result will be displayed. Keep your code safe and do not share it with anyone.',
  'all', 'published'
);

-- ---------- 3 upcoming events (placeholder dates - admin to confirm/edit) ----------
delete from public.events where title in (
  'Parents-Teachers Association (PTA) Meeting',
  'Inter-House Sports Day',
  'Cultural Day Celebration'
);

insert into public.events (title, description, starts_at, venue, is_public) values
(
  'Parents-Teachers Association (PTA) Meeting',
  'All parents and guardians are invited to the PTA meeting to discuss students'' progress, school programmes and other important matters. Date and time to be confirmed by the school office.',
  '2027-01-16 09:00:00+01', 'School hall', true
),
(
  'Inter-House Sports Day',
  'Students compete in track and field events for their houses. Parents and guardians are welcome to come and support the students. Date and time to be confirmed by the school office.',
  '2027-01-30 10:00:00+01', 'School field', true
),
(
  'Cultural Day Celebration',
  'A celebration of our culture with traditional dances, music, food and displays by the students. Parents, guardians and friends of the school are warmly invited. Date and time to be confirmed by the school office.',
  '2027-02-13 10:00:00+01', 'School compound', true
);

-- Verification: should return 3 announcements and 3 events.
select 'announcements' as kind, title, audience, status, created_at
from public.announcements
where title in ('Welcome Back and Resumption Reminder','Admissions Enquiries Are Open','How to Check Results Online')
union all
select 'events' as kind, title, venue, is_public::text, starts_at
from public.events
where title in ('Parents-Teachers Association (PTA) Meeting','Inter-House Sports Day','Cultural Day Celebration')
order by kind, created_at;

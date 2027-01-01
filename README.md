# QRC — Queen of the Rosary Comprehensive Secondary School, Eziowelle

Public school website + school management system foundation.
Single-page HTML/CSS/JS (no build step), Supabase backend.
Motto: **Knowledge and Service**. Founded 1991, St Edward's Catholic Church,
Eziowelle, Idemili North, Anambra State.

## Branding findings

- Facebook page: https://web.facebook.com/profile.php?id=100064128698645
  (Queen of the Rosary Comprehensive Secondary School, Eziowelle).
  Facebook was not connected in the build environment, so photos could not be
  pulled directly. Search summaries of the page show the uniform: **light blue
  shirts, pink/maroon striped vests and ties, pink bottoms**, slogan
  "Always shining". Design tokens in `css/styles.css` use maroon + rose pink +
  sky blue from that uniform. Update the CSS variables when the school
  supplies official colours/crest.
- Gallery uses labelled placeholders. Do NOT hotlink Facebook CDN image URLs
  (they expire). Download approved school photos, upload to the Supabase
  `school-media` bucket, and add rows to `gallery_items` with `is_public=true`
  only with school permission (images of minors).
- Phone +234 907 002 2377 is from a public listing — marked "to verify" on
  the site. School email, office hours, leadership names and fees are not
  invented; they are placeholders.

## Setup

1. Supabase: use the project in the aricdiah@gmail.com account
   (organization "Landing page4gpt", project "aricdiah@gmail.com's Project"),
   or create a fresh project for the school.
2. SQL Editor → run `supabase/migrations/001_init.sql` (whole file, once).
   Verify: Table Editor shows profiles, user_roles, students,
   result_access_codes, etc.
3. Project Settings → API → copy Project URL + publishable (anon) key into
   `js/config.js`. Never put the service_role/secret key in frontend code.
4. Authentication → Providers: Email on. Decide on email confirmation.
5. Create the Super Admin: register the account on the site login flow (or
   Authentication → Add user), then in SQL Editor run, with the real email:

   ```sql
   insert into public.user_roles (user_id, role)
   select id, 'super_admin' from auth.users where email = 'SUPER_ADMIN_EMAIL'
   on conflict do nothing;
   select u.email, r.role from public.user_roles r
   join auth.users u on u.id = r.user_id;
   ```

   The role guard trigger allows SQL-editor context (auth.uid() is null) for
   this bootstrap, and blocks everyone else from self-promoting.
6. Deploy: push this folder to the GitHub repo named **QRC**, connect it to
   Vercel (framework: Other, no build command, output: root). `vercel.json`
   rewrites all paths to index.html.

## Security model (non-negotiable)

- Roles: super_admin, admin, teacher, student, parent (`user_roles`).
- **Only super_admin can generate/revoke result-checking codes.**
  `generate_result_code()` / `revoke_result_code()` are SECURITY DEFINER
  RPCs that re-check `is_super_admin()` on every call; execute is revoked
  from anon; `result_access_codes` has no client insert/update/delete RLS
  policy and metadata is readable only by super_admin. A normal admin
  calling the RPC directly gets an exception.
- Codes: `QRC-XXXXXX-XXXXXX` from `gen_random_bytes`, stored only as SHA-256
  hash, shown once at generation, bound to admission number + session + term,
  max uses (default 1) and optional expiry. Redemption
  (`redeem_result_code`) is public but returns a generic failure that
  reveals nothing, does not consume the code if results are unpublished,
  and logs every attempt in `result_code_redemptions`.
- Normal admins may grant teacher/student/parent roles only; granting
  admin/super_admin is blocked by the guard trigger for everyone except
  super_admin (and SQL-editor bootstrap).
- RLS on every table: students see only themselves, parents only verified
  linked children, teachers only assigned classes, public sees only
  published news/events/gallery and can submit admission enquiries.
- TODO before production: rate-limit code redemption attempts (Edge Function
  or Supabase rate limits), test RLS with one account per role, confirm
  data-retention/consent policy with the school.

## Implemented in this foundation

- Public site: Home, About (verified history/motto/mission/vision),
  Academics, Admissions (enquiry form → `admission_applications`), News,
  Events, Gallery (placeholders + DB-driven when populated), Contact,
  Check Result page (code redemption + printable report card).
- Portal login (Supabase Auth, password reset), setup screen until
  `js/config.js` is filled.
- Role dashboards with sidebar navigation for super_admin / admin / teacher /
  student / parent; live counts; announcements (admin publish, all read);
  admission enquiries list for admins; students/teachers/classes lists.
- Super Admin: Admin Accounts screen (grant/remove admin), Result Codes
  screen (generate with session/term/uses/expiry, metadata list, revoke).
- SQL migration: all core tables from the master prompt, indexes, RLS,
  guard triggers, result-code RPCs, storage buckets
  (`school-media` public, `student-documents` private).

## Placeholder / next phases

- Create/edit screens: students, teachers, classes, subjects, sessions/terms.
- Attendance taking, score entry, result approval/publishing workflow
  (tables + RLS ready; UI next). Publishing results = insert into
  `result_summaries` with `published=true` for now.
- Timetable UI, guardian linking verification UI, website content editor,
  school settings editor, audit log viewer.
- Optional, only if school confirms: fees/payments, assignments,
  email/SMS/WhatsApp notifications (in-app `notifications` table ready).

## Decisions checklist for the school

1. Classes offered (JSS1–SS3?) and arms/streams. 2. Terms per session and
naming. 3. Assessment components (CA/exam weights) and grading scale.
4. Result codes: students only, parents only, or both? One per student per
term? One-time or limited reuse? Expiry? 5. Public result page, portal only,
or both? 6. Who creates accounts; import of existing records? 7. Guardian
linking verification process. 8. Admin scopes or one shared admin role?
9. Fees module now/later/never; payment provider if yes. 10. Messaging
provider (email/SMS/WhatsApp) if any. 11. Online admission applications or
enquiry only? 12. Timetable and assignments needed? 13. Verified content:
history, vision/mission (have), motto (have), contacts, leadership, crest,
official photos and permission to publish them. 14. Confirm phone/email.
15. English only?

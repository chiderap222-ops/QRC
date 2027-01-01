-- QRC parent reviews + parent profile pictures.
-- Run once in Supabase SQL Editor (after 001-003). Safe to re-run.
--
-- Only parents can write a review (one per parent, editable). Published
-- reviews are public on the homepage. Admin / Super Admin can hide or
-- delete any review. Reviewer name + avatar are snapshotted onto the
-- review row so the public homepage never needs to read profiles
-- (profiles RLS stays private: no email/phone exposure).

set check_function_bodies = off;

-- profiles.avatar_url already exists in 001; keep this for safety.
alter table public.profiles add column if not exists avatar_url text;

create table if not exists public.parent_reviews (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null unique references public.profiles(id) on delete cascade,
  reviewer_name text not null default '',
  avatar_url text,
  rating int not null check (rating between 1 and 5),
  body text not null check (char_length(btrim(body)) between 3 and 1000),
  status text not null default 'published' check (status in ('published','hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists parent_reviews_public_idx
  on public.parent_reviews (status, created_at desc);

alter table public.parent_reviews enable row level security;

-- Public: read published reviews only.
drop policy if exists reviews_read_public on public.parent_reviews;
create policy reviews_read_public on public.parent_reviews for select
  using (status = 'published' or parent_id = auth.uid() or public.is_admin());

-- Parent: insert own review only, and only with the parent role.
drop policy if exists reviews_insert_own on public.parent_reviews;
create policy reviews_insert_own on public.parent_reviews for insert
  to authenticated
  with check (parent_id = auth.uid() and public.has_role('parent'));

-- Parent: edit own review (cannot un-hide a review an admin hid:
-- status must stay as-is unless admin; enforced by trigger below).
drop policy if exists reviews_update_own on public.parent_reviews;
create policy reviews_update_own on public.parent_reviews for update
  to authenticated
  using (parent_id = auth.uid() and public.has_role('parent'))
  with check (parent_id = auth.uid() and public.has_role('parent'));

-- Parent: delete own review.
drop policy if exists reviews_delete_own on public.parent_reviews;
create policy reviews_delete_own on public.parent_reviews for delete
  to authenticated
  using (parent_id = auth.uid() and public.has_role('parent'));

-- Admin / Super Admin moderation: hide, publish or delete any review.
drop policy if exists reviews_admin_update on public.parent_reviews;
create policy reviews_admin_update on public.parent_reviews for update
  to authenticated
  using (public.is_admin()) with check (public.is_admin());
drop policy if exists reviews_admin_delete on public.parent_reviews;
create policy reviews_admin_delete on public.parent_reviews for delete
  to authenticated
  using (public.is_admin());

-- Guard: a parent editing their own review cannot change its status
-- (so an admin-hidden review stays hidden) or move it to another parent.
create or replace function public.guard_parent_review()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  if auth.uid() is not null and not public.is_admin() then
    new.status := old.status;
    new.parent_id := old.parent_id;
  end if;
  return new;
end $$;
drop trigger if exists guard_parent_review_trg on public.parent_reviews;
create trigger guard_parent_review_trg before update on public.parent_reviews
  for each row execute function public.guard_parent_review();

-- Avatar uploads: public school-media bucket, but a signed-in user may
-- only write inside avatars/<their-own-user-id>/ . Public read comes
-- from the bucket being public.
insert into storage.buckets (id, name, public) values
  ('school-media','school-media',true)
on conflict (id) do nothing;

drop policy if exists avatars_insert_own on storage.objects;
create policy avatars_insert_own on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'school-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );
drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects for update
  to authenticated
  using (
    bucket_id = 'school-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  )
  with check (
    bucket_id = 'school-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );
drop policy if exists avatars_delete_own on storage.objects;
create policy avatars_delete_own on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'school-media'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = auth.uid()::text
  );
drop policy if exists avatars_read_public on storage.objects;
create policy avatars_read_public on storage.objects for select
  using (bucket_id = 'school-media' and (storage.foldername(name))[1] = 'avatars');

-- Verification: table + policies exist; review counts by status.
select status, count(*) as reviews
from public.parent_reviews
group by status
order by status;
